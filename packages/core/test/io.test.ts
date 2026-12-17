import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { LineReader, LimitExceededError, InputError } from '../src/index.js';

const enc = new TextEncoder();

/** Splits text into byte chunks of a fixed size so tests can place boundaries anywhere. */
function chunked(bytes: Uint8Array, size: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.subarray(i, i + size));
  return out;
}

async function collect(reader: LineReader): Promise<(string | null)[]> {
  const lines: (string | null)[] = [];
  for await (const batch of reader.batches()) lines.push(...batch.lines);
  return lines;
}

describe('LineReader', () => {
  it('reassembles lines split across every possible chunk boundary', async () => {
    const text = 'alpha\r\nbeta\n\ngamma ünïcødé ✓\nlast-without-newline';
    const bytes = enc.encode(text);
    for (let size = 1; size <= bytes.length; size++) {
      const lines = await collect(new LineReader(chunked(bytes, size)));
      expect(lines, `chunk size ${size}`).toEqual([
        'alpha',
        'beta',
        '',
        'gamma ünïcødé ✓',
        'last-without-newline',
      ]);
    }
  });

  it('replaces oversized lines with null without buffering them', async () => {
    const long = 'x'.repeat(5000);
    const reader = new LineReader(chunked(enc.encode(`ok\n${long}\nafter\n`), 7), {
      limits: { maxLineLength: 1000 },
    });
    expect(await collect(reader)).toEqual(['ok', null, 'after']);
    expect(reader.stats.oversizedLines).toBe(1);
    expect(reader.stats.lines).toBe(3);
  });

  it('decompresses gzip input detected by its magic bytes', async () => {
    const gz = gzipSync('one\ntwo\n');
    const reader = new LineReader(chunked(gz, 5));
    expect(await collect(reader)).toEqual(['one', 'two']);
    expect(reader.stats.compression).toBe('gzip');
    expect(reader.stats.bytesIn).toBe(gz.length);
    expect(reader.stats.bytesOut).toBe(8);
  });

  it('reads concatenated gzip members as one stream', async () => {
    const gz = new Uint8Array([...gzipSync('a\n'), ...gzipSync('b\n')]);
    expect(await collect(new LineReader(gz))).toEqual(['a', 'b']);
  });

  it('reads every gzip member even where the runtime decompressor stops after the first', async () => {
    // Node.js 24.22 and some browsers end DecompressionStream('gzip') after one member. Rotated
    // logs joined with `cat a.gz b.gz` must still be read completely.
    const Native = globalThis.DecompressionStream;
    class FirstMemberOnly {
      readable: ReadableStream<Uint8Array>;
      writable: WritableStream<Uint8Array>;
      constructor(format: CompressionFormat) {
        const inner = new Native(format);
        const writer = inner.writable.getWriter();
        let sent = false;
        this.writable = new WritableStream({
          async write(chunk) {
            if (sent) return;
            sent = true;
            const firstMember = gzipSync('a\n');
            await writer.write(chunk.subarray(0, firstMember.length) as Uint8Array<ArrayBuffer>);
          },
          close: () => writer.close(),
        });
        this.readable = inner.readable;
      }
    }
    vi.stubGlobal('DecompressionStream', FirstMemberOnly);
    try {
      const gz = new Uint8Array([...gzipSync('a\n'), ...gzipSync('b\n')]);
      const reader = new LineReader(gz);
      expect(await collect(reader)).toEqual(['a', 'b']);
      expect(reader.stats.truncated).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('flags data after the last gzip member that is not another member', async () => {
    const gz = new Uint8Array([...gzipSync('a\nb\n'), ...enc.encode('not gzip')]);
    const reader = new LineReader(gz);
    expect(await collect(reader)).toEqual(['a', 'b']);
    expect(reader.stats.truncated).toBe('compressed-stream-ended-early');
  });

  it('keeps the lines read before a truncated gzip stream and flags the truncation', async () => {
    const full = gzipSync(Array.from({ length: 2000 }, (_, i) => `line ${i}`).join('\n'));
    const reader = new LineReader(full.subarray(0, Math.floor(full.length * 0.8)));
    const lines = await collect(reader);
    expect(reader.stats.truncated).toBe('compressed-stream-ended-early');
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThan(2000);
  });

  it('rejects input that decompresses beyond the configured ratio', async () => {
    const bomb = gzipSync(Buffer.alloc(40 * 1024 * 1024, 0x61));
    const reader = new LineReader(bomb, {
      limits: { maxCompressionRatio: 100, ratioCheckAfterBytes: 1024 * 1024 },
    });
    await expect(collect(reader)).rejects.toBeInstanceOf(LimitExceededError);
    await expect(
      collect(new LineReader(bomb, { limits: { maxCompressionRatio: 100 } })),
    ).rejects.toMatchObject({
      limit: 'maxCompressionRatio',
    });
  });

  it('rejects input that decompresses beyond the absolute size limit', async () => {
    const gz = gzipSync(Buffer.alloc(3 * 1024 * 1024, 0x0a));
    const reader = new LineReader(gz, {
      limits: { maxDecompressedBytes: 1024 * 1024, maxCompressionRatio: Infinity },
    });
    await expect(collect(reader)).rejects.toMatchObject({ limit: 'maxDecompressedBytes' });
  });

  it('names unsupported compression formats instead of parsing binary as text', async () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    await expect(collect(new LineReader(zip))).rejects.toMatchObject({
      code: 'unsupported-compression',
      detail: 'zip',
    });
    const zstd = new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0, 0]);
    await expect(collect(new LineReader(zstd))).rejects.toBeInstanceOf(InputError);
  });

  it('decodes UTF-16 input that starts with a byte-order mark', async () => {
    const body = 'héllo\nwörld\n';
    const bytes = new Uint8Array(2 + body.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let i = 0; i < body.length; i++) {
      bytes[2 + i * 2] = body.charCodeAt(i) & 0xff;
      bytes[3 + i * 2] = body.charCodeAt(i) >> 8;
    }
    const reader = new LineReader(chunked(bytes, 3));
    expect(await collect(reader)).toEqual(['héllo', 'wörld']);
    expect(reader.stats.encoding).toBe('utf-16le');
  });

  it('counts invalid UTF-8 sequences instead of failing', async () => {
    const reader = new LineReader(new Uint8Array([0x61, 0xff, 0x62, 0x0a]));
    expect(await collect(reader)).toEqual(['a�b']);
    expect(reader.stats.invalidUtf8).toBe(1);
  });

  it('stops promptly when the signal is aborted', async () => {
    const controller = new AbortController();
    async function* endless() {
      for (;;) yield enc.encode('line\n'.repeat(100));
    }
    const reader = new LineReader(endless(), { signal: controller.signal });
    let batches = 0;
    await expect(
      (async () => {
        for await (const _ of reader.batches()) {
          if (++batches === 3) controller.abort();
        }
      })(),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(batches).toBe(3);
  });

  it('keeps batches within batchSize when one chunk holds many more lines', async () => {
    const reader = new LineReader([enc.encode('line\n'.repeat(10_000))], { batchSize: 100 });
    const sizes: number[] = [];
    for await (const batch of reader.batches()) sizes.push(batch.lines.length);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(10_000);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(100);
  });

  it('lets timers and messages run while it reads data already in memory', async () => {
    // A request to cancel arrives as a task (a worker message, a timer). Reading chunks that are
    // already queued only resolves promises, which on their own never let a task run.
    const chunk = enc.encode('GET /index.html HTTP/1.1 200 512\n'.repeat(2000));
    async function* queued() {
      for (let i = 0; i < 300; i++) yield chunk;
    }
    let last = performance.now();
    let longestGap = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      longestGap = Math.max(longestGap, now - last);
      last = now;
    }, 5);
    try {
      for await (const _ of new LineReader(queued()).batches()) {
        const parsed = performance.now() + 3;
        while (performance.now() < parsed);
      }
    } finally {
      clearInterval(timer);
    }
    longestGap = Math.max(longestGap, performance.now() - last);
    expect(longestGap).toBeLessThan(250);
  });

  it('reports progress against the known total size', async () => {
    const bytes = enc.encode('a\n'.repeat(50_000));
    const seen: number[] = [];
    const reader = new LineReader(chunked(bytes, 10_000), {
      totalBytes: bytes.length,
      progressIntervalMs: 0,
      onProgress: (p) => seen.push(p.bytesRead),
    });
    await collect(reader);
    expect(seen.at(-1)).toBe(bytes.length);
    expect(seen.length).toBeGreaterThan(1);
  });

  it('enforces the maximum input size', async () => {
    const reader = new LineReader(chunked(enc.encode('x\n'.repeat(1000)), 100), {
      limits: { maxInputBytes: 500 },
    });
    await expect(collect(reader)).rejects.toMatchObject({ limit: 'maxInputBytes' });
  });
});
