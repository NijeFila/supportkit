import type { Evidence, Finding } from '../findings.js';
import type { HarAnalysis, HarRequestRow } from './analyze.js';

/** Thresholds of the HAR rules; docs/findings.md explains each. */
export const HAR_THRESHOLDS = {
  slowWaitMs: 600,
  /** Lighthouse's text-compression audit uses the same 1.4 KiB floor. */
  compressibleMinBytes: 1400,
  largeAssetBytes: 500 * 1024,
  queueingMs: 300,
  queueingMinRequests: 5,
  http1MinRequests: 20,
};

const T = HAR_THRESHOLDS;
const TEXT_TYPES =
  /^(text\/|application\/(javascript|ecmascript|json|xml|ld\+json|manifest\+json|x-javascript)|image\/svg\+xml)/i;

function request(row: HarRequestRow, detail?: Record<string, number | string>): Evidence {
  return {
    kind: 'request',
    method: row.method,
    url: row.url,
    status: row.status,
    ...(detail ? { detail } : {}),
  };
}

function dominantPhase(row: HarRequestRow): string | undefined {
  let best: string | undefined;
  let max = 0;
  for (const [phase, value] of Object.entries(row.timings)) {
    if (value !== undefined && value > max) {
      max = value;
      best = phase;
    }
  }
  return best;
}

