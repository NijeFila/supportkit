import { normalizeTarget } from '../access/normalize.js';
import type { TimeWindow } from '../access/compare.js';
import { InputError } from '../errors.js';
import { sortFindings, type Finding } from '../findings.js';
import type { EventRecord, Level } from '../formats/types.js';
import type { ByteSource } from '../io/source.js';
import { resolveLimits } from '../limits.js';
import { openLog, type Coverage, type EventInput, type OpenLogOptions } from '../pipeline.js';
import { TimeSeries, densify, findSpikes, type SeriesJSON } from '../stats/time-series.js';
import { TopCounter } from '../stats/top-counter.js';
import type { Timestamp } from '../time/timestamp.js';
import { errorFindings } from './findings.js';
import { fingerprint } from './fingerprint.js';
import { matchRule, type RuleMatch } from './rules.js';

export interface ErrorFilter {
  from?: number;
  to?: number;
  levels?: Level[];
  /** Substring of the source (`php`, `nginx`, a logger name). */
  source?: string;
  /** Case-insensitive substring of the message. */
  text?: string;
}

export interface ErrorAnalysisOptions extends Omit<OpenLogOptions, 'kind'> {
  filter?: ErrorFilter;
  windows?: TimeWindow[];
  /** Groups returned in the result (all groups are tracked up to `limits.maxErrorGroups`). */
  top?: number;
}

/** A trimmed copy of an entry kept as an example. Raw log text: sanitize before sharing. */
export interface EventSample {
  time?: Timestamp;
  rawTime?: string;
  message: string;
  detail?: string[];
  client?: string;
  request?: string;
}

export interface ErrorGroup {
  /** Stable 8-hex-digit id derived from the fingerprint. */
  id: string;
  template: string;
  level: Level;
  levelLabel?: string;
  source?: string;
  exception?: string;
  file?: string;
  line?: number;
  code?: string;
  count: number;
  firstSeen?: Timestamp;
  lastSeen?: Timestamp;
  rule?: RuleMatch;
  samples: EventSample[];
  /** Normalized requests that triggered the entry (nginx and Apache record them). */
  requests: { key: string; count: number }[];
  clients: number;
  timeline: SeriesJSON<'count'>;
}

export interface Incident {
  from: number;
  to: number;
  /** Error and fatal entries in the window. */
  count: number;
  baseline: number;
  /** Groups with entries in the window. Counts are approximate when a group's buckets are wider than the window. */
  groups: { id: string; count: number }[];
  approximate: boolean;
}

export interface ErrorAnalysis {
  kind: 'events';
  coverage: Coverage;
  filter?: ErrorFilter;
  filteredOut: number;
  timeRange?: { start: number; end: number };
  summary: {
    entries: number;
    levels: Record<Level, number>;
    sources: { key: string; count: number }[];
    groups: number;
    /** True when there were more distinct groups than `maxErrorGroups`; rare groups may be merged out. */
    groupsApproximate: boolean;
    timeline: SeriesJSON<'entries' | 'errors' | 'warnings'>;
  };
  groups: ErrorGroup[];
  incidents: Incident[];
  comparison?: {
    labels: [string, string];
    newGroups: { id: string; count: number }[];
    increasedGroups: { id: string; a: number; b: number }[];
  };
  findings: Finding[];
}

interface GroupAgg {
  id: string;
  template: string;
  record: EventRecord;
  first?: Timestamp;
  last?: Timestamp;
  rule?: RuleMatch;
  samples: EventSample[];
  requests: TopCounter<null>;
  clients: Set<string>;
  timeline: TimeSeries<'count'>;
  windowCounts: number[];
}

const LEVELS: Level[] = ['fatal', 'error', 'warning', 'notice', 'info', 'debug', 'unknown'];

function sampleOf(record: EventRecord): EventSample {
  return {
    ...(record.time ? { time: record.time } : {}),
    ...(record.rawTime ? { rawTime: record.rawTime } : {}),
    message: record.message.slice(0, 2000),
    ...(record.detail ? { detail: record.detail.slice(0, 30).map((l) => l.slice(0, 500)) } : {}),
    ...(record.client ? { client: record.client } : {}),
    ...(record.request ? { request: record.request.slice(0, 500) } : {}),
  };
}

