import { describe, expect, it } from 'vitest';
import {
  analyzeAccessLog,
  compileAccessFilter,
  normalizeTarget,
  RangeIndex,
} from '../src/index.js';
import { DATASETS } from '../src/crawlers/data/datasets.js';

const ranges = RangeIndex.fromDatasets(DATASETS);
const googleIp = DATASETS.find((d) => d.id === 'google-common-crawlers')!
  .prefixes.find((p) => p.includes('.'))!
  .split('/')[0]!;
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

interface Line {
  ip?: string;
  minute?: number;
  method?: string;
  path?: string;
  status?: number;
  bytes?: number;
  ua?: string;
  ref?: string;
  rt?: number;
}

function line({
  ip = '198.51.100.7',
  minute = 0,
  method = 'GET',
  path = '/',
  status = 200,
  bytes = 1000,
  ua = CHROME,
  ref = '-',
  rt,
}: Line): string {
  const h = String(10 + Math.floor(minute / 60)).padStart(2, '0');
  const m = String(minute % 60).padStart(2, '0');
  const timing = rt === undefined ? '' : ` rt=${rt.toFixed(3)}`;
  return `${ip} - - [05/Mar/2024:${h}:${m}:00 +0000] "${method} ${path} HTTP/1.1" ${status} ${bytes} "${ref}" "${ua}"${timing}`;
}

describe('normalizeTarget', () => {
  it('keeps query keys but drops their values by default', () => {
    expect(normalizeTarget('/search?q=secret&page=2&q=again')).toBe('/search?page&q');
    expect(normalizeTarget('/search?q=secret', { query: 'drop' })).toBe('/search');
    expect(normalizeTarget('/search?q=x', { query: 'full' })).toBe('/search?q=x');
  });

  it('collapses identifiers that would explode cardinality or leak tokens', () => {
    expect(
      normalizeTarget('/reset/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'),
    ).toBe('/reset/:hex');
    expect(normalizeTarget('/order/550e8400-e29b-41d4-a716-446655440000/pay')).toBe(
      '/order/:uuid/pay',
    );
    expect(
      normalizeTarget('/verify/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlLXNpZ25hdHVyZQ'),
    ).toBe('/verify/:token');
    expect(normalizeTarget('/u/jane.doe@example.com')).toBe('/u/:email');
    expect(normalizeTarget('/product/12345')).toBe('/product/12345');
    expect(normalizeTarget('/product/12345', { groupIds: true })).toBe('/product/:id');
  });

  it('reduces absolute-form proxy targets to origin and path', () => {
    expect(normalizeTarget('http://user:pw@example.com/a?b=1')).toBe('http://example.com/a?b');
  });
});

