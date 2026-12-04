import type { Classification, CrawlerIdentity, UnverifiedReason } from '../crawlers/classify.js';
import type { RangeDatasetInfo } from '../crawlers/ranges.js';
import {
  REGISTRY_VERSION,
  type CrawlerCategory,
  type CrawlerDefinition,
} from '../crawlers/registry.js';
import type { AccessRecord } from '../formats/types.js';
import { TimeSeries, type SeriesJSON } from '../stats/time-series.js';
import { TopCounter } from '../stats/top-counter.js';
import { statusClass, type Ranked, type StatusClass, type StatusPathRow } from './aggregate.js';
import type { SpecialFile } from './normalize.js';

export interface SpecialFileStats {
  count: number;
  statuses: Record<string, number>;
}

export interface CrawlerRow {
  id: string;
  name: string;
  operator: string;
  category: CrawlerCategory;
  docs?: string;
  requests: number;
  verified: number;
  mismatch: number;
  unverified: number;
  /** Why requests stayed unverified. */
  reasons: Partial<Record<UnverifiedReason, number>>;
  statusClasses: Record<StatusClass, number>;
  bytes: number;
  firstSeen?: number;
  lastSeen?: number;
  paths: Ranked[];
  failedPaths: StatusPathRow[];
  timeline: SeriesJSON<'requests' | 'errors'>;
  /** Addresses that used this crawler's User-Agent from outside its published ranges. */
  mismatchClients: Ranked[];
  special: Record<SpecialFile, SpecialFileStats>;
}

export interface CrawlerSummary {
  registryVersion: string;
  /** Verification datasets that were loaded; empty when verification was not available. */
  datasets: RangeDatasetInfo[];
  totals: {
    requests: number;
    crawler: number;
    verified: number;
    mismatch: number;
    unverified: number;
    browser: number;
    tool: number;
    scanner: number;
    monitoring: number;
    unknownBot: number;
    empty: number;
    other: number;
  };
  crawlers: CrawlerRow[];
  unknownBots: Ranked[];
  tools: Ranked[];
  /** Requests for robots.txt, sitemaps, feeds and llms.txt from any client. */
  special: Record<SpecialFile, SpecialFileStats & { crawlerRequests: number }>;
  /** Crawler requests whose client address was private, so verification was impossible. */
  privateClientRequests: number;
}

interface CrawlerAgg {
  def: CrawlerDefinition;
  requests: number;
  identity: Record<CrawlerIdentity, number>;
  reasons: Partial<Record<UnverifiedReason, number>>;
  statusClasses: Record<StatusClass, number>;
  bytes: number;
  first?: number;
  last?: number;
  paths: TopCounter<null>;
  failed: TopCounter<{ statuses: Record<string, number>; automated: number }>;
  timeline: TimeSeries<'requests' | 'errors'>;
  mismatchClients: TopCounter<null>;
  special: Record<SpecialFile, SpecialFileStats>;
}

const emptySpecial = (): Record<SpecialFile, SpecialFileStats> => ({
  robots: { count: 0, statuses: {} },
  sitemaps: { count: 0, statuses: {} },
  feeds: { count: 0, statuses: {} },
  llms: { count: 0, statuses: {} },
});

function bump(stats: SpecialFileStats, status: number | undefined): void {
  stats.count++;
  const key = status === undefined ? '-' : String(status);
  stats.statuses[key] = (stats.statuses[key] ?? 0) + 1;
}

/** Per-crawler statistics. Memory is bounded by the registry size and per-crawler table caps. */
export class CrawlerAggregator {
  private readonly byId = new Map<string, CrawlerAgg>();
  private readonly totals: CrawlerSummary['totals'] = {
    requests: 0,
    crawler: 0,
    verified: 0,
    mismatch: 0,
    unverified: 0,
    browser: 0,
    tool: 0,
    scanner: 0,
    monitoring: 0,
    unknownBot: 0,
    empty: 0,
    other: 0,
  };
  private readonly unknownBots = new TopCounter<null>(500, () => null);
  private readonly tools = new TopCounter<null>(200, () => null);
  private readonly special: CrawlerSummary['special'] = {
    robots: { count: 0, statuses: {}, crawlerRequests: 0 },
    sitemaps: { count: 0, statuses: {}, crawlerRequests: 0 },
    feeds: { count: 0, statuses: {}, crawlerRequests: 0 },
    llms: { count: 0, statuses: {}, crawlerRequests: 0 },
  };
  private privateClients = 0;

