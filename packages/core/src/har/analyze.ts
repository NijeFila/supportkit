import { normalizeTarget } from '../access/normalize.js';
import { InputError } from '../errors.js';
import { sortFindings, type Finding } from '../findings.js';
import { readText } from '../io/read-text.js';
import type { LineReaderOptions } from '../io/line-reader.js';
import type { ByteSource } from '../io/source.js';
import { resolveLimits } from '../limits.js';
import { harFindings } from './findings.js';

/**
 * HAR (HTTP Archive) analysis. Only the structure the analysis needs is kept: request and response
 * bodies are dropped right after parsing and never reach the result. Nothing in a HAR is fetched,
 * replayed or rendered.
 */

export type TimingPhase = 'blocked' | 'dns' | 'connect' | 'ssl' | 'send' | 'wait' | 'receive';
export const TIMING_PHASES: TimingPhase[] = [
  'blocked',
  'dns',
  'connect',
  'ssl',
  'send',
  'wait',
  'receive',
];

export interface HarHeader {
  name: string;
  value: string;
}

export interface HarRequestRow {
  index: number;
  pageref?: string;
  /** Milliseconds from the earliest request in the file. */
  startMs: number;
  startedDateTime: string;
  totalMs: number;
  method: string;
  /** The URL as recorded. May contain tokens in its query: sanitize before sharing. */
  url: string;
  /** Origin and path with query values removed, for grouping. */
  urlKey: string;
  scheme: string;
  host: string;
  status: number;
  statusText?: string;
  httpVersion?: string;
  resourceType: string;
  /** Whether the type came from the browser (`har`) or was inferred from the MIME type. */
  typeSource: 'har' | 'mime';
  mimeType?: string;
  /** Phases the browser reported; `undefined` means not applicable or not recorded. */
  timings: Partial<Record<TimingPhase, number>>;
  timingComplete: boolean;
  transferSize?: number;
  contentSize?: number;
  contentEncoding?: string;
  fromCache?: string;
  cache: {
    cacheControl?: string;
    expires?: boolean;
    etag?: boolean;
    lastModified?: boolean;
    age?: number;
    cdnStatus?: string;
  };
  redirectURL?: string;
  error?: string;
  crossOrigin: boolean;
  /** Values of CORS-relevant headers, so evidence can be shown without exposing other headers. */
  cors: { origin?: string; allowOrigin?: string; allowCredentials?: string };
  serverIp?: string;
  priority?: string;
  initiator?: string;
}

export interface HarPage {
  id: string;
  title?: string;
  startedDateTime?: string;
  onContentLoad?: number;
  onLoad?: number;
}

export interface RedirectChain {
  indexes: number[];
  urls: string[];
  statuses: number[];
  totalMs: number;
}

export type HarAnalysisOptions = Pick<
  LineReaderOptions,
  'signal' | 'onProgress' | 'totalBytes' | 'limits'
>;

export interface HarAnalysis {
  kind: 'har';
  input: {
    version?: string;
    creator?: string;
    browser?: string;
    entries: number;
    pages: number;
    bytes: number;
  };
  coverage: {
    entries: number;
    entriesKept: number;
    invalidEntries: number;
    /** Entries without any usable timing phase. */
    timingsMissing: number;
    /** Entries with some phases but not send, wait and receive. */
    timingsPartial: number;
    sizesMissing: number;
    resourceTypesInferred: number;
  };
  pageOrigin?: string;
  pages: HarPage[];
  entries: HarRequestRow[];
  summary: {
    requests: number;
    failed: number;
    transferBytes: number;
    contentBytes: number;
    /** From the first request start to the last request end. */
    durationMs: number;
    byType: { key: string; count: number; transferBytes: number }[];
    byHost: { key: string; count: number; transferBytes: number }[];
    byStatusClass: Record<string, number>;
    byProtocol: { key: string; count: number }[];
    /** Mean of each phase over entries that recorded it. */
    phaseMeans: Partial<Record<TimingPhase, number>>;
  };
  redirectChains: RedirectChain[];
  duplicates: { key: string; count: number; indexes: number[] }[];
  findings: Finding[];
}

type Json = Record<string, unknown>;

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

