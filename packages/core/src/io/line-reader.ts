import { InputError, LimitExceededError, throwIfAborted } from '../errors.js';
import { resolveLimits, type Limits } from '../limits.js';
import { Gunzip } from 'fflate';
import { toChunks, type ByteSource } from './source.js';

const GUNZIP_PIECE = 16 * 1024;
/** How long the reader works before it lets queued tasks run. */
const PAUSE_INTERVAL_MS = 50;

export interface Progress {
  /** Bytes consumed from the source (compressed bytes for gzip input). */
  bytesRead: number;
  totalBytes?: number;
  lines: number;
}

export interface LineReaderOptions {
  limits?: Partial<Limits>;
  signal?: AbortSignal;
  /** Source size, when known, for progress reporting. */
  totalBytes?: number;
  onProgress?: (progress: Progress) => void;
  /** Minimum time between progress callbacks. The final callback is always delivered. */
  progressIntervalMs?: number;
  /** Lines per yielded batch. Batching keeps per-line async overhead out of the hot loop. */
  batchSize?: number;
}

export type Compression = 'none' | 'gzip';
export type TextEncodingName = 'utf-8' | 'utf-16le' | 'utf-16be';

export interface ReadStats {
  bytesIn: number;
  bytesOut: number;
  lines: number;
  oversizedLines: number;
  /** U+FFFD replacement characters produced while decoding (invalid byte sequences). */
  invalidUtf8: number;
  compression: Compression;
  encoding: TextEncodingName;
  /** Set when the compressed stream ended early or was corrupt; earlier lines are still valid. */
  truncated?: 'compressed-stream-ended-early';
}

export interface LineBatch {
  /** `null` marks a line that exceeded `maxLineLength`; it is counted but never buffered. */
  lines: (string | null)[];
  /** 1-based number of the first line in this batch. */
  firstLine: number;
}

const MAGIC: [string, number[]][] = [
  ['gzip', [0x1f, 0x8b]],
  ['zip', [0x50, 0x4b, 0x03, 0x04]],
  ['bzip2', [0x42, 0x5a, 0x68]],
  ['xz', [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]],
  ['zstd', [0x28, 0xb5, 0x2f, 0xfd]],
  ['7z', [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]],
];

export function sniffCompression(head: Uint8Array): string {
  for (const [name, magic] of MAGIC) {
    if (head.length >= magic.length && magic.every((byte, i) => head[i] === byte)) return name;
  }
  return 'none';
}

/**
 * Streams text lines out of a byte source with bounded memory.
 *
 * Handles gzip (including concatenated members), UTF-8/UTF-16 decoding, CRLF, lines split across
 * chunk boundaries, oversized lines, decompression limits, progress and cancellation. A reader can
 * be consumed once; `stats` is complete after iteration finishes.
 */
export class LineReader {
  readonly stats: ReadStats = {
    bytesIn: 0,
    bytesOut: 0,
    lines: 0,
    oversizedLines: 0,
    invalidUtf8: 0,
    compression: 'none',
    encoding: 'utf-8',
  };
  private readonly limits: Limits;
  private consumed = false;
  private lastProgress = -Infinity;
  private lastPause = Date.now();

  constructor(
    private readonly source: ByteSource,
    private readonly options: LineReaderOptions = {},
  ) {
    this.limits = resolveLimits(options.limits);
  }

  async *batches(): AsyncGenerator<LineBatch, void, undefined> {
    if (this.consumed) throw new Error('A LineReader can only be read once.');
    this.consumed = true;

    const input = this.countInput()[Symbol.asyncIterator]();
    try {
      const head = await firstNonEmpty(input);
      if (!head) {
        this.reportProgress(true);
        return;
      }
      const compression = sniffCompression(head);
      if (compression !== 'none' && compression !== 'gzip') {
        throw new InputError(
          'unsupported-compression',
          `This file is ${compression}-compressed. SupportKit reads plain text and gzip; decompress it first.`,
          compression,
        );
      }
      let bytes: AsyncIterable<Uint8Array> = prepend(head, input);
      if (compression === 'gzip') {
        this.stats.compression = 'gzip';
        bytes = this.gunzip(bytes);
      } else {
        bytes = this.countOutput(bytes);
      }
      yield* this.splitLines(this.decode(bytes));
      this.reportProgress(true);
    } finally {
      await input.return?.(undefined);
    }
  }

