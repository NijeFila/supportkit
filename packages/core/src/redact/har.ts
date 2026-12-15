import { isSensitiveKey, type Redactor } from './redactor.js';

/**
 * Rebuilds a HAR from an allowlist of fields. Anything not listed (comments, websocket frames,
 * initiator stacks, custom `_` fields, bodies) is left out, so new browser fields cannot leak
 * data by default. The result is still a valid HAR 1.2 document.
 */

type Json = Record<string, unknown>;

export interface HarSanitizeOptions {
  /** Keep request and response bodies (after text redaction). Off by default. */
  keepBodies?: boolean;
}

interface SanitizedHeader {
  name: string;
  value: string;
}

export interface SanitizedHar {
  log: {
    version: string;
    creator: { name: string; version: string };
    browser?: { name: string; version: string };
    pages?: Json[];
    entries: {
      pageref?: string;
      startedDateTime: string;
      time: number;
      request: {
        method: string;
        url: string;
        httpVersion: string;
        headers: SanitizedHeader[];
        queryString: SanitizedHeader[];
        cookies: SanitizedHeader[];
        headersSize: number;
        bodySize: number;
        postData?: { mimeType: string; text: string };
      };
      response: {
        status: number;
        statusText: string;
        httpVersion: string;
        headers: SanitizedHeader[];
        cookies: SanitizedHeader[];
        content: Json;
        redirectURL: string;
        headersSize: number;
        bodySize: number;
      };
      cache: Json;
      timings: Json;
      serverIPAddress?: string;
      connection?: string;
      [custom: `_${string}`]: unknown;
    }[];
  };
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback = -1): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/** Browser extensions that describe the request without carrying user data. */
const SAFE_CUSTOM = [
  '_resourceType',
  '_priority',
  '_transferSize',
  '_fromCache',
  '_error',
  '_fetchedViaServiceWorker',
];

function headers(list: unknown, r: Redactor): SanitizedHeader[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((h): h is Json => Boolean(h) && typeof h === 'object')
    .map((h) => ({ name: str(h.name), value: r.header(str(h.name), str(h.value)) }));
}

function cookies(list: unknown, r: Redactor): SanitizedHeader[] {
  if (!Array.isArray(list)) return [];
  r.note('cookie', list.length);
  return list
    .filter((c): c is Json => Boolean(c) && typeof c === 'object')
    .map((c) => ({ name: str(c.name), value: '[redacted]' }));
}

function query(list: unknown, r: Redactor): SanitizedHeader[] {
  if (!Array.isArray(list)) return [];
  const allowed = new Set(r.options.queryAllowlist.map((k) => k.toLowerCase()));
  return list
    .filter((q): q is Json => Boolean(q) && typeof q === 'object')
    .map((q) => {
      const name = str(q.name);
      if (allowed.has(name.toLowerCase()) && !isSensitiveKey(name))
        return { name, value: str(q.value) };
      r.note('query');
      return { name, value: '[redacted]' };
    });
}

function timings(raw: unknown): Json {
  const t = (raw ?? {}) as Json;
  const out: Json = {};
  for (const key of ['blocked', 'dns', 'connect', 'ssl', 'send', 'wait', 'receive']) {
    if (typeof t[key] === 'number') out[key] = t[key];
  }
  return out;
}

export function sanitizeHar(
  input: unknown,
  r: Redactor,
  options: HarSanitizeOptions = {},
): SanitizedHar {
  const log = ((input as Json | null)?.log ?? {}) as Json;
  const creator = (log.creator ?? {}) as Json;
  const browser = log.browser as Json | undefined;
  const pages = Array.isArray(log.pages) ? (log.pages as Json[]) : undefined;
  const entries = Array.isArray(log.entries) ? (log.entries as Json[]) : [];
  return {
    log: {
      version: str(log.version, '1.2'),
      creator: { name: str(creator.name, 'unknown'), version: str(creator.version) },
      ...(browser ? { browser: { name: str(browser.name), version: str(browser.version) } } : {}),
      ...(pages
        ? {
            pages: pages.map((p) => ({
              id: str(p.id),
              startedDateTime: str(p.startedDateTime),
              title: r.url(str(p.title)),
              pageTimings: timingsOfPage(p.pageTimings),
            })),
          }
        : {}),
      entries: entries.map((e) => {
        const request = (e.request ?? {}) as Json;
        const response = (e.response ?? {}) as Json;
        const content = (response.content ?? {}) as Json;
        const postData = request.postData as Json | undefined;
        const custom: Json = {};
        for (const key of SAFE_CUSTOM)
          if (e[key] !== undefined && typeof e[key] !== 'object') custom[key] = e[key];
        if (response._error !== undefined) custom._error = str(response._error);
        const initiator = e._initiator as Json | undefined;
        if (initiator && typeof initiator.type === 'string')
          custom._initiator = { type: initiator.type };
        let body: { mimeType: string; text: string } | undefined;
        if (postData) {
          const text = str(postData.text);
          if (!options.keepBodies && text) r.note('body');
          body = { mimeType: str(postData.mimeType), text: options.keepBodies ? r.text(text) : '' };
        }
        const responseText = str(content.text);
        if (responseText && !options.keepBodies) r.note('body');
        const sanitizedContent: Json = {
          size: num(content.size, 0),
          mimeType: str(content.mimeType),
        };
        if (typeof content.compression === 'number')
          sanitizedContent.compression = content.compression;
        if (options.keepBodies && responseText)
          sanitizedContent.text = content.encoding === 'base64' ? '' : r.text(responseText);
        return {
          ...(typeof e.pageref === 'string' ? { pageref: e.pageref } : {}),
          startedDateTime: str(e.startedDateTime),
          time: num(e.time, 0),
          request: {
            method: str(request.method, 'GET'),
            url: r.url(str(request.url)),
            httpVersion: str(request.httpVersion),
            headers: headers(request.headers, r),
            queryString: query(request.queryString, r),
            cookies: cookies(request.cookies, r),
            headersSize: num(request.headersSize),
            bodySize: num(request.bodySize),
            ...(body ? { postData: body } : {}),
          },
          response: {
            status: num(response.status, 0),
            statusText: str(response.statusText),
            httpVersion: str(response.httpVersion),
            headers: headers(response.headers, r),
            cookies: cookies(response.cookies, r),
            content: sanitizedContent,
            redirectURL: str(response.redirectURL) ? r.url(str(response.redirectURL)) : '',
            headersSize: num(response.headersSize),
            bodySize: num(response.bodySize),
          },
          cache: {},
          timings: timings(e.timings),
          ...(typeof e.serverIPAddress === 'string' && e.serverIPAddress
            ? { serverIPAddress: r.ip(e.serverIPAddress.replace(/^\[|\]$/g, '')) }
            : {}),
          ...(typeof e.connection === 'string' ? { connection: e.connection } : {}),
          ...custom,
        };
      }),
    },
  };
}

function timingsOfPage(raw: unknown): Json {
  const t = (raw ?? {}) as Json;
  const out: Json = {};
  if (typeof t.onContentLoad === 'number') out.onContentLoad = t.onContentLoad;
  if (typeof t.onLoad === 'number') out.onLoad = t.onLoad;
  return out;
}
