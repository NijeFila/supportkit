import { LimitExceededError } from '../errors.js';
import { resolveLimits } from '../limits.js';
import { LineReader, type LineReaderOptions } from './line-reader.js';
import type { ByteSource } from './source.js';

/**
 * Reads a whole (possibly gzip-compressed) text document, for formats such as HAR that must be
 * parsed as one JSON value. The size is capped at `maxBytes` characters.
 */
export async function readText(
  source: ByteSource,
  maxBytes: number,
  options: LineReaderOptions = {},
): Promise<string> {
  const limits = resolveLimits(options.limits);
  const reader = new LineReader(source, {
    ...options,
    limits: {
      ...limits,
      maxLineLength: maxBytes + 1,
      maxDecompressedBytes: Math.min(limits.maxDecompressedBytes, maxBytes * 1.05 + 1024),
    },
  });
  const parts: string[] = [];
  let size = 0;
  const tooLarge = () =>
    new LimitExceededError(
      'maxHarBytes',
      maxBytes,
      `The document is larger than the configured limit of ${maxBytes} bytes.`,
    );
  try {
    for await (const batch of reader.batches()) {
      for (const line of batch.lines) {
        if (line === null) throw tooLarge();
        size += line.length + 1;
        if (size > maxBytes + 1) throw tooLarge();
        parts.push(line);
      }
    }
  } catch (error) {
    if (error instanceof LimitExceededError && error.limit === 'maxDecompressedBytes')
      throw tooLarge();
    throw error;
  }
  return parts.join('\n');
}
