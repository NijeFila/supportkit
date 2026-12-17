import type { Classification, ClientType } from '../crawlers/classify.js';
import type { AccessRecord } from '../formats/types.js';
import { CompactHistogram, DistinctCounter, QuantileSketch } from '../stats/sketches.js';
import { TimeSeries, type SeriesJSON } from '../stats/time-series.js';
import { TopCounter } from '../stats/top-counter.js';
import { probeKind } from './normalize.js';

export interface Ranked {
  key: string;
  count: number;
}

export interface TableMeta {
  /** True when the table hit its capacity, so its counts may be low. */
  approximate: boolean;
  /** No count is low by more than this, and no entry left out occurred more often. */
  maxUndercount: number;
}

export interface PathRow extends Ranked {
  s3xx: number;
  s4xx: number;
  s5xx: number;
  bytes: number;
  /** Requests with a duration. */
  timed: number;
  durationMean?: number;
  /** Approximate (±15%) 95th percentile from a compact histogram. */
  durationP95?: number;
  durationMax?: number;
}

export interface StatusPathRow extends Ranked {
  statuses: Record<string, number>;
  /** Requests from crawlers, tools, scanners and other automated clients. */
  automated: number;
}

export interface DurationStats {
  count: number;
  mean: number;
  p50: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
}

export type TimelineField =
  'requests' | 's2xx' | 's3xx' | 's4xx' | 's5xx' | 'bytes' | 'automated' | 'timed' | 'durationSum';
export const TIMELINE_FIELDS: TimelineField[] = [
  'requests',
  's2xx',
  's3xx',
  's4xx',
  's5xx',
  'bytes',
  'automated',
  'timed',
  'durationSum',
];

export type StatusClass = '1xx' | '2xx' | '3xx' | '4xx' | '5xx' | 'other';

export interface AccessSummary {
  requests: number;
  status: Record<string, number>;
  statusClasses: Record<StatusClass, number>;
  methods: Ranked[];
  bytes: { total: number; responses: number; max: number };
  /** Distinct client addresses: not visitors (shared NAT, proxies, rotating IPs). */
  distinctClients?: { value: number; exact: boolean };
  timeline: SeriesJSON<TimelineField>;
  paths: PathRow[];
  errorPaths4xx: StatusPathRow[];
  errorPaths5xx: StatusPathRow[];
  /** Paths with at least five 5xx responses, highest failure share first. */
  failingPaths: PathRow[];
  redirectPaths: Ranked[];
  slowPaths: PathRow[];
  bandwidthPaths: PathRow[];
  referrers: Ranked[];
  userAgents: Ranked[];
  browsers: Ranked[];
  clientTypes: Record<ClientType, number>;
  clients: Ranked[];
  hosts: Ranked[];
  durations?: DurationStats;
  upstream?: DurationStats;
  probes: { requests: number; paths: StatusPathRow[] };
  tables: Record<'paths' | 'clients' | 'userAgents' | 'referrers' | 'errorPaths', TableMeta>;
}

interface PathAgg {
  s3xx: number;
  s4xx: number;
  s5xx: number;
  bytes: number;
  timed: number;
  durSum: number;
  durMax: number;
  hist?: CompactHistogram;
}

const AUTOMATED: ReadonlySet<ClientType> = new Set([
  'crawler',
  'tool',
  'scanner',
  'monitoring',
  'unknown-bot',
]);

export function statusClass(status: number | undefined): StatusClass {
  if (status === undefined) return 'other';
  const c = Math.floor(status / 100);
  return c >= 1 && c <= 5 ? (`${c}xx` as StatusClass) : 'other';
}

function referrerHost(referer: string | undefined): string {
  if (!referer) return '(none)';
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:?#]+)/i.exec(referer);
  return m ? m[1]!.toLowerCase() : '(other)';
}

function durationStats(sketch: QuantileSketch): DurationStats | undefined {
  if (!sketch.count) return undefined;
  const r = (v: number | undefined) => Math.round((v ?? 0) * 1000) / 1000;
  return {
    count: sketch.count,
    mean: r(sketch.mean),
    p50: r(sketch.quantile(0.5)),
    p90: r(sketch.quantile(0.9)),
    p95: r(sketch.quantile(0.95)),
    p99: r(sketch.quantile(0.99)),
    max: r(sketch.max),
  };
}

function meta(counter: TopCounter<unknown>): TableMeta {
  return { approximate: counter.approximate, maxUndercount: counter.maxUndercount };
}

