export interface TopEntry<V> {
  key: string;
  count: number;
  value: V;
}

interface Slot<V> {
  count: number;
  /** How many occurrences the key may have had before it was tracked this time. */
  error: number;
  value: V;
}

/**
 * Counts keys with a fixed memory ceiling (Misra–Gries, pruned in batches).
 *
 * While there are at most `2 × capacity` distinct keys every count is exact. Beyond that the
 * table is pruned to the `capacity` keys with the highest possible counts. A count is what was
 * seen while the key was tracked, so it is never too high and is low by at most `maxUndercount`,
 * which never exceeds `total / (capacity + 1)`; keys that are not in the table occurred at most
 * `maxUndercount` times. Payloads (`value`) only aggregate what was seen while the key was tracked.
 */
export class TopCounter<V> {
  private readonly entriesByKey = new Map<string, Slot<V>>();
  private floor = 0;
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
      entry = { count: 0, error: this.floor, value: this.create() };
      this.entriesByKey.set(key, entry);
    }
    entry.count += n;
    return entry.value;
  }

  private prune(): void {
    const bound = (slot: Slot<V>) => slot.count + slot.error;
    const sorted = [...this.entriesByKey].sort((a, b) => bound(b[1]) - bound(a[1]));
    this.floor = bound(sorted[this.capacity]![1]);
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

  /** Upper bound on how much any count, including a key no longer in the table, can be too low. */
  get maxUndercount(): number {
    return this.floor;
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
