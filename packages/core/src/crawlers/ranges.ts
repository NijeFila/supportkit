import { prefixRange, type ParsedIp } from './ip.js';

/** One official IP-range dataset as fetched from its operator. */
export interface RangeDatasetSnapshot {
  id: string;
  operator: string;
  url: string;
  /** Documentation page that points to `url`. */
  docs: string;
  fetchedAt: string;
  /** The dataset's own creation or sync time, when it states one. */
  sourceTimestamp?: string;
  sha256: string;
  prefixes: string[];
}

export type RangeDatasetInfo = Omit<RangeDatasetSnapshot, 'prefixes'> & { prefixCount: number };

interface Ranges {
  v4: Float64Array; // [start, end, start, end, …] merged and sorted
  v6: bigint[];
}

function merge(ranges: [number, number][]): number[] {
  ranges.sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  for (const [start, end] of ranges) {
    const last = out.length - 1;
    if (last > 0 && start <= out[last]! + 1) {
      if (end > out[last]!) out[last] = end;
    } else out.push(start, end);
  }
  return out;
}

function search<T extends number | bigint>(flat: ArrayLike<T>, value: T): boolean {
  let lo = 0;
  let hi = flat.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (value < flat[mid * 2]!) hi = mid - 1;
    else if (value > flat[mid * 2 + 1]!) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Answers "is this address in dataset X?" with binary search over merged ranges. */
export class RangeIndex {
  private constructor(
    private readonly byId: Map<string, Ranges>,
    private readonly meta: RangeDatasetInfo[],
  ) {}

  static fromDatasets(datasets: readonly RangeDatasetSnapshot[]): RangeIndex {
    const byId = new Map<string, Ranges>();
    const meta: RangeDatasetInfo[] = [];
    for (const dataset of datasets) {
      const v4: [number, number][] = [];
      const v6: [bigint, bigint][] = [];
      for (const prefix of dataset.prefixes) {
        const range = prefixRange(prefix);
        if (range?.version === 4) v4.push([range.start, range.end]);
        else if (range?.version === 6) v6.push([range.start, range.end]);
      }
      byId.set(dataset.id, { v4: Float64Array.from(merge(v4)), v6: mergeBig(v6) });
      const { prefixes, ...info } = dataset;
      meta.push({ ...info, prefixCount: prefixes.length });
    }
    return new RangeIndex(byId, meta);
  }

  has(datasetId: string): boolean {
    return this.byId.has(datasetId);
  }

  contains(datasetId: string, ip: ParsedIp): boolean {
    const ranges = this.byId.get(datasetId);
    if (!ranges) return false;
    return ip.version === 4 ? search(ranges.v4, ip.value) : search(ranges.v6, ip.value);
  }

  datasets(): RangeDatasetInfo[] {
    return this.meta.map((m) => ({ ...m }));
  }
}

function mergeBig(ranges: [bigint, bigint][]): bigint[] {
  ranges.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out: bigint[] = [];
  for (const [start, end] of ranges) {
    const last = out.length - 1;
    if (last > 0 && start <= out[last]! + 1n) {
      if (end > out[last]!) out[last] = end;
    } else out.push(start, end);
  }
  return out;
}
