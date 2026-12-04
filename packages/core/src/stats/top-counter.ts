export interface TopEntry<V> {
  key: string;
  count: number;
  value: V;
}

/**
 * Counts keys with a fixed memory ceiling.
 *
 * While there are at most `2 × capacity` distinct keys every count is exact. Beyond that the
 * table is pruned to the `capacity` largest entries; a key that is pruned and seen again restarts
 * from zero, so its count can be low by at most `maxUndercount`. Keys that are genuinely frequent
 * survive pruning, which is what ranked tables need. Payloads (`value`) only aggregate what was
 * seen while the key was tracked.
 */
export class TopCounter<V> {
  private readonly entriesByKey = new Map<string, { count: number; value: V }>();
  private dropped = 0;
  private pruned = false;
  total = 0;

  constructor(
    private readonly capacity: number,
    private readonly create: () => V,
  ) {}

  /** Counts one occurrence (or `n`) of `key` and returns its payload for further aggregation. */
  add(key: string, n = 1): V {
    this.total += n;
    let entry = this.entriesByKey.get(key);
    if (!entry) {
      if (this.entriesByKey.size >= this.capacity * 2) this.prune();
      entry = { count: 0, value: this.create() };
      this.entriesByKey.set(key, entry);
    }
    entry.count += n;
    return entry.value;
  }

  private prune(): void {
    const sorted = [...this.entriesByKey].sort((a, b) => b[1].count - a[1].count);
    const removed = sorted[this.capacity];
    if (removed) this.dropped = Math.max(this.dropped, removed[1].count);
    this.entriesByKey.clear();
    for (const [key, entry] of sorted.slice(0, this.capacity)) this.entriesByKey.set(key, entry);
    this.pruned = true;
  }

  get size(): number {
    return this.entriesByKey.size;
  }

  /** True once pruning happened: counts of rarer keys may be low. */
  get approximate(): boolean {
    return this.pruned;
  }

  /** Upper bound on how much any reported count can be too low. */
  get maxUndercount(): number {
    return this.dropped;
  }

  entries(limit = this.capacity): TopEntry<V>[] {
    return [...this.entriesByKey]
      .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1))
      .slice(0, limit)
      .map(([key, entry]) => ({ key, count: entry.count, value: entry.value }));
  }

  get(key: string): { count: number; value: V } | undefined {
    return this.entriesByKey.get(key);
  }
}
