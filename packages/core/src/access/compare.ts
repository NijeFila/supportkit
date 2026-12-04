import type { AccessSummary, StatusClass } from './aggregate.js';

export interface TimeWindow {
  label?: string;
  /** Inclusive start, ms. */
  from?: number;
  /** Exclusive end, ms. */
  to?: number;
}

export interface WindowComparison {
  labels: [string, string];
  requests: { a: number; b: number };
  /** Requests per hour, when both windows have a known length. */
  perHour?: { a: number; b: number };
  statusShare: Record<StatusClass, { a: number; b: number }>;
  p95?: { a?: number; b?: number };
  /** Paths with server errors in the second window and none in the first. */
  newErrorPaths: { key: string; a: number; b: number }[];
  /** Paths whose server-error count grew most between the windows. */
  increasedErrorPaths: { key: string; a: number; b: number }[];
}

function windowHours(window: TimeWindow, summary: AccessSummary): number | undefined {
  let { from, to } = window;
  const buckets = summary.timeline.buckets;
  if (from === undefined && buckets.length) from = buckets[0]!.start;
  if (to === undefined && buckets.length) to = buckets.at(-1)!.start + summary.timeline.bucketMs;
  if (from === undefined || to === undefined || to <= from) return undefined;
  return (to - from) / 3_600_000;
}

export function compareWindows(
  windows: [TimeWindow, TimeWindow],
  summaries: [AccessSummary, AccessSummary],
): WindowComparison {
  const [wa, wb] = windows;
  const [a, b] = summaries;
  const share = (s: AccessSummary, cls: StatusClass) =>
    s.requests ? s.statusClasses[cls] / s.requests : 0;
  const classes: StatusClass[] = ['1xx', '2xx', '3xx', '4xx', '5xx', 'other'];
  const statusShare = Object.fromEntries(
    classes.map((c) => [c, { a: share(a, c), b: share(b, c) }]),
  ) as WindowComparison['statusShare'];

  const before = new Map(a.errorPaths5xx.map((p) => [p.key, p.count]));
  const hoursA = windowHours(wa, a);
  const hoursB = windowHours(wb, b);
  const scale = hoursA && hoursB ? hoursB / hoursA : 1;
  const newErrorPaths: WindowComparison['newErrorPaths'] = [];
  const increased: WindowComparison['increasedErrorPaths'] = [];
  for (const row of b.errorPaths5xx) {
    const prior = before.get(row.key) ?? 0;
    if (prior === 0) newErrorPaths.push({ key: row.key, a: 0, b: row.count });
    else if (row.count > prior * scale * 1.5)
      increased.push({ key: row.key, a: prior, b: row.count });
  }
  increased.sort((x, y) => y.b - y.a * scale - (x.b - x.a * scale));

  return {
    labels: [wa.label ?? 'A', wb.label ?? 'B'],
    requests: { a: a.requests, b: b.requests },
    ...(hoursA && hoursB ? { perHour: { a: a.requests / hoursA, b: b.requests / hoursB } } : {}),
    statusShare,
    ...(a.durations || b.durations ? { p95: { a: a.durations?.p95, b: b.durations?.p95 } } : {}),
    newErrorPaths: newErrorPaths.slice(0, 20),
    increasedErrorPaths: increased.slice(0, 20),
  };
}