export function headerValue(headers: unknown, name: string): string | undefined {
  if (!Array.isArray(headers)) return undefined;
  const lower = name.toLowerCase();
  for (const h of headers) {
    if (h && typeof h === 'object' && String((h as Json).name).toLowerCase() === lower)
      return String((h as Json).value ?? '');
  }
  return undefined;
}

function inferType(mime: string | undefined, url: string): string {
  const m = (mime ?? '').toLowerCase();
  if (m.includes('html')) return 'document';
  if (m.includes('css')) return 'stylesheet';
  if (m.includes('javascript') || m.includes('ecmascript')) return 'script';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('font/') || m.includes('woff') || /\.(woff2?|ttf|otf)(\?|$)/i.test(url))
    return 'font';
  if (m.startsWith('video/') || m.startsWith('audio/')) return 'media';
  if (m.includes('json') || m.includes('xml')) return 'data';
  return 'other';
}

function parseUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

function originOf(url: string): string | undefined {
  const parsed = parseUrl(url);
  return parsed && parsed.origin !== 'null' ? parsed.origin : undefined;
}

/**
 * Releases request and response bodies once the document is parsed. A JSON.parse reviver is
 * several times slower and builds the whole document first anyway.
 */
function dropBodies(entries: unknown[]): void {
  for (const raw of entries) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Json;
    delete e._webSocketMessages;
    const request = e.request as Json | undefined;
    if (request && typeof request === 'object') delete request.postData;
    const content = (e.response as Json | undefined)?.content as Json | undefined;
    if (content && typeof content === 'object') delete content.text;
  }
}

function toRow(
  raw: Json,
  index: number,
  t0: number,
  pageOrigin: string | undefined,
): HarRequestRow | undefined {
  const request = raw.request as Json | undefined;
  const response = raw.response as Json | undefined;
  const url = str(request?.url);
  const started = str(raw.startedDateTime);
  const startMs = started ? Date.parse(started) : Number.NaN;
  if (!request || !response || !url || !Number.isFinite(startMs)) return undefined;
  const parsed = parseUrl(url);
  const content = (response.content ?? {}) as Json;
  const rawTimings = (raw.timings ?? {}) as Json;
  const timings: Partial<Record<TimingPhase, number>> = {};
  for (const phase of TIMING_PHASES) {
    const v = num(rawTimings[phase]);
    if (v !== undefined && v >= 0) timings[phase] = Math.round(v * 1000) / 1000;
  }
  const mimeType = str(content.mimeType)?.split(';')[0]?.trim() || undefined;
  const declaredType = str(raw._resourceType);
  const headers = response.headers;
  const reqHeaders = request.headers;
  const bodySize = num(response.bodySize);
  const headersSize = num(response.headersSize);
  const transfer =
    num(raw._transferSize) ??
    (bodySize !== undefined && bodySize >= 0
      ? bodySize + (headersSize && headersSize > 0 ? headersSize : 0)
      : undefined);
  const contentSize = num(content.size);
  const redirect = str(response.redirectURL) || headerValue(headers, 'location');
  const error = str(response._error) ?? str(raw._error);
  const origin = parsed?.origin;
  const age = Number(headerValue(headers, 'age'));
  const cdnStatus =
    headerValue(headers, 'cf-cache-status') ??
    headerValue(headers, 'x-cache') ??
    headerValue(headers, 'x-cache-status');
  const row: HarRequestRow = {
    index,
    ...(str(raw.pageref) ? { pageref: str(raw.pageref)! } : {}),
    startMs: startMs - t0,
    startedDateTime: started!,
    totalMs: Math.max(0, num(raw.time) ?? 0),
    method: str(request.method)?.toUpperCase() ?? 'GET',
    url,
    urlKey: parsed
      ? `${parsed.origin}${normalizeTarget(parsed.pathname + parsed.search)}`
      : normalizeTarget(url),
    scheme: parsed?.protocol.replace(':', '') ?? '',
    host: parsed?.host ?? '',
    status: num(response.status) ?? 0,
    ...(str(response.statusText) ? { statusText: str(response.statusText)! } : {}),
    ...(str(response.httpVersion) || str(request.httpVersion)
      ? { httpVersion: (str(response.httpVersion) || str(request.httpVersion))! }
      : {}),
    resourceType: declaredType ?? inferType(mimeType, url),
    typeSource: declaredType ? 'har' : 'mime',
    ...(mimeType ? { mimeType } : {}),
    timings,
    timingComplete:
      timings.send !== undefined && timings.wait !== undefined && timings.receive !== undefined,
    ...(transfer !== undefined && transfer >= 0 ? { transferSize: transfer } : {}),
    ...(contentSize !== undefined && contentSize >= 0 ? { contentSize } : {}),
    ...(headerValue(headers, 'content-encoding')
      ? { contentEncoding: headerValue(headers, 'content-encoding')!.toLowerCase() }
      : {}),
    ...(str(raw._fromCache) ? { fromCache: str(raw._fromCache)! } : {}),
    cache: {
      ...(headerValue(headers, 'cache-control')
        ? { cacheControl: headerValue(headers, 'cache-control')! }
        : {}),
      ...(headerValue(headers, 'expires') ? { expires: true } : {}),
      ...(headerValue(headers, 'etag') ? { etag: true } : {}),
      ...(headerValue(headers, 'last-modified') ? { lastModified: true } : {}),
      ...(Number.isFinite(age) && headerValue(headers, 'age') !== undefined ? { age } : {}),
      ...(cdnStatus ? { cdnStatus } : {}),
    },
    ...(redirect ? { redirectURL: redirect } : {}),
    ...(error ? { error } : {}),
    crossOrigin: Boolean(pageOrigin && origin && origin !== pageOrigin),
    cors: {
      ...(headerValue(reqHeaders, 'origin') ? { origin: headerValue(reqHeaders, 'origin')! } : {}),
      ...(headerValue(headers, 'access-control-allow-origin')
        ? { allowOrigin: headerValue(headers, 'access-control-allow-origin')! }
        : {}),
      ...(headerValue(headers, 'access-control-allow-credentials')
        ? { allowCredentials: headerValue(headers, 'access-control-allow-credentials')! }
        : {}),
    },
    ...(str(raw.serverIPAddress)
      ? { serverIp: str(raw.serverIPAddress)!.replace(/^\[|\]$/g, '') }
      : {}),
    ...(str(raw._priority) ? { priority: str(raw._priority)! } : {}),
    ...(str((raw._initiator as Json | undefined)?.type)
      ? { initiator: str((raw._initiator as Json).type)! }
      : {}),
  };
  return row;
}

