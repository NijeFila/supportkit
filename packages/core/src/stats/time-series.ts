const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Bucket widths tried in order when a series needs more buckets than allowed. */
export const BUCKET_WIDTHS = [
  MINUTE,
  5 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  7 * DAY,
];

export interface SeriesBucket<K extends string> {
  start: number;
  values: Record<K, number>;
}

export interface SeriesJSON<K extends string> {
  bucketMs: number;
  fields: K[];
  buckets: SeriesBucket<K>[];
}

/**
 * Time series with a bounded number of buckets. It starts at one-minute resolution and doubles
 * up to coarser widths as the covered span grows, re-bucketing what it already has. The limit
 * applies to the span from first to last bucket, empty ones included, so the series can always
 * be filled in densely. Times are whatever the records carry: instants for zoned logs,
 * wall-clock values for floating ones.
 */
export class TimeSeries<K extends string> {
  private width = BUCKET_WIDTHS[0]!;
  private buckets = new Map<number, Float64Array>();
  private minKey = Number.POSITIVE_INFINITY;
  private maxKey = Number.NEGATIVE_INFINITY;

  constructor(
    readonly fields: readonly K[],
    private readonly maxBuckets: number,
  ) {}

  add(ms: number, values: Partial<Record<K, number>>): void {
    const row = this.row(ms);
    for (let i = 0; i < this.fields.length; i++) {
      const v = values[this.fields[i]!];
      if (v) row[i]! += v;
    }
  }

  /** Increments one field; the hot path for per-request counting. */
  increment(ms: number, field: number, by = 1): void {
    this.row(ms)[field]! += by;
  }

  row(ms: number): Float64Array {
    const key = Math.floor(ms / this.width);
    let row = this.buckets.get(key);
    if (!row) {
      const min = Math.min(this.minKey, key);
      const max = Math.max(this.maxKey, key);
      if (max - min + 1 > this.maxBuckets) {
        this.widen((max - min + 1) * this.width);
        return this.row(ms);
      }
      this.minKey = min;
      this.maxKey = max;
      row = new Float64Array(this.fields.length);
      this.buckets.set(key, row);
    }
    return row;
  }

  private widen(spanMs: number): void {
    let width = this.width;
    for (const candidate of BUCKET_WIDTHS) {
      if (candidate > width && spanMs / candidate <= this.maxBuckets) {
        width = candidate;
        break;
      }
    }
    if (width === this.width) {
      // Even the widest step is too fine (outliers years apart): keep doubling.
      width = this.width * 2;
      while (spanMs / width > this.maxBuckets) width *= 2;
    }
    const old = this.buckets;
    const oldWidth = this.width;
    this.width = width;
    this.buckets = new Map();
    this.minKey = Number.POSITIVE_INFINITY;
    this.maxKey = Number.NEGATIVE_INFINITY;
    for (const [key, row] of old) {
      const target = this.row(key * oldWidth);
      for (let i = 0; i < row.length; i++) target[i]! += row[i]!;
    }
  }

  get bucketMs(): number {
    return this.width;
  }

  get size(): number {
    return this.buckets.size;
  }

  toJSON(): SeriesJSON<K> {
    const keys = [...this.buckets.keys()].sort((a, b) => a - b);
    return {
      bucketMs: this.width,
      fields: [...this.fields],
      buckets: keys.map((key) => ({
        start: key * this.width,
        values: this.toValues(this.buckets.get(key)!),
      })),
    };
  }

  /** Buckets from first to last with empty ones filled in, capped at `maxBuckets × 4` entries. */
  dense(): SeriesBucket<K>[] {
    return densify(this.toJSON(), this.maxBuckets * 4);
  }

  private toValues(row: Float64Array): Record<K, number> {
    const values = {} as Record<K, number>;
    this.fields.forEach((field, i) => (values[field] = row[i]!));
    return values;
  }
}

export function densify<K extends string>(series: SeriesJSON<K>, cap = 10_000): SeriesBucket<K>[] {
  const { buckets, bucketMs, fields } = series;
  if (buckets.length < 2) return buckets;
  const first = buckets[0]!.start;
  const last = buckets.at(-1)!.start;
  if ((last - first) / bucketMs + 1 > cap) return buckets;
  const byStart = new Map(buckets.map((b) => [b.start, b]));
  const out: SeriesBucket<K>[] = [];
  for (let start = first; start <= last; start += bucketMs) {
    out.push(
      byStart.get(start) ?? {
        start,
        values: Object.fromEntries(fields.map((f) => [f, 0])) as Record<K, number>,
      },
    );
  }
  return out;
}

export interface Spike {
  /** Index of the first and last bucket of the burst. */
  from: number;
  to: number;
  peak: number;
  total: number;
  /** Median bucket value the burst was compared with. */
  baseline: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Finds bursts in a series of counts. A bucket is part of a burst when it is at least `minCount`
 * and exceeds the median by six robust deviations (scaled MAD, floored at √median and 1, so a
 * mostly-zero series still needs a real burst). Adjacent burst buckets are merged.
 */
export function findSpikes(
  values: readonly number[],
  options: { minCount: number; sensitivity?: number },
): Spike[] {
  if (values.length < 4) return [];
  const base = median(values as number[]);
  const mad = median(values.map((v) => Math.abs(v - base)));
  const scale = Math.max(mad * 1.4826, Math.sqrt(base), 1);
  const threshold = base + (options.sensitivity ?? 6) * scale;
  const spikes: Spike[] = [];
  let current: Spike | undefined;
  values.forEach((value, index) => {
    if (value >= options.minCount && value > threshold) {
      if (current && current.to === index - 1) {
        current.to = index;
        current.peak = Math.max(current.peak, value);
        current.total += value;
      } else {
        current = { from: index, to: index, peak: value, total: value, baseline: base };
        spikes.push(current);
      }
    }
  });
  return spikes;
}