export interface AggregatorOptions {
  topEntries: number;
  maxTimeBuckets: number;
  /** Rows exported per table. */
  top: number;
}

/** Aggregates access-log requests for one scope (the whole log, or one comparison window). */
export class AccessAggregator {
  requests = 0;
  private readonly status = new Map<number, number>();
  private readonly statusClasses: Record<StatusClass, number> = {
    '1xx': 0,
    '2xx': 0,
    '3xx': 0,
    '4xx': 0,
    '5xx': 0,
    other: 0,
  };
  private readonly methods: TopCounter<null>;
  private bytesTotal = 0;
  private bytesResponses = 0;
  private bytesMax = 0;
  private readonly distinct = new DistinctCounter();
  private sawClient = false;
  readonly timeline: TimeSeries<TimelineField>;
  private readonly paths: TopCounter<PathAgg>;
  private readonly err4xx: TopCounter<{ statuses: Record<string, number>; automated: number }>;
  private readonly err5xx: TopCounter<{ statuses: Record<string, number>; automated: number }>;
  private readonly redirects: TopCounter<null>;
  private readonly referrers: TopCounter<null>;
  private readonly agents: TopCounter<null>;
  private readonly browsers = new Map<string, number>();
  private readonly clientTypes: Record<ClientType, number> = {
    crawler: 0,
    browser: 0,
    tool: 0,
    scanner: 0,
    monitoring: 0,
    'unknown-bot': 0,
    empty: 0,
    other: 0,
  };
  private readonly clients: TopCounter<null>;
  private readonly hosts: TopCounter<null>;
  private readonly durations = new QuantileSketch();
  private readonly upstream = new QuantileSketch();
  private probeRequests = 0;
  private readonly probes: TopCounter<{ statuses: Record<string, number>; automated: number }>;

  constructor(private readonly options: AggregatorOptions) {
    const cap = options.topEntries;
    const statusRow = () => ({ statuses: {} as Record<string, number>, automated: 0 });
    this.methods = new TopCounter(50, () => null);
    this.timeline = new TimeSeries(TIMELINE_FIELDS, options.maxTimeBuckets);
    this.paths = new TopCounter(cap, () => ({
      s3xx: 0,
      s4xx: 0,
      s5xx: 0,
      bytes: 0,
      timed: 0,
      durSum: 0,
      durMax: 0,
    }));
    this.err4xx = new TopCounter(Math.ceil(cap / 2), statusRow);
    this.err5xx = new TopCounter(Math.ceil(cap / 2), statusRow);
    this.redirects = new TopCounter(Math.ceil(cap / 4), () => null);
    this.referrers = new TopCounter(1000, () => null);
    this.agents = new TopCounter(1000, () => null);
    this.clients = new TopCounter(cap, () => null);
    this.hosts = new TopCounter(500, () => null);
    this.probes = new TopCounter(300, statusRow);
  }

  add(record: AccessRecord, cls: Classification, path: string, rawPath: string): void {
    this.requests++;
    const status = record.status;
    const sc = statusClass(status);
    this.statusClasses[sc]++;
    if (status !== undefined) this.status.set(status, (this.status.get(status) ?? 0) + 1);
    if (record.method) this.methods.add(record.method);
    const bytes = record.bytes;
    if (bytes !== undefined) {
      this.bytesTotal += bytes;
      this.bytesResponses++;
      if (bytes > this.bytesMax) this.bytesMax = bytes;
    }
    if (record.client) {
      this.distinct.add(record.client);
      this.clients.add(record.client);
      this.sawClient = true;
    }
    const automated = AUTOMATED.has(cls.type);
    this.clientTypes[cls.type]++;
    if (cls.type === 'browser')
      this.browsers.set(cls.family, (this.browsers.get(cls.family) ?? 0) + 1);
    if (record.userAgent) this.agents.add(record.userAgent);
    this.referrers.add(referrerHost(record.referer));
    if (record.host) this.hosts.add(record.host.toLowerCase());

    const agg = this.paths.add(path);
    if (sc === '3xx') agg.s3xx++;
    else if (sc === '4xx') agg.s4xx++;
    else if (sc === '5xx') agg.s5xx++;
    if (bytes) agg.bytes += bytes;
    const duration = record.durationMs;
    if (duration !== undefined) {
      this.durations.add(duration);
      agg.timed++;
      agg.durSum += duration;
      if (duration > agg.durMax) agg.durMax = duration;
      (agg.hist ??= new CompactHistogram()).add(duration);
    }
    if (record.upstreamMs !== undefined) this.upstream.add(record.upstreamMs);

    if (sc === '4xx' || sc === '5xx') {
      const row = (sc === '4xx' ? this.err4xx : this.err5xx).add(path);
      row.statuses[status!] = (row.statuses[status!] ?? 0) + 1;
      if (automated) row.automated++;
    } else if (sc === '3xx') {
      this.redirects.add(path);
    }
    if (probeKind(rawPath)) {
      this.probeRequests++;
      const row = this.probes.add(rawPath);
      const key = status === undefined ? '-' : String(status);
      row.statuses[key] = (row.statuses[key] ?? 0) + 1;
      if (automated) row.automated++;
    }

    if (record.time) {
      const row = this.timeline.row(record.time.ms);
      row[0]!++;
      if (sc === '2xx') row[1]!++;
      else if (sc === '3xx') row[2]!++;
      else if (sc === '4xx') row[3]!++;
      else if (sc === '5xx') row[4]!++;
      if (bytes) row[5]! += bytes;
      if (automated) row[6]!++;
      if (duration !== undefined) {
        row[7]!++;
        row[8]! += duration;
      }
    }
  }

