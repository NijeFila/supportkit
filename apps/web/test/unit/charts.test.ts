import { describe, expect, it } from 'vitest';
import { groupBuckets } from '../../src/components/charts';
import { fromInputValue, toInputValue } from '../../src/format';

describe('groupBuckets', () => {
  const starts = Array.from({ length: 10 }, (_, i) => i * 60_000);
  const series = [{ key: 'a', label: 'A', color: '--series-1', values: starts.map(() => 1) }];

  it('keeps buckets as they are when they fit', () => {
    const { groups, widthMs } = groupBuckets(starts, series, 60_000, 20);
    expect(groups).toHaveLength(10);
    expect(widthMs).toBe(60_000);
  });

  it('merges neighbours without losing counts', () => {
    const { groups, widthMs } = groupBuckets(starts, series, 60_000, 4);
    expect(groups.map((g) => g.values[0])).toEqual([3, 3, 3, 1]);
    expect(groups.reduce((sum, g) => sum + g.values[0]!, 0)).toBe(10);
    expect(widthMs).toBe(180_000);
    expect(groups[3]).toMatchObject({ start: 540_000, end: 600_000 });
  });
});

describe('datetime-local values', () => {
  it('round-trips on the log clock without applying the browser zone', () => {
    expect(fromInputValue('2026-03-10T14:00')).toBe(Date.UTC(2026, 2, 10, 14));
    expect(toInputValue(Date.UTC(2026, 2, 10, 14))).toBe('2026-03-10T14:00');
    expect(fromInputValue('')).toBeUndefined();
  });
});