  private async *countInput(): AsyncGenerator<Uint8Array> {
    const { signal } = this.options;
    for await (const chunk of toChunks(this.source)) {
      throwIfAborted(signal);
      this.stats.bytesIn += chunk.length;
      if (this.stats.bytesIn > this.limits.maxInputBytes) {
        throw new LimitExceededError(
          'maxInputBytes',
          this.limits.maxInputBytes,
          `Input is larger than the configured limit of ${this.limits.maxInputBytes} bytes.`,
        );
      }
      this.reportProgress(false);
      yield chunk;
    }
    throwIfAborted(signal);
  }

  private async *countOutput(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
    for await (const chunk of chunks) {
      this.stats.bytesOut += chunk.length;
      yield chunk;
    }
  }

  private async *gunzip(compressed: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
    // fflate rather than DecompressionStream: runtimes disagree on whether DecompressionStream
    // continues past the first gzip member (Node.js 22 does, 24.22 does not), and rotated logs
    // joined with `cat a.gz b.gz` are common. fflate reads every member the same way everywhere
    // and was as fast as the native decompressor in the benchmarks.
    const output: Uint8Array[] = [];
    const inflater = new Gunzip((chunk) => {
      output.push(chunk);
    });
    const { maxDecompressedBytes, maxCompressionRatio, ratioCheckAfterBytes } = this.limits;
    const drain = (): Uint8Array[] => {
      const chunks = output.splice(0);
      for (const chunk of chunks) {
        this.stats.bytesOut += chunk.length;
        if (this.stats.bytesOut > maxDecompressedBytes) {
          throw new LimitExceededError(
            'maxDecompressedBytes',
            maxDecompressedBytes,
            `Decompressed data exceeds the configured limit of ${maxDecompressedBytes} bytes.`,
          );
        }
        if (
          this.stats.bytesOut >= ratioCheckAfterBytes &&
          this.stats.bytesOut / Math.max(1, this.stats.bytesIn) > maxCompressionRatio
        ) {
          throw new LimitExceededError(
            'maxCompressionRatio',
            maxCompressionRatio,
            `The compressed input expands more than ${maxCompressionRatio}× and was rejected as a possible decompression bomb.`,
          );
        }
      }
      return chunks;
    };
    // Corrupt or truncated data, or bytes after the last member that are not another member.
    // Whatever was decoded before that point is valid, so keep it and flag the input.
    const push = (chunk: Uint8Array, final: boolean): boolean => {
      try {
        inflater.push(chunk, final);
        return true;
      } catch {
        this.stats.truncated = 'compressed-stream-ended-early';
        return false;
      }
    };
    for await (const chunk of compressed) {
      // Small pieces bound how much one push can expand before the limits above are checked:
      // deflate expands at most about 1032 times, so 16 KiB yields at most about 16 MiB.
      for (let offset = 0; offset < chunk.length; offset += GUNZIP_PIECE) {
        const ok = push(chunk.subarray(offset, offset + GUNZIP_PIECE), false);
        yield* drain();
        if (!ok) return;
      }
    }
    push(new Uint8Array(0), true);
    yield* drain();
  }