function resolveRedirect(target: string, base: string): string | undefined {
  try {
    return new URL(target, base).href;
  } catch {
    return undefined;
  }
}

/** The first request in `list` (sorted by start) that `after` could have led to. */
function nextRequest(
  list: HarRequestRow[] | undefined,
  after: HarRequestRow,
  consumed: Set<number>,
): HarRequestRow | undefined {
  if (!list) return undefined;
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid]!.startMs < after.startMs) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < list.length; i++) {
    const r = list[i]!;
    if (r.index > after.index && !consumed.has(r.index)) return r;
  }
  return undefined;
}

function redirectChains(rows: HarRequestRow[]): RedirectChain[] {
  const byUrl = new Map<string, HarRequestRow[]>();
  for (const row of rows) {
    const list = byUrl.get(row.url);
    if (list) list.push(row);
    else byUrl.set(row.url, [row]);
  }
  const chains: RedirectChain[] = [];
  const consumed = new Set<number>();
  for (const row of rows) {
    if (consumed.has(row.index) || row.status < 300 || row.status >= 400 || !row.redirectURL)
      continue;
    const chain = [row];
    let current = row;
    while (current.status >= 300 && current.status < 400 && current.redirectURL) {
      const target = resolveRedirect(current.redirectURL, current.url);
      const next =
        target === undefined ? undefined : nextRequest(byUrl.get(target), current, consumed);
      if (!next || chain.length > 20) break;
      chain.push(next);
      current = next;
    }
    if (chain.length < 2) continue;
    chain.forEach((r) => consumed.add(r.index));
    const last = chain.at(-1)!;
    chains.push({
      indexes: chain.map((r) => r.index),
      urls: chain.map((r) => r.url),
      statuses: chain.map((r) => r.status),
      totalMs: Math.round(last.startMs + last.totalMs - chain[0]!.startMs),
    });
  }
  return chains;
}

