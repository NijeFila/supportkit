/**
 * Resource limits. Every aggregate SupportKit keeps is bounded by one of these, so memory use
 * depends on the limits rather than on the size of the input.
 */
export interface Limits {
  /** Bytes read from the source (compressed size for gzip input). */
  maxInputBytes: number;
  /** Bytes produced by decompression. */
  maxDecompressedBytes: number;
  /** Decompressed/compressed ratio above which input is treated as a decompression bomb. */
  maxCompressionRatio: number;
  /** The ratio check starts once this many bytes were decompressed; tiny files compress oddly. */
  ratioCheckAfterBytes: number;
  /** Longest line (in UTF-16 code units) that is parsed. Longer lines are counted and skipped. */
  maxLineLength: number;
  /** Continuation lines (stack traces) kept per multi-line record. */
  maxRecordLines: number;
  /** Entries tracked per ranked table (paths, user agents, referrers, clients…). */
  topEntries: number;
  /** Distinct error groups tracked. Further groups are counted as "other". */
  maxErrorGroups: number;
  /** Time buckets per series. The bucket width grows when the span needs more. */
  maxTimeBuckets: number;
  /** Example records kept per error group or finding. */
  samplesPerGroup: number;
  /** HAR files are parsed whole, so they get their own ceiling. */
  maxHarBytes: number;
  /** Entries kept for the HAR waterfall. */
  maxHarEntries: number;
}

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  maxInputBytes: Number.POSITIVE_INFINITY,
  maxDecompressedBytes: 32 * 1024 ** 3,
  maxCompressionRatio: 300,
  ratioCheckAfterBytes: 16 * 1024 * 1024,
  maxLineLength: 64 * 1024,
  maxRecordLines: 200,
  topEntries: 5000,
  maxErrorGroups: 2000,
  maxTimeBuckets: 1500,
  samplesPerGroup: 3,
  maxHarBytes: 400 * 1024 * 1024,
  maxHarEntries: 50_000,
});

/**
 * Lower ceilings for phones and low-memory browsers. The analysis is the same; tables keep fewer
 * rare entries and HAR files must be smaller.
 */
export const CONSTRAINED_LIMITS: Readonly<Limits> = Object.freeze({
  ...DEFAULT_LIMITS,
  maxDecompressedBytes: 4 * 1024 ** 3,
  topEntries: 1500,
  maxErrorGroups: 500,
  maxTimeBuckets: 800,
  maxHarBytes: 120 * 1024 * 1024,
  maxHarEntries: 15_000,
});

export function resolveLimits(
  overrides?: Partial<Limits>,
  base: Readonly<Limits> = DEFAULT_LIMITS,
): Limits {
  const limits = { ...base };
  if (!overrides) return limits;
  for (const key of Object.keys(overrides) as (keyof Limits)[]) {
    const value = overrides[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) {
      throw new RangeError(`limit ${key} must be a positive number`);
    }
    limits[key] = value;
  }
  return limits;
}