  private async *decode(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
    let decoder: TextDecoder | undefined;
    let pending: Uint8Array | undefined;
    for await (const chunk of bytes) {
      let data = chunk;
      if (!decoder) {
        // A BOM can straddle chunks, so wait for a few bytes before choosing the decoder.
        data = pending ? concat(pending, chunk) : chunk;
        if (data.length < 3) {
          pending = data;
          continue;
        }
        pending = undefined;
        decoder = this.createDecoder(data);
      }
      const text = decoder.decode(data, { stream: true });
      if (text) yield this.countReplacements(text);
    }
    if (!decoder && pending) decoder = this.createDecoder(pending);
    if (decoder) {
      const tail = decoder.decode(pending ?? new Uint8Array(0));
      if (tail) yield this.countReplacements(tail);
    }
  }

  private createDecoder(head: Uint8Array): TextDecoder {
    if (head[0] === 0xff && head[1] === 0xfe) this.stats.encoding = 'utf-16le';
    else if (head[0] === 0xfe && head[1] === 0xff) this.stats.encoding = 'utf-16be';
    return new TextDecoder(this.stats.encoding, { fatal: false });
  }

  private countReplacements(text: string): string {
    let at = text.indexOf('�');
    while (at !== -1) {
      this.stats.invalidUtf8++;
      at = text.indexOf('�', at + 1);
    }
    return text;
  }

  private async *splitLines(chunks: AsyncIterable<string>): AsyncGenerator<LineBatch> {
    const max = this.limits.maxLineLength;
    const batchSize = this.options.batchSize ?? 2048;
    let carry = '';
    let discarding = false;
    let batch: (string | null)[] = [];
    let firstLine = 1;

    const push = (line: string | null) => {
      if (line === null) this.stats.oversizedLines++;
      batch.push(line);
      this.stats.lines++;
    };

    for await (const chunk of chunks) {
      let start = 0;
      for (;;) {
        const newline = chunk.indexOf('\n', start);
        if (newline === -1) {
          if (!discarding) {
            if (carry.length + chunk.length - start > max) {
              // Stop buffering: the line is already too long to be parsed.
              discarding = true;
              carry = '';
            } else {
              carry += start === 0 ? chunk : chunk.slice(start);
            }
          }
          break;
        }
        if (discarding) {
          discarding = false;
          push(null);
        } else {
          let line = carry ? carry + chunk.slice(start, newline) : chunk.slice(start, newline);
          carry = '';
          if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
          push(line.length > max ? null : line);
        }
        start = newline + 1;
        if (batch.length >= batchSize) {
          await this.pause();
          yield { lines: batch, firstLine };
          firstLine += batch.length;
          batch = [];
        }
      }
    }
    if (discarding) push(null);
    else if (carry) push(carry.charCodeAt(carry.length - 1) === 13 ? carry.slice(0, -1) : carry);
    if (batch.length) yield { lines: batch, firstLine };
  }

  /**
   * Chunks already in memory arrive as resolved promises, which never let a queued task run, and a
   * request to cancel is such a task (a worker message, a timer).
   */
  private async pause(): Promise<void> {
    if (Date.now() - this.lastPause >= PAUSE_INTERVAL_MS) {
      await nextTask();
      this.lastPause = Date.now();
    }
    throwIfAborted(this.options.signal);
  }

  private reportProgress(final: boolean): void {
    const { onProgress, totalBytes, progressIntervalMs = 100 } = this.options;
    if (!onProgress) return;
    const now = Date.now();
    if (!final && now - this.lastProgress < progressIntervalMs) return;
    this.lastProgress = now;
    onProgress({ bytesRead: this.stats.bytesIn, totalBytes, lines: this.stats.lines });
  }
}

/** Resolves in a later task. Unlike setTimeout, a message is not delayed by nesting clamps. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(undefined);
  });
}

async function firstNonEmpty(it: AsyncIterator<Uint8Array>): Promise<Uint8Array | undefined> {
  for (;;) {
    const { done, value } = await it.next();
    if (done) return undefined;
    if (value.length) return value;
  }
}

async function* prepend(
  head: Uint8Array,
  rest: AsyncIterator<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  yield head;
  for (;;) {
    const { done, value } = await rest.next();
    if (done) return;
    yield value;
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