function duplicates(rows: HarRequestRow[]): HarAnalysis['duplicates'] {
  const byKey = new Map<string, number[]>();
  for (const row of rows) {
    // Cached and revalidated responses cost little; only real repeat downloads count.
    if (row.fromCache || row.status === 304 || row.method === 'OPTIONS' || row.status === 0)
      continue;
    const key = `${row.method} ${row.url.replace(/#.*$/, '')}`;
    const list = byKey.get(key) ?? [];
    list.push(row.index);
    byKey.set(key, list);
  }
  return [...byKey]
    .filter(([, indexes]) => indexes.length > 1)
    .sort((a, b) => b[1].length - a[1].length)
    .map(([key, indexes]) => ({ key, count: indexes.length, indexes }));
}

function rank<T extends { key: string; count: number }>(map: Map<string, T>): T[] {
  return [...map.values()].sort((a, b) => b.count - a.count);
}

export async function analyzeHar(
  source: ByteSource | object,
  options: HarAnalysisOptions = {},
): Promise<HarAnalysis> {
  const limits = resolveLimits(options.limits);
  let parsed: unknown;
  let bytes = 0;
  if (isHarObject(source)) {
    parsed = source;
  } else {
    const text = await readText(source as ByteSource, limits.maxHarBytes, options);
    bytes = text.length;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new InputError(
        'invalid-har',
        `The file is not valid JSON: ${(error as Error).message}`,
      );
    }
  }
  const log = (parsed as Json | null)?.log as Json | undefined;
  if (!log || !Array.isArray(log.entries)) {
    throw new InputError(
      'invalid-har',
      'The file is JSON but not a HAR: it has no log.entries list.',
    );
  }
  const rawEntries = log.entries as Json[];
  if (parsed !== source) dropBodies(rawEntries);
  const rawPages = Array.isArray(log.pages) ? (log.pages as Json[]) : [];
  // A loop, not Math.min(...starts): spreading 100,000+ values overflows the call stack.
  let t0 = Number.POSITIVE_INFINITY;
  for (const e of rawEntries) {
    const start = Date.parse(str(e?.startedDateTime) ?? '');
    if (start < t0) t0 = start;
  }
  if (t0 === Number.POSITIVE_INFINITY) t0 = 0;

  const pages: HarPage[] = rawPages.map((p) => {
    const timings = (p.pageTimings ?? {}) as Json;
    const onContentLoad = num(timings.onContentLoad);
    const onLoad = num(timings.onLoad);
    return {
      id: str(p.id) ?? '',
      ...(str(p.title) ? { title: str(p.title)! } : {}),
      ...(str(p.startedDateTime) ? { startedDateTime: str(p.startedDateTime)! } : {}),
      ...(onContentLoad !== undefined && onContentLoad >= 0 ? { onContentLoad } : {}),
      ...(onLoad !== undefined && onLoad >= 0 ? { onLoad } : {}),
    };
  });

  // The page origin decides what counts as cross-origin: the first successful document wins,
  // then a page title that is a URL (Chrome stores the URL there).
  const firstDocument = rawEntries.find((e) => {
    const r = e?.response as Json | undefined;
    const status = num(r?.status) ?? 0;
    const type =
      str(e?._resourceType) ?? inferType(str((r?.content as Json | undefined)?.mimeType), '');
    return type === 'document' && status >= 200 && status < 300;
  });
  const pageOrigin =
    originOf(str((firstDocument?.request as Json | undefined)?.url) ?? '') ??
    originOf(pages[0]?.title ?? '') ??
    undefined;

  const rows: HarRequestRow[] = [];
  let invalid = 0;
  rawEntries.forEach((raw, index) => {
    const row = raw && typeof raw === 'object' ? toRow(raw, index, t0, pageOrigin) : undefined;
    if (!row) invalid++;
    else rows.push(row);
  });
  rows.sort((a, b) => a.startMs - b.startMs || a.index - b.index);
  const kept = rows.slice(0, limits.maxHarEntries);

  const byType = new Map<string, { key: string; count: number; transferBytes: number }>();
  const byHost = new Map<string, { key: string; count: number; transferBytes: number }>();
  const byProtocol = new Map<string, { key: string; count: number }>();
  const byStatusClass: Record<string, number> = {};
  const phaseSums: Partial<Record<TimingPhase, { sum: number; n: number }>> = {};
  let transferBytes = 0;
  let contentBytes = 0;
  let failed = 0;
  let end = 0;
  for (const row of rows) {
    const type = byType.get(row.resourceType) ?? {
      key: row.resourceType,
      count: 0,
      transferBytes: 0,
    };
    type.count++;
    type.transferBytes += row.transferSize ?? 0;
    byType.set(row.resourceType, type);
    const host = byHost.get(row.host) ?? { key: row.host, count: 0, transferBytes: 0 };
    host.count++;
    host.transferBytes += row.transferSize ?? 0;
    byHost.set(row.host, host);
    const protocol = (row.httpVersion ?? 'unknown').toLowerCase();
    byProtocol.set(protocol, { key: protocol, count: (byProtocol.get(protocol)?.count ?? 0) + 1 });
    const cls = row.status === 0 ? '0' : `${Math.floor(row.status / 100)}xx`;
    byStatusClass[cls] = (byStatusClass[cls] ?? 0) + 1;
    if (row.status === 0 || row.status >= 400 || row.error) failed++;
    transferBytes += row.transferSize ?? 0;
    contentBytes += row.contentSize ?? 0;
    end = Math.max(end, row.startMs + row.totalMs);
    for (const phase of TIMING_PHASES) {
      const v = row.timings[phase];
      if (v === undefined) continue;
      const acc = (phaseSums[phase] ??= { sum: 0, n: 0 });
      acc.sum += v;
      acc.n++;
    }
  }
  const phaseMeans: Partial<Record<TimingPhase, number>> = {};
  for (const phase of TIMING_PHASES) {
    const acc = phaseSums[phase];
    if (acc?.n) phaseMeans[phase] = Math.round((acc.sum / acc.n) * 10) / 10;
  }

  const creator = log.creator as Json | undefined;
  const browser = log.browser as Json | undefined;
  const chains = redirectChains(rows);
  const dupes = duplicates(rows);
  const analysis: HarAnalysis = {
    kind: 'har',
    input: {
      ...(str(log.version) ? { version: str(log.version)! } : {}),
      ...(creator
        ? { creator: [str(creator.name), str(creator.version)].filter(Boolean).join(' ') }
        : {}),
      ...(browser
        ? { browser: [str(browser.name), str(browser.version)].filter(Boolean).join(' ') }
        : {}),
      entries: rawEntries.length,
      pages: pages.length,
      bytes,
    },
    coverage: {
      entries: rawEntries.length,
      entriesKept: kept.length,
      invalidEntries: invalid,
      timingsMissing: rows.filter((r) => Object.keys(r.timings).length === 0).length,
      timingsPartial: rows.filter((r) => Object.keys(r.timings).length > 0 && !r.timingComplete)
        .length,
      sizesMissing: rows.filter((r) => r.transferSize === undefined && r.contentSize === undefined)
        .length,
      resourceTypesInferred: rows.filter((r) => r.typeSource === 'mime').length,
    },
    ...(pageOrigin ? { pageOrigin } : {}),
    pages,
    entries: kept,
    summary: {
      requests: rows.length,
      failed,
      transferBytes,
      contentBytes,
      durationMs: Math.round(end),
      byType: rank(byType),
      byHost: rank(byHost),
      byStatusClass,
      byProtocol: rank(byProtocol),
      phaseMeans,
    },
    redirectChains: chains,
    duplicates: dupes,
    findings: [],
  };
  analysis.findings = sortFindings(harFindings(rows, analysis));
  return analysis;
}

/**
 * True when a document starts the way HAR files do: a "log" object whose first key is one the
 * HAR format defines. Files are often saved as .json. Docker's json-file logs also start with
 * "log", but with a string value; Elastic Common Schema logs nest "level" and "logger" in it.
 */
export function looksLikeHar(head: string): boolean {
  return /^\uFEFF?\s*\{\s*"log"\s*:\s*\{\s*"(?:version|creator|browser|pages|entries|comment)"/.test(
    head,
  );
}

function isHarObject(value: unknown): value is { log: unknown } {
  return (
    typeof value === 'object' && value !== null && !(value instanceof Uint8Array) && 'log' in value
  );
}