function requestKey(request: string): string {
  const m = /^([A-Z]+) (\S+)/.exec(request);
  return m ? `${m[1]} ${normalizeTarget(m[2]!)}` : request.slice(0, 200);
}

function compileFilter(filter: ErrorFilter): (r: EventRecord) => boolean {
  const levels = filter.levels?.length ? new Set(filter.levels) : undefined;
  const text = filter.text?.toLowerCase();
  return (r) =>
    (filter.from === undefined || (r.time !== undefined && r.time.ms >= filter.from)) &&
    (filter.to === undefined || (r.time !== undefined && r.time.ms < filter.to)) &&
    (!levels || levels.has(r.level)) &&
    (!filter.source || (r.source ?? '').includes(filter.source)) &&
    (!text || r.message.toLowerCase().includes(text));
}

/**
 * Streams an error or application log once: groups equivalent entries, links groups to diagnostic
 * rules, finds bursts of errors and compares windows.
 */
export async function analyzeErrorLog(
  source: ByteSource,
  options: ErrorAnalysisOptions = {},
): Promise<ErrorAnalysis> {
  const input = await openLog(source, options);
  if (input.kind !== 'events') {
    throw new InputError(
      'unsupported-format',
      `This looks like an access log (${input.format.label}), not an error or application log.`,
      input.format.id,
    );
  }
  return analyzeErrorInput(input, options);
}