describe('compileAccessFilter', () => {
  it('matches status classes, ranges and exact codes', () => {
    const f = compileAccessFilter({ status: ['5xx', '404', '300-302'] });
    expect([500, 404, 301, 200, 418].map((s) => f({ status: s }))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it('matches paths by prefix, glob or substring', () => {
    expect(compileAccessFilter({ path: '/api/' })({ target: '/api/v1/x' })).toBe(true);
    expect(compileAccessFilter({ path: '/api/*/orders' })({ target: '/api/v1/orders?x=1' })).toBe(
      true,
    );
    expect(compileAccessFilter({ path: 'checkout' })({ target: '/shop/checkout' })).toBe(true);
    expect(compileAccessFilter({ path: '/api/' })({ target: '/static/api/x' })).toBe(false);
  });
});

describe('analyzeAccessLog', () => {
  const lines: string[] = [];
  for (let minute = 0; minute < 120; minute++) {
    for (let i = 0; i < 20; i++)
      lines.push(
        line({ minute, path: `/p/${i % 5}`, rt: 0.05 + i * 0.001, ip: `198.51.100.${i}` }),
      );
    // An incident between 10:60 and 11:10: checkout fails.
    if (minute >= 60 && minute < 70)
      for (let i = 0; i < 15; i++)
        lines.push(line({ minute, path: '/checkout', status: 502, rt: 30 }));
  }
  lines.push(line({ ip: googleIp, path: '/robots.txt', ua: GOOGLEBOT, status: 503 }));
  lines.push(line({ ip: googleIp, path: '/sitemap.xml', ua: GOOGLEBOT }));
  lines.push(line({ ip: '203.0.113.66', path: '/', ua: GOOGLEBOT }));
  lines.push(
    line({ ip: '203.0.113.99', path: '/.env', ua: 'curl/8.4.0', status: 200, bytes: 512 }),
  );
  const text = lines.join('\n');

  it('summarizes requests, statuses, paths, durations and clients', async () => {
    const result = await analyzeAccessLog(text, { ranges });
    const s = result.summary;
    expect(s.requests).toBe(2400 + 150 + 4);
    expect(s.statusClasses['5xx']).toBe(151);
    expect(s.status['502']).toBe(150);
    expect(s.paths[0]).toMatchObject({ key: '/p/0', count: 480 });
    expect(s.errorPaths5xx[0]).toMatchObject({ key: '/checkout', count: 150 });
    expect(s.durations?.p95).toBeGreaterThan(20_000);
    expect(s.durations?.count).toBe(2550);
    expect(s.distinctClients).toEqual({ value: 23, exact: true });
    expect(s.bytes.total).toBe(2553 * 1000 + 512);
    expect(result.timeRange).toEqual({
      start: Date.UTC(2024, 2, 5, 10, 0),
      end: Date.UTC(2024, 2, 5, 11, 59),
    });
    expect(result.coverage.records).toBe(2554);
  });

  it('separates verified, mismatched and unverified crawler traffic', async () => {
    const { crawlers } = await analyzeAccessLog(text, { ranges });
    const googlebot = crawlers.crawlers.find((c) => c.id === 'googlebot')!;
    expect(googlebot).toMatchObject({ requests: 3, verified: 2, mismatch: 1, unverified: 0 });
    expect(googlebot.special.robots).toEqual({ count: 1, statuses: { 503: 1 } });
    expect(crawlers.special.sitemaps.count).toBe(1);
    expect(crawlers.totals.mismatch).toBe(1);
  });

  it('raises findings with evidence', async () => {
    const { findings } = await analyzeAccessLog(text, { ranges });
    const ids = findings.map((f) => f.id);
    expect(ids).toContain('access.server-errors');
    expect(ids).toContain('access.server-error-spike');
    expect(ids).toContain('access.gateway-errors');
    expect(ids).toContain('access.sensitive-file-exposed');
    expect(ids).toContain('access.robots-server-error');
    expect(ids).toContain('access.crawler-mismatch');
    const spike = findings.find((f) => f.id === 'access.server-error-spike')!;
    expect(spike.evidence[0]).toMatchObject({
      kind: 'time-range',
      from: Date.UTC(2024, 2, 5, 11, 0),
    });
    expect(findings[0]!.severity).toBe('critical');
  });

  it('applies filters to every aggregate and counts what they excluded', async () => {
    const result = await analyzeAccessLog(text, { ranges, filter: { path: '/checkout' } });
    expect(result.summary.requests).toBe(150);
    expect(result.filteredOut).toBe(2554 - 150);
    expect(result.crawlers.totals.requests).toBe(150);
  });

  it('compares two time windows in one pass', async () => {
    const result = await analyzeAccessLog(text, {
      ranges,
      windows: [
        { label: 'before', from: Date.UTC(2024, 2, 5, 10, 0), to: Date.UTC(2024, 2, 5, 11, 0) },
        { label: 'incident', from: Date.UTC(2024, 2, 5, 11, 0), to: Date.UTC(2024, 2, 5, 11, 10) },
      ],
    });
    const comparison = result.comparison!;
    expect(comparison.requests).toEqual({ a: 1200 + 4, b: 350 });
    expect(comparison.statusShare['5xx']!.a).toBeLessThan(0.01);
    expect(comparison.statusShare['5xx']!.b).toBeCloseTo(150 / 350, 5);
    expect(comparison.newErrorPaths[0]).toMatchObject({ key: '/checkout', b: 150 });
  });

  it('never reports a path percentile above the slowest request on that path', async () => {
    const log = Array.from({ length: 10 }, (_, i) => line({ minute: i, path: '/fast', rt: 0.025 }));
    const result = await analyzeAccessLog(log.join('\n'));
    const row = result.summary.paths.find((p) => p.key === '/fast')!;
    expect(row.durationMax).toBe(25);
    expect(row.durationP95).toBeLessThanOrEqual(row.durationMax!);
  });

  it('does not report durations when the log has none', async () => {
    const result = await analyzeAccessLog(line({}) + '\n' + line({ minute: 1 }));
    expect(result.summary.durations).toBeUndefined();
    expect(result.coverage.fields.durationMs).toBe(0);
  });

  it('reports a path that mostly fails even when the overall error share is small', async () => {
    const lines: string[] = [];
    for (let i = 0; i < 3000; i++) lines.push(line({ minute: i % 60, path: `/page-${i % 40}` }));
    for (let i = 0; i < 30; i++)
      lines.push(
        line({ minute: i, method: 'POST', path: '/checkout', status: i % 10 < 7 ? 500 : 200 }),
      );
    const result = await analyzeAccessLog(lines.join('\n'));
    expect(result.findings.map((f) => f.id)).not.toContain('access.server-errors');
    const failing = result.findings.find((f) => f.id === 'access.failing-paths');
    expect(failing).toMatchObject({ severity: 'critical', params: { paths: 1 } });
    expect(failing!.evidence[0]).toMatchObject({
      kind: 'path',
      path: '/checkout',
      count: 21,
      detail: { requests: 30, share: 0.7 },
    });
  });

  it('names the failing sitemap URLs as evidence', async () => {
    const lines = [
      line({ path: '/sitemap.xml', status: 404, ua: GOOGLEBOT, ip: googleIp }),
      line({ path: '/sitemap.xml', status: 200, ua: GOOGLEBOT, ip: googleIp }),
    ];
    const result = await analyzeAccessLog(lines.join('\n'), { ranges });
    const sitemap = result.findings.find((f) => f.id === 'access.sitemap-errors');
    expect(sitemap!.evidence[0]).toMatchObject({ kind: 'path', path: '/sitemap.xml', count: 1 });
  });

  it('reports paths that start failing after a split even when the overall share barely moves', async () => {
    const lines: string[] = [];
    for (let i = 0; i < 4000; i++) lines.push(line({ minute: i % 60, path: `/page-${i % 50}` }));
    for (let i = 0; i < 12; i++)
      lines.push(line({ minute: 40 + i, method: 'POST', path: '/checkout', status: 500 }));
    for (let i = 0; i < 12; i++)
      lines.push(line({ minute: 5 + i, method: 'POST', path: '/checkout', status: 200 }));
    const result = await analyzeAccessLog(lines.join('\n'), {
      windows: [
        { label: 'before', to: Date.UTC(2024, 2, 5, 10, 30) },
        { label: 'after', from: Date.UTC(2024, 2, 5, 10, 30) },
      ],
    });
    const ids = result.findings.map((f) => f.id);
    expect(ids).not.toContain('access.window-error-increase');
    const fresh = result.findings.find((f) => f.id === 'access.window-new-error-paths');
    expect(fresh).toMatchObject({
      severity: 'warning',
      params: { paths: 1, labelA: 'before', labelB: 'after' },
    });
    expect(fresh!.evidence[0]).toMatchObject({ kind: 'path', path: '/checkout', count: 12 });
  });
});