export function harFindings(rows: HarRequestRow[], analysis: HarAnalysis): Finding[] {
  const findings: Finding[] = [];
  const add = (
    id: string,
    severity: Finding['severity'],
    params: Finding['params'],
    evidence: Evidence[],
    references?: string[],
  ) => {
    if (evidence.length || Object.keys(params).length)
      findings.push({ id, severity, params, evidence, ...(references ? { references } : {}) });
  };

  const isBlocked = (r: HarRequestRow) => r.error === 'net::ERR_BLOCKED_BY_CLIENT';
  const blocked = rows.filter(isBlocked);
  const failed = rows.filter(
    (r) => !isBlocked(r) && (r.status === 0 || r.status >= 400 || r.error),
  );
  if (failed.length) {
    const serverErrors = failed.filter((r) => r.status >= 500).length;
    add(
      'har.failed-requests',
      serverErrors ? 'critical' : 'warning',
      {
        count: failed.length,
        serverErrors,
        clientErrors: failed.filter((r) => r.status >= 400 && r.status < 500).length,
        noResponse: failed.filter((r) => r.status === 0).length,
      },
      failed
        .slice(0, 10)
        .map((r) => request(r, { ...(r.error ? { error: r.error } : {}), type: r.resourceType })),
    );
  }
  if (blocked.length) {
    add(
      'har.blocked-by-client',
      'info',
      { count: blocked.length },
      blocked.slice(0, 5).map((r) => request(r)),
    );
  }

  const slow = rows
    .filter(
      (r) =>
        (r.timings.wait ?? 0) >= T.slowWaitMs &&
        ['document', 'xhr', 'fetch', 'data'].includes(r.resourceType),
    )
    .sort((a, b) => (b.timings.wait ?? 0) - (a.timings.wait ?? 0));
  if (slow.length) {
    add(
      'har.slow-server-response',
      slow.some((r) => r.resourceType === 'document') ? 'warning' : 'info',
      { count: slow.length, maxWait: Math.round(slow[0]!.timings.wait!) },
      slow
        .slice(0, 5)
        .map((r) =>
          request(r, { waitMs: Math.round(r.timings.wait!), totalMs: Math.round(r.totalMs) }),
        ),
    );
  }

  const slowSet = new Set(slow);
  const slowOther = rows
    .filter((r) => r.totalMs >= 1000 && !slowSet.has(r))
    .sort((a, b) => b.totalMs - a.totalMs);
  if (slowOther.length) {
    add(
      'har.slow-requests',
      'info',
      { count: slowOther.length },
      slowOther
        .slice(0, 5)
        .map((r) =>
          request(r, { totalMs: Math.round(r.totalMs), phase: dominantPhase(r) ?? 'unknown' }),
        ),
    );
  }

  for (const chain of analysis.redirectChains) {
    const hops = chain.indexes.length - 1;
    add(
      'har.redirect-chain',
      hops >= 2 ? 'warning' : 'info',
      { hops, totalMs: chain.totalMs },
      chain.urls.map((url, i) => ({ kind: 'request', url, status: chain.statuses[i]! })),
    );
  }

  if (analysis.duplicates.length) {
    add(
      'har.duplicate-requests',
      'info',
      {
        urls: analysis.duplicates.length,
        requests: analysis.duplicates.reduce((s, d) => s + d.count, 0),
      },
      analysis.duplicates.slice(0, 5).map((d) => {
        const [method, ...url] = d.key.split(' ');
        return { kind: 'request', method: method!, url: url.join(' '), detail: { count: d.count } };
      }),
    );
  }

  const uncompressed = rows.filter(
    (r) =>
      r.status >= 200 &&
      r.status < 300 &&
      !r.fromCache &&
      !r.contentEncoding &&
      TEXT_TYPES.test(r.mimeType ?? '') &&
      (r.contentSize ?? 0) >= T.compressibleMinBytes &&
      // A transfer much smaller than the content means it was compressed even without the header.
      (r.transferSize === undefined || r.transferSize >= (r.contentSize ?? 0) * 0.9),
  );
  if (uncompressed.length) {
    add(
      'har.uncompressed-text',
      uncompressed.some((r) => (r.contentSize ?? 0) >= 100 * 1024) ? 'warning' : 'info',
      {
        count: uncompressed.length,
        bytes: uncompressed.reduce((s, r) => s + (r.contentSize ?? 0), 0),
      },
      uncompressed
        .slice(0, 5)
        .map((r) => request(r, { contentBytes: r.contentSize ?? 0, mime: r.mimeType ?? '' })),
      ['https://developer.chrome.com/docs/lighthouse/performance/uses-text-compression'],
    );
  }

  const noCache = rows.filter(
    (r) =>
      ['script', 'stylesheet', 'image', 'font'].includes(r.resourceType) &&
      r.status === 200 &&
      !r.fromCache &&
      !r.cache.cacheControl &&
      !r.cache.expires &&
      !r.cache.etag &&
      !r.cache.lastModified,
  );
  if (noCache.length) {
    add(
      'har.no-cache-validators',
      'info',
      { count: noCache.length },
      noCache.slice(0, 5).map((r) => request(r, { type: r.resourceType })),
    );
  }

  const large = rows.filter(
    (r) =>
      ['image', 'script', 'stylesheet', 'font', 'media'].includes(r.resourceType) &&
      Math.max(r.transferSize ?? 0, r.contentSize ?? 0) >= T.largeAssetBytes,
  );
  if (large.length) {
    add(
      'har.large-assets',
      'info',
      {
        count: large.length,
        bytes: large.reduce((s, r) => s + Math.max(r.transferSize ?? 0, r.contentSize ?? 0), 0),
      },
      large.slice(0, 5).map((r) =>
        request(r, {
          bytes: Math.max(r.transferSize ?? 0, r.contentSize ?? 0),
          type: r.resourceType,
        }),
      ),
    );
  }

  if (analysis.pageOrigin?.startsWith('https:')) {
    const mixed = rows.filter((r) => r.scheme === 'http' && r.resourceType !== 'document');
    if (mixed.length)
      add(
        'har.mixed-content',
        'warning',
        { count: mixed.length },
        mixed.slice(0, 5).map((r) => request(r, { type: r.resourceType })),
      );
  }

  // CORS: only with header evidence. A status-0 failure alone says nothing about CORS.
  const preflightFailed = rows.filter(
    (r) =>
      r.method === 'OPTIONS' &&
      (r.resourceType === 'preflight' || r.cors.origin) &&
      (r.status === 0 || r.status >= 300),
  );
  if (preflightFailed.length) {
    add(
      'har.cors-preflight-failed',
      'warning',
      { count: preflightFailed.length },
      preflightFailed
        .slice(0, 5)
        .map((r) => request(r, r.cors.origin ? { origin: r.cors.origin } : undefined)),
    );
  }
  const mismatch = rows.filter(
    (r) =>
      r.cors.origin &&
      r.cors.allowOrigin &&
      r.cors.allowOrigin !== '*' &&
      r.cors.allowOrigin !== r.cors.origin,
  );
  if (mismatch.length) {
    add(
      'har.cors-origin-mismatch',
      'warning',
      { count: mismatch.length },
      mismatch
        .slice(0, 5)
        .map((r) => request(r, { origin: r.cors.origin!, allowOrigin: r.cors.allowOrigin! })),
      ['https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS'],
    );
  }
  const wildcardCredentials = rows.filter(
    (r) => r.cors.allowOrigin === '*' && r.cors.allowCredentials?.toLowerCase() === 'true',
  );
  if (wildcardCredentials.length) {
    add(
      'har.cors-wildcard-credentials',
      'warning',
      { count: wildcardCredentials.length },
      wildcardCredentials.slice(0, 5).map((r) => request(r)),
    );
  }
  const missingHeader = rows.filter(
    (r) =>
      r.crossOrigin &&
      r.cors.origin &&
      !r.cors.allowOrigin &&
      r.method !== 'OPTIONS' &&
      r.status >= 200 &&
      r.status < 400 &&
      ['fetch', 'xhr', 'data'].includes(r.resourceType),
  );
  if (missingHeader.length) {
    add(
      'har.cors-header-missing',
      'info',
      { count: missingHeader.length },
      missingHeader.slice(0, 5).map((r) => request(r, { origin: r.cors.origin! })),
    );
  }

  const queued = rows.filter((r) => (r.timings.blocked ?? 0) >= T.queueingMs);
  if (queued.length >= T.queueingMinRequests) {
    add(
      'har.queueing',
      'info',
      { count: queued.length },
      queued
        .slice(0, 5)
        .map((r) =>
          request(r, { blockedMs: Math.round(r.timings.blocked!), protocol: r.httpVersion ?? '' }),
        ),
    );
  }

  const http1Hosts = new Map<string, number>();
  for (const r of rows) {
    if (/^http\/1/i.test(r.httpVersion ?? ''))
      http1Hosts.set(r.host, (http1Hosts.get(r.host) ?? 0) + 1);
  }
  const busy = [...http1Hosts].filter(([, n]) => n >= T.http1MinRequests);
  if (busy.length) {
    add(
      'har.http1-many-requests',
      'info',
      { hosts: busy.length },
      busy.map(([host, n]) => ({ kind: 'metric', name: host, value: n, unit: 'count' })),
    );
  }
  return findings;
}