/** Analyses an error or application log that `openLog` already opened. */
export async function analyzeErrorInput(
  input: EventInput,
  options: ErrorAnalysisOptions = {},
): Promise<ErrorAnalysis> {
  const limits = resolveLimits(options.limits);
  const filter = compileFilter(options.filter ?? {});
  const windows = (options.windows ?? []).slice(0, 2);
  const groups = new TopCounter<GroupAgg | null>(limits.maxErrorGroups, () => null);
  const levels = Object.fromEntries(LEVELS.map((l) => [l, 0])) as Record<Level, number>;
  const sources = new TopCounter<null>(200, () => null);
  const timeline = new TimeSeries(
    ['entries', 'errors', 'warnings'] as const,
    limits.maxTimeBuckets,
  );
  let entries = 0;
  let filteredOut = 0;
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;

  for await (const batch of input.records()) {
    for (const record of batch) {
      if (!filter(record)) {
        filteredOut++;
        continue;
      }
      entries++;
      levels[record.level]++;
      if (record.source) sources.add(record.source);
      const ms = record.time?.ms;
      const isError = record.level === 'error' || record.level === 'fatal';
      if (ms !== undefined) {
        if (ms < start) start = ms;
        if (ms > end) end = ms;
        const row = timeline.row(ms);
        row[0]!++;
        if (isError) row[1]!++;
        else if (record.level === 'warning') row[2]!++;
      }

      const { key, id, template } = fingerprint(record);
      const entry = groups.get(key);
      let agg = entry?.value;
      groups.add(key);
      if (!agg) {
        agg = {
          id,
          template,
          record: { ...record, message: '', detail: [] },
          rule: matchRule(record),
          samples: [],
          requests: new TopCounter(50, () => null),
          clients: new Set(),
          timeline: new TimeSeries(['count'], 300),
          windowCounts: windows.map(() => 0),
        };
        groups.get(key)!.value = agg;
      }
      if (record.time) {
        if (!agg.first || record.time.ms < agg.first.ms) agg.first = record.time;
        if (!agg.last || record.time.ms >= agg.last.ms) agg.last = record.time;
        agg.timeline.increment(record.time.ms, 0);
      }
      // Keep the first examples and always the latest one, so both ends of a group are visible.
      if (agg.samples.length < limits.samplesPerGroup) agg.samples.push(sampleOf(record));
      else agg.samples[agg.samples.length - 1] = sampleOf(record);
      if (record.request) agg.requests.add(requestKey(record.request));
      if (record.client && agg.clients.size < 10_000) agg.clients.add(record.client);
      if (ms !== undefined) {
        windows.forEach((w, i) => {
          if ((w.from === undefined || ms >= w.from) && (w.to === undefined || ms < w.to))
            agg.windowCounts[i]!++;
        });
      }
    }
  }

  const top = options.top ?? 200;
  const ranked = groups.entries().filter((e) => e.value !== null);
  const errorGroups: ErrorGroup[] = ranked.slice(0, top).map(({ count, value }) => {
    const agg = value!;
    const r = agg.record;
    return {
      id: agg.id,
      template: agg.template,
      level: r.level,
      ...(r.levelLabel ? { levelLabel: r.levelLabel } : {}),
      ...(r.source ? { source: r.source } : {}),
      ...(r.exception ? { exception: r.exception } : {}),
      ...(r.file ? { file: r.file } : {}),
      ...(r.line !== undefined ? { line: r.line } : {}),
      ...(r.code ? { code: r.code } : {}),
      count,
      ...(agg.first ? { firstSeen: agg.first, lastSeen: agg.last } : {}),
      ...(agg.rule ? { rule: agg.rule } : {}),
      samples: agg.samples,
      requests: agg.requests.entries(10).map(({ key, count: n }) => ({ key, count: n })),
      clients: agg.clients.size,
      timeline: agg.timeline.toJSON(),
    };
  });

  const series = timeline.toJSON();
  const dense = densify(series);
  const bucketMs = series.bucketMs;
  const incidents: Incident[] = findSpikes(
    dense.map((b) => b.values.errors),
    { minCount: 5 },
  )
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)
    .map((spike) => {
      const from = dense[spike.from]!.start;
      const to = dense[spike.to]!.start + bucketMs;
      let approximate = false;
      const inWindow = ranked
        .map(({ value }) => {
          const g = value!;
          if (g.record.level !== 'error' && g.record.level !== 'fatal')
            return { id: g.id, count: 0 };
          const gs = g.timeline.toJSON();
          if (gs.bucketMs > to - from) approximate = true;
          const count = gs.buckets
            .filter((b) => b.start < to && b.start + gs.bucketMs > from)
            .reduce((sum, b) => sum + b.values.count, 0);
          return { id: g.id, count };
        })
        .filter((g) => g.count > 0)
        .sort((a, b) => b.count - a.count)
        .slice(0, 5);
      return {
        from,
        to,
        count: spike.total,
        baseline: spike.baseline,
        groups: inWindow,
        approximate,
      };
    })
    .sort((a, b) => a.from - b.from);

  let comparison: ErrorAnalysis['comparison'];
  if (windows.length === 2) {
    const all = ranked.map(({ value }) => value!);
    comparison = {
      labels: [windows[0]!.label ?? 'A', windows[1]!.label ?? 'B'],
      newGroups: all
        .filter((g) => g.windowCounts[0] === 0 && g.windowCounts[1]! > 0)
        .sort((a, b) => b.windowCounts[1]! - a.windowCounts[1]!)
        .slice(0, 20)
        .map((g) => ({ id: g.id, count: g.windowCounts[1]! })),
      increasedGroups: all
        .filter((g) => g.windowCounts[0]! > 0 && g.windowCounts[1]! > g.windowCounts[0]! * 2)
        .sort(
          (a, b) =>
            b.windowCounts[1]! - b.windowCounts[0]! - (a.windowCounts[1]! - a.windowCounts[0]!),
        )
        .slice(0, 20)
        .map((g) => ({ id: g.id, a: g.windowCounts[0]!, b: g.windowCounts[1]! })),
    };
  }

  const coverage = input.coverage();
  const summary: ErrorAnalysis['summary'] = {
    entries,
    levels,
    sources: sources.entries(20).map(({ key, count }) => ({ key, count })),
    groups: ranked.length,
    groupsApproximate: groups.approximate,
    timeline: series,
  };
  return {
    kind: 'events',
    coverage,
    ...(options.filter ? { filter: options.filter } : {}),
    filteredOut,
    ...(start <= end ? { timeRange: { start, end } } : {}),
    summary,
    groups: errorGroups,
    incidents,
    ...(comparison ? { comparison } : {}),
    findings: sortFindings(errorFindings(errorGroups, incidents, comparison)),
  };
}
