import { isPrivateIp, parseIp } from './ip.js';
import type { RangeIndex } from './ranges.js';
import { CRAWLERS, type CrawlerCategory, type CrawlerDefinition } from './registry.js';

/**
 * - `verified`: the address is in one of the operator's published ranges.
 * - `mismatch`: the operator publishes ranges and the address is not in them.
 * - `unverified`: the User-Agent claim could not be checked offline (see `reason`).
 */
export type CrawlerIdentity = 'verified' | 'mismatch' | 'unverified';
export type UnverifiedReason = 'no-dataset' | 'no-ip' | 'private-ip' | 'ranges-not-loaded';

export type ClientType =
  'crawler' | 'browser' | 'tool' | 'scanner' | 'monitoring' | 'unknown-bot' | 'empty' | 'other';

export type Classification =
  | {
      type: 'crawler';
      crawlerId: string;
      category: CrawlerCategory;
      identity: CrawlerIdentity;
      reason?: UnverifiedReason;
    }
  | { type: 'browser'; family: string; mobile: boolean }
  | { type: 'tool' | 'scanner' | 'monitoring' | 'unknown-bot'; family: string }
  | { type: 'empty' }
  | { type: 'other' };

type BaseClass =
  Exclude<Classification, { type: 'crawler' }> | { type: 'crawler'; crawler: CrawlerDefinition };

/** Declared-only clients that are not crawlers in the registry. Order: first match wins. */
const PATTERNS: [
  Exclude<ClientType, 'crawler' | 'browser' | 'empty' | 'other' | 'unknown-bot'>,
  RegExp,
][] = [
  [
    'scanner',
    /\b(zgrab|masscan|nmap|nikto|sqlmap|wpscan|nuclei|acunetix|nessus|openvas|l9explore|l9tcpid|censysinspect|expanse|internetmeasurement|netcraftsurvey|dirbuster|gobuster|ffuf|wfuzz)\b/i,
  ],
  [
    'monitoring',
    /\b(pingdom|statuscake|site24x7|betteruptime|better ?stack|uptime-kuma|datadog|newrelicpinger|zabbix|check_http|blackbox[-_]exporter|checkly|freshping|hetrixtools|updown\.io|nodeping|monitis|uptrends)\b/i,
  ],
  [
    'tool',
    /\b(curl|wget|python-requests|python-urllib|python-httpx|aiohttp|httpx|go-http-client|java|apache-httpclient|okhttp|axios|node-fetch|undici|got|guzzlehttp|libwww-perl|postmanruntime|insomnia|httpie|faraday|ruby|dart|reqwest|deno|bun|headlesschrome|puppeteer|playwright|selenium|phantomjs|scrapy|colly|wordpress|php)\b/i,
  ],
];

const GENERIC_BOT =
  /[\w.-]*(?:bot|crawl|spider|scrape|slurp|fetcher|archiver|indexer|preview|checker)[\w.-]*/i;

