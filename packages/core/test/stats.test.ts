import { describe, expect, it } from 'vitest';
import {
  CompactHistogram,
  DistinctCounter,
  findSpikes,
  QuantileSketch,
  TimeSeries,
  TopCounter,
} from '../src/index.js';

/** Deterministic PRNG so the tests do not depend on Math.random. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

describe('TopCounter', () => {
  it('is exact while the number of keys stays within capacity', () => {
    const top = new TopCounter(10, () => ({ bytes: 0 }));
    for (const [key, n] of [
      ['/a', 5],
      ['/b', 3],
      ['/c', 9],
    ] as const) {
      for (let i = 0; i < n; i++) top.add(key).bytes += 10;
    }
    expect(top.entries()).toEqual([
      { key: '/c', count: 9, value: { bytes: 90 } },
      { key: '/a', count: 5, value: { bytes: 50 } },
      { key: '/b', count: 3, value: { bytes: 30 } },
    ]);
    expect(top.approximate).toBe(false);
    expect(top.total).toBe(17);
  });

  it('keeps heavy hitters and bounds memory under high cardinality', () => {
    const top = new TopCounter(100, () => null);
    const random = rng(7);
    for (let i = 0; i < 200_000; i++) {
      // A few hot keys hidden in a long tail of unique ones.
      const key = random() < 0.3 ? `/hot/${Math.floor(random() * 5)}` : `/cold/${i}`;
      top.add(key);
    }
    expect(top.size).toBeLessThanOrEqual(200);
    const leaders = top
      .entries(5)
      .map((e) => e.key)
      .sort();
    expect(leaders).toEqual(['/hot/0', '/hot/1', '/hot/2', '/hot/3', '/hot/4']);
    expect(top.approximate).toBe(true);
    expect(top.maxUndercount).toBeGreaterThan(0);
    for (const e of top.entries(5)) expect(Math.abs(e.count - 12_000)).toBeLessThan(1000);
  });

  it('bounds the count of a key that is dropped and seen again', () => {
    const top = new TopCounter(1, () => null);
    const stream = ['a', 'a', 'a', 'b', 'c', 'b', 'd', 'b', 'e', 'b', 'f', 'b'];
    for (const key of stream) top.add(key);
    const b = top.get('b');
    expect(b).toBeDefined();
    expect(b!.count + top.maxUndercount).toBeGreaterThanOrEqual(5);
  });

  it('keeps every count within maxUndercount of the exact count', () => {
    const streams: Record<string, (random: () => number, i: number) => string> = {
      uniform: (random) => `k${Math.floor(random() * 300)}`,
      skewed: (random) => `k${Math.floor(1 / (random() + 0.001))}`,
      'unique tail': (random, i) => (random() < 0.4 ? `hot${Math.floor(random() * 8)}` : `u${i}`),
      phases: (random, i) => `p${Math.floor(i / 2000)}-${Math.floor(random() * 40)}`,
      cycling: (_, i) => (i % 3 === 0 ? 'hot' : `c${i % 97}`),
    };
    for (const [name, next] of Object.entries(streams)) {
      for (const capacity of [1, 2, 5, 20, 64]) {
        const random = rng(capacity * 7919 + name.length);
        const top = new TopCounter(capacity, () => null);
        const exact = new Map<string, number>();
        const n = 20_000;
        for (let i = 0; i < n; i++) {
          const key = next(random, i);
          top.add(key);
          exact.set(key, (exact.get(key) ?? 0) + 1);
        }
        const label = `${name}, capacity ${capacity}`;
        expect(top.size, label).toBeLessThanOrEqual(capacity * 2);
        expect(top.maxUndercount, label).toBeLessThanOrEqual(n / (capacity + 1));
        for (const [key, count] of exact) {
          const tracked = top.get(key)?.count ?? 0;
          expect(tracked, `${label}: ${key}`).toBeLessThanOrEqual(count);
          expect(count - tracked, `${label}: ${key}`).toBeLessThanOrEqual(top.maxUndercount);
        }
      }
    }
  });
});

describe('DistinctCounter', () => {
  it('is exact for small sets', () => {
    const counter = new DistinctCounter(1000);
    for (const ip of ['a', 'b', 'a', 'c']) counter.add(ip);
    expect(counter.estimate()).toEqual({ value: 3, exact: true });
  });

  it('estimates large cardinalities within the documented error', () => {
    const counter = new DistinctCounter(1000);
    for (let i = 0; i < 300_000; i++) counter.add(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`);
    const { value, exact } = counter.estimate();
    expect(exact).toBe(false);
    expect(Math.abs(value - 300_000) / 300_000).toBeLessThan(0.05);
  });
});

describe('QuantileSketch', () => {
  it('returns quantiles within one percent relative error', () => {
    const sketch = new QuantileSketch();
    const values: number[] = [];
    const random = rng(3);
    for (let i = 0; i < 50_000; i++) {
      const v = Math.exp(random() * 8); // 1 ms … ~3 s, log-uniform
      values.push(v);
      sketch.add(v);
    }
    values.sort((a, b) => a - b);
    for (const q of [0.5, 0.9, 0.95, 0.99]) {
      const exact = values[Math.ceil(q * values.length) - 1]!;
      expect(Math.abs(sketch.quantile(q)! - exact) / exact).toBeLessThan(0.0105);
    }
    expect(sketch.count).toBe(50_000);
    expect(sketch.max).toBe(values.at(-1));
  });

  it('handles zero durations and empty sketches', () => {
    const sketch = new QuantileSketch();
    expect(sketch.quantile(0.5)).toBeUndefined();
    sketch.add(0);
    sketch.add(0);
    sketch.add(10);
    expect(sketch.quantile(0.5)).toBe(0);
    expect(sketch.quantile(1)).toBeCloseTo(10, 0);
  });
});

describe('CompactHistogram', () => {
  it('estimates percentiles with bounded relative error in a fixed footprint', () => {
    const h = new CompactHistogram();
    for (let i = 1; i <= 1000; i++) h.add(i);
    const p95 = h.quantile(0.95)!;
    expect(Math.abs(p95 - 950) / 950).toBeLessThan(0.16);
    expect(h.count).toBe(1000);
  });
});

describe('TimeSeries', () => {
  it('widens its buckets when the span needs more than the limit', () => {
    const series = new TimeSeries(['requests', 'errors'], 100);
    const start = Date.UTC(2024, 0, 1);
    for (let minute = 0; minute < 24 * 60; minute++) {
      series.add(start + minute * 60_000, { requests: 2, errors: minute === 600 ? 1 : 0 });
    }
    const out = series.toJSON();
    expect(out.bucketMs).toBe(15 * 60_000);
    expect(out.buckets.length).toBeLessThanOrEqual(100);
    expect(out.buckets.reduce((sum, b) => sum + b.values.requests!, 0)).toBe(2 * 24 * 60);
    expect(out.buckets.find((b) => b.values.errors === 1)?.start).toBe(start + 600 * 60_000);
  });

  it('widens for the time span even when few buckets are filled', () => {
    // 200 entries over 30 days: sparse, but the gaps still have to fit into the limit.
    const series = new TimeSeries(['count'], 1500);
    const start = Date.UTC(2026, 2, 1);
    for (let i = 0; i < 200; i++) series.increment(start + i * 3.6 * 3_600_000, 0);
    const out = series.toJSON();
    const slots = (out.buckets.at(-1)!.start - out.buckets[0]!.start) / out.bucketMs + 1;
    expect(slots).toBeLessThanOrEqual(1500);
    expect(series.dense()).toHaveLength(slots);
    expect(out.buckets.reduce((sum, b) => sum + b.values.count, 0)).toBe(200);
  });

  it('fills gaps with zeros when exported densely', () => {
    const series = new TimeSeries(['requests'], 100);
    series.add(0, { requests: 1 });
    series.add(3 * 60_000, { requests: 1 });
    expect(series.dense().map((b) => b.values.requests)).toEqual([1, 0, 0, 1]);
  });
});

describe('findSpikes', () => {
  it('finds bursts far above a robust baseline and merges adjacent buckets', () => {
    const values: number[] = Array.from({ length: 60 }, (_, i) => (i % 7 === 0 ? 3 : 2));
    values[30] = 40;
    values[31] = 55;
    values[45] = 6; // small bump: not an incident
    expect(findSpikes(values, { minCount: 10 })).toEqual([
      { from: 30, to: 31, peak: 55, total: 95, baseline: 2 },
    ]);
  });

  it('reports nothing for flat or tiny series', () => {
    expect(findSpikes([1, 1, 1, 1], { minCount: 5 })).toEqual([]);
    expect(findSpikes([0, 0, 9, 0], { minCount: 10 })).toEqual([]);
  });
});