  constructor(
    private readonly crawlers: ReadonlyMap<string, CrawlerDefinition>,
    private readonly datasets: RangeDatasetInfo[],
    private readonly maxTimeBuckets: number,
  ) {}

  add(
    record: AccessRecord,
    cls: Classification,
    path: string,
    special: SpecialFile | undefined,
  ): void {
    this.totals.requests++;
    if (special) {
      bump(this.special[special], record.status);
      if (cls.type === 'crawler') this.special[special].crawlerRequests++;
    }
    switch (cls.type) {
      case 'crawler':
        break;
      case 'unknown-bot':
        this.totals.unknownBot++;
        this.unknownBots.add(cls.family);
        return;
      case 'tool':
      case 'scanner':
      case 'monitoring':
        this.totals[cls.type]++;
        this.tools.add(`${cls.type}:${cls.family}`);
        return;
      default:
        this.totals[cls.type]++;
        return;
    }
    this.totals.crawler++;
    this.totals[cls.identity]++;
    if (cls.reason === 'private-ip') this.privateClients++;
    const agg = this.row(cls.crawlerId);
    if (!agg) return;
    agg.requests++;
    agg.identity[cls.identity]++;
    if (cls.reason) agg.reasons[cls.reason] = (agg.reasons[cls.reason] ?? 0) + 1;
    const sc = statusClass(record.status);
    agg.statusClasses[sc]++;
    if (record.bytes) agg.bytes += record.bytes;
    agg.paths.add(path);
    if (sc === '4xx' || sc === '5xx') {
      const row = agg.failed.add(path);
      const key = String(record.status);
      row.statuses[key] = (row.statuses[key] ?? 0) + 1;
      row.automated++;
    }
    if (cls.identity === 'mismatch' && record.client) agg.mismatchClients.add(record.client);
    if (special) bump(agg.special[special], record.status);
    const ms = record.time?.ms;
    if (ms !== undefined) {
      if (agg.first === undefined || ms < agg.first) agg.first = ms;
      if (agg.last === undefined || ms > agg.last) agg.last = ms;
      const row = agg.timeline.row(ms);
      row[0]!++;
      if (sc === '4xx' || sc === '5xx') row[1]!++;
    }
  }

  private row(id: string): CrawlerAgg | undefined {
    let agg = this.byId.get(id);
    if (!agg) {
      const def = this.crawlers.get(id);
      if (!def) return undefined;
      agg = {
        def,
        requests: 0,
        identity: { verified: 0, mismatch: 0, unverified: 0 },
        reasons: {},
        statusClasses: { '1xx': 0, '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 },
        bytes: 0,
        paths: new TopCounter(300, () => null),
        failed: new TopCounter(150, () => ({ statuses: {}, automated: 0 })),
        timeline: new TimeSeries(['requests', 'errors'], Math.min(this.maxTimeBuckets, 400)),
        mismatchClients: new TopCounter(100, () => null),
        special: emptySpecial(),
      };
      this.byId.set(id, agg);
    }
    return agg;
  }

  summary(top: number): CrawlerSummary {
    const crawlers = [...this.byId.values()]
      .sort((a, b) => b.requests - a.requests)
      .map((agg): CrawlerRow => ({
        id: agg.def.id,
        name: agg.def.name,
        operator: agg.def.operator,
        category: agg.def.category,
        ...(agg.def.docs ? { docs: agg.def.docs } : {}),
        requests: agg.requests,
        verified: agg.identity.verified,
        mismatch: agg.identity.mismatch,
        unverified: agg.identity.unverified,
        reasons: { ...agg.reasons },
        statusClasses: { ...agg.statusClasses },
        bytes: agg.bytes,
        ...(agg.first !== undefined ? { firstSeen: agg.first, lastSeen: agg.last } : {}),
        paths: agg.paths.entries(top).map(({ key, count }) => ({ key, count })),
        failedPaths: agg.failed.entries(top).map(({ key, count, value }) => ({
          key,
          count,
          statuses: { ...value.statuses },
          automated: value.automated,
        })),
        timeline: agg.timeline.toJSON(),
        mismatchClients: agg.mismatchClients.entries(20).map(({ key, count }) => ({ key, count })),
        special: structuredClone(agg.special),
      }));
    return {
      registryVersion: REGISTRY_VERSION,
      datasets: this.datasets,
      totals: { ...this.totals },
      crawlers,
      unknownBots: this.unknownBots.entries(top).map(({ key, count }) => ({ key, count })),
      tools: this.tools.entries(top).map(({ key, count }) => ({ key, count })),
      special: structuredClone(this.special),
      privateClientRequests: this.privateClients,
    };
  }
}