function browserFamily(ua: string): string | undefined {
  if (!ua.startsWith('Mozilla/5.0')) return undefined;
  if (/\bEdg(?:e|A|iOS)?\//.test(ua)) return 'Edge';
  if (/\b(?:OPR|Opera)\//.test(ua)) return 'Opera';
  if (/\bSamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/\b(?:Firefox|FxiOS)\//.test(ua)) return 'Firefox';
  if (/\b(?:Chrome|CriOS|Chromium)\//.test(ua)) return 'Chrome';
  if (/\bVersion\/[\d.]+.*Safari\//.test(ua)) return 'Safari';
  return undefined;
}

export interface ClassifierOptions {
  /** Offline verification data. Without it every crawler stays `unverified`. */
  ranges?: RangeIndex;
  crawlers?: readonly CrawlerDefinition[];
  /** User-Agent strings remembered between calls. */
  cacheSize?: number;
}

/**
 * Classifies requests by User-Agent and, for registered crawlers, checks the client address
 * against the operator's published ranges. Nothing here touches the network.
 */
export class ClientClassifier {
  private readonly tokens: { token: string; crawler: CrawlerDefinition }[];
  private readonly agentCache = new Map<string, BaseClass>();
  private readonly identityCache = new Map<
    string,
    { identity: CrawlerIdentity; reason?: UnverifiedReason }
  >();
  private readonly cacheSize: number;
  readonly crawlers: ReadonlyMap<string, CrawlerDefinition>;

  constructor(private readonly options: ClassifierOptions = {}) {
    const crawlers = options.crawlers ?? CRAWLERS;
    this.crawlers = new Map(crawlers.map((c) => [c.id, c]));
    this.tokens = crawlers
      .flatMap((crawler) =>
        crawler.tokens.map((token) => ({ token: token.toLowerCase(), crawler })),
      )
      .sort((a, b) => b.token.length - a.token.length);
    this.cacheSize = options.cacheSize ?? 20_000;
  }

  get cachedAgents(): number {
    return this.agentCache.size;
  }

  classify(userAgent: string | undefined, client: string | undefined): Classification {
    const base = this.base(userAgent);
    if (base.type !== 'crawler') return base;
    const { crawler } = base;
    const check = this.identity(crawler, client);
    return {
      type: 'crawler',
      crawlerId: crawler.id,
      category: crawler.category,
      identity: check.identity,
      ...(check.reason ? { reason: check.reason } : {}),
    };
  }

  private base(userAgent: string | undefined): BaseClass {
    const ua = userAgent?.trim() ?? '';
    if (!ua || ua === '-') return { type: 'empty' };
    let cached = this.agentCache.get(ua);
    if (!cached) {
      cached = this.compute(ua);
      // Clearing is crude but keeps memory flat; real logs have far fewer agents than requests.
      if (this.agentCache.size >= this.cacheSize) this.agentCache.clear();
      this.agentCache.set(ua, cached);
    }
    return cached;
  }

  private compute(ua: string): BaseClass {
    const lower = ua.toLowerCase();
    for (const { token, crawler } of this.tokens) {
      if (lower.includes(token)) return { type: 'crawler', crawler };
    }
    for (const [type, pattern] of PATTERNS) {
      const m = pattern.exec(ua);
      if (
        m &&
        !(
          type === 'tool' &&
          browserFamily(ua) &&
          !/headless|selenium|puppeteer|playwright/i.test(ua)
        )
      ) {
        return {
          type,
          family: m[1]!.toLowerCase() === 'headlesschrome' ? 'HeadlessChrome' : m[1]!,
        };
      }
    }
    const bot = GENERIC_BOT.exec(ua);
    if (bot) return { type: 'unknown-bot', family: bot[0].replace(/[/;].*$/, '') };
    const family = browserFamily(ua);
    if (family)
      return { type: 'browser', family, mobile: /Mobi|Android|iPhone|iPad|iPod/.test(ua) };
    return { type: 'other' };
  }

  private identity(
    crawler: CrawlerDefinition,
    client: string | undefined,
  ): { identity: CrawlerIdentity; reason?: UnverifiedReason } {
    const datasets = crawler.datasets ?? [];
    if (!datasets.length) return { identity: 'unverified', reason: 'no-dataset' };
    const ranges = this.options.ranges;
    if (!ranges || !datasets.some((d) => ranges.has(d)))
      return { identity: 'unverified', reason: 'ranges-not-loaded' };
    if (!client) return { identity: 'unverified', reason: 'no-ip' };
    const key = `${crawler.id}|${client}`;
    let result = this.identityCache.get(key);
    if (!result) {
      const ip = parseIp(client);
      if (!ip) result = { identity: 'unverified', reason: 'no-ip' };
      else if (isPrivateIp(ip)) result = { identity: 'unverified', reason: 'private-ip' };
      else
        result = {
          identity: datasets.some((d) => ranges.contains(d, ip)) ? 'verified' : 'mismatch',
        };
      if (this.identityCache.size >= this.cacheSize) this.identityCache.clear();
      this.identityCache.set(key, result);
    }
    return result;
  }
}
