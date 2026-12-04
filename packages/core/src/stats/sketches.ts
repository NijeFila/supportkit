/** 32-bit FNV-1a followed by the murmur3 finalizer, so similar strings land far apart. */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const HLL_BITS = 12;
const HLL_REGISTERS = 1 << HLL_BITS;
/** Standard error of HyperLogLog with 4096 registers: 1.04 / √4096. */
export const DISTINCT_ESTIMATE_ERROR = 1.04 / Math.sqrt(HLL_REGISTERS);

/**
 * Counts distinct values exactly up to `exactLimit`, then switches to a HyperLogLog sketch
 * (4 KiB, about ±1.6% standard error). Used for distinct client addresses, which are not visitors.
 */
export class DistinctCounter {
  private exact: Set<string> | undefined = new Set();
  private registers: Uint8Array | undefined;

  constructor(private readonly exactLimit = 10_000) {}

  add(value: string): void {
    if (this.exact) {
      this.exact.add(value);
      if (this.exact.size > this.exactLimit) {
        this.registers = new Uint8Array(HLL_REGISTERS);
        for (const v of this.exact) this.addToSketch(v);
        this.exact = undefined;
      }
      return;
    }
    this.addToSketch(value);
  }

  private addToSketch(value: string): void {
    const h = hash32(value);
    const index = h >>> (32 - HLL_BITS);
    const rest = (h << HLL_BITS) >>> 0;
    const rank = rest === 0 ? 32 - HLL_BITS + 1 : Math.clz32(rest) + 1;
    const registers = this.registers!;
    if (rank > registers[index]!) registers[index] = rank;
  }

  estimate(): { value: number; exact: boolean } {
    if (this.exact) return { value: this.exact.size, exact: true };
    const registers = this.registers!;
    let sum = 0;
    let zeros = 0;
    for (const r of registers) {
      sum += 2 ** -r;
      if (r === 0) zeros++;
    }
    const m = HLL_REGISTERS;
    const alpha = 0.7213 / (1 + 1.079 / m);
    let estimate = (alpha * m * m) / sum;
    if (estimate <= 2.5 * m && zeros > 0) estimate = m * Math.log(m / zeros);
    return { value: Math.round(estimate), exact: false };
  }
}

/**
 * Quantile sketch with a relative-error guarantee (the DDSketch construction): values are kept in
 * logarithmic buckets, so any reported quantile is within `relativeAccuracy` of a true value at
 * that rank. Memory grows with the logarithm of the value range, not with the number of values.
 */
export class QuantileSketch {
  private readonly gamma: number;
  private readonly logGamma: number;
  private readonly buckets = new Map<number, number>();
  private zeros = 0;
  count = 0;
  sum = 0;
  min = Number.POSITIVE_INFINITY;
  max = Number.NEGATIVE_INFINITY;

  constructor(readonly relativeAccuracy = 0.01) {
    this.gamma = (1 + relativeAccuracy) / (1 - relativeAccuracy);
    this.logGamma = Math.log(this.gamma);
  }

  add(value: number): void {
    if (!(value >= 0) || !Number.isFinite(value)) return;
    this.count++;
    this.sum += value;
    if (value < this.min) this.min = value;
    if (value > this.max) this.max = value;
    if (value < 1e-6) {
      this.zeros++;
      return;
    }
    const index = Math.ceil(Math.log(value) / this.logGamma);
    this.buckets.set(index, (this.buckets.get(index) ?? 0) + 1);
  }

  quantile(q: number): number | undefined {
    if (this.count === 0) return undefined;
    const rank = Math.max(1, Math.ceil(q * this.count));
    if (rank <= this.zeros) return 0;
    let seen = this.zeros;
    const keys = [...this.buckets.keys()].sort((a, b) => a - b);
    for (const key of keys) {
      seen += this.buckets.get(key)!;
      if (seen >= rank) {
        const value = (2 * this.gamma ** key) / (this.gamma + 1);
        return Math.min(Math.max(value, this.min), this.max);
      }
    }
    return this.max;
  }

  get mean(): number | undefined {
    return this.count ? this.sum / this.count : undefined;
  }
}

const COMPACT_BASE = 1.3;
const COMPACT_BUCKETS = 48;
const LOG_COMPACT = Math.log(COMPACT_BASE);

/**
 * Fixed-size duration histogram (48 counters, ~15% relative error) for per-path latency, where a
 * full sketch per path would cost too much memory. Covers 1 ms to roughly 5 minutes.
 */
export class CompactHistogram {
  readonly counts = new Uint32Array(COMPACT_BUCKETS);
  count = 0;

  add(ms: number): void {
    if (!(ms >= 0)) return;
    const index =
      ms <= 1 ? 0 : Math.min(COMPACT_BUCKETS - 1, Math.ceil(Math.log(ms) / LOG_COMPACT));
    this.counts[index]!++;
    this.count++;
  }

  quantile(q: number): number | undefined {
    if (!this.count) return undefined;
    const rank = Math.max(1, Math.ceil(q * this.count));
    let seen = 0;
    for (let i = 0; i < COMPACT_BUCKETS; i++) {
      seen += this.counts[i]!;
      if (seen >= rank) return i === 0 ? 1 : (2 * COMPACT_BASE ** i) / (COMPACT_BASE + 1);
    }
    return undefined;
  }
}