  summary(): AccessSummary {
    const top = this.options.top;
    const pathRows = this.paths.entries().map(({ key, count, value }): PathRow => {
      const row: PathRow = {
        key,
        count,
        s3xx: value.s3xx,
        s4xx: value.s4xx,
        s5xx: value.s5xx,
        bytes: value.bytes,
        timed: value.timed,
      };
      if (value.timed) {
        row.durationMean = Math.round((value.durSum / value.timed) * 1000) / 1000;
        row.durationMax = value.durMax;
        // The histogram answers with its bucket's midpoint, which can lie above every value seen.
        row.durationP95 = Math.min(Math.round(value.hist!.quantile(0.95)!), value.durMax);
      }
      return row;
    });
    const statusRows = (
      counter: TopCounter<{ statuses: Record<string, number>; automated: number }>,
    ) =>
      counter.entries(top).map(({ key, count, value }) => ({
        key,
        count,
        statuses: { ...value.statuses },
        automated: value.automated,
      }));
    const ranked = (counter: TopCounter<unknown>, limit = top) =>
      counter.entries(limit).map(({ key, count }) => ({ key, count }));
    const status: Record<string, number> = {};
    for (const [code, n] of [...this.status].sort((a, b) => a[0] - b[0])) status[code] = n;

    const durations = durationStats(this.durations);
    const upstream = durationStats(this.upstream);
    return {
      requests: this.requests,
      status,
      statusClasses: { ...this.statusClasses },
      methods: ranked(this.methods, 50),
      bytes: { total: this.bytesTotal, responses: this.bytesResponses, max: this.bytesMax },
      ...(this.sawClient ? { distinctClients: this.distinct.estimate() } : {}),
      timeline: this.timeline.toJSON(),
      paths: pathRows.slice(0, top),
      errorPaths4xx: statusRows(this.err4xx),
      errorPaths5xx: statusRows(this.err5xx),
      failingPaths: pathRows
        .filter((r) => r.s5xx >= 5)
        .sort((a, b) => b.s5xx / b.count - a.s5xx / a.count || b.s5xx - a.s5xx)
        .slice(0, top),
      redirectPaths: ranked(this.redirects),
      slowPaths: pathRows
        .filter((r) => r.timed >= 5 && r.durationP95 !== undefined)
        .sort((a, b) => b.durationP95! - a.durationP95! || b.timed - a.timed)
        .slice(0, top),
      bandwidthPaths: [...pathRows]
        .filter((r) => r.bytes > 0)
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, top),
      referrers: ranked(this.referrers),
      userAgents: ranked(this.agents),
      browsers: [...this.browsers]
        .sort((a, b) => b[1] - a[1])
        .map(([key, count]) => ({ key, count })),
      clientTypes: { ...this.clientTypes },
      clients: ranked(this.clients),
      hosts: ranked(this.hosts),
      ...(durations ? { durations } : {}),
      ...(upstream ? { upstream } : {}),
      probes: { requests: this.probeRequests, paths: statusRows(this.probes) },
      tables: {
        paths: meta(this.paths),
        clients: meta(this.clients),
        userAgents: meta(this.agents),
        referrers: meta(this.referrers),
        errorPaths: {
          approximate: this.err4xx.approximate || this.err5xx.approximate,
          maxUndercount: Math.max(this.err4xx.maxUndercount, this.err5xx.maxUndercount),
        },
      },
    };
  }
}
