import type { Finding } from '../findings.js';
import type { Coverage } from '../pipeline.js';
import { densify, findSpikes } from '../stats/time-series.js';
import type { AccessSummary } from './aggregate.js';
import type { WindowComparison } from './compare.js';
import type { CrawlerSummary } from './crawler-stats.js';
import { pathOf, probeKind, specialFile } from './normalize.js';

/** Thresholds of the access-log rules. docs/findings.md documents each one. */
export const ACCESS_THRESHOLDS = {
  serverErrorMin: 10,
  serverErrorShareWarning: 0.01,
  serverErrorShareCritical: 0.05,
  /** A single path is reported when this many of its responses, and this share, were 5xx. */
  failingPathMin: 10,
  failingPathShare: 0.2,
  failingPathShareCritical: 0.5,
  spikeMinPerBucket: 5,
  gatewayMin: 5,
  clientClosedMin: 10,
  clientClosedShare: 0.005,
  rateLimitedMin: 10,
  notFoundMin: 20,
  slowP95Ms: 1000,
  slowP95CriticalMs: 3000,
  probingMin: 20,
  dominantClientShare: 0.2,
  dominantClientMinRequests: 500,
  crawlerErrorMinRequests: 20,
  crawler5xxShare: 0.05,
  crawler4xxShare: 0.25,
  malformedShare: 0.01,
  malformedMin: 10,
  redirectShare: 0.3,
  redirectMin: 100,
  windowShareIncrease: 0.02,
  /** A path is "newly failing" with at least this many 5xx in the later window and none before. */
  windowNewErrorPathMin: 10,
};

const T = ACCESS_THRESHOLDS;
const ROBOTS_DOCS = 'https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt';
const round = (n: number, digits = 4) => Math.round(n * 10 ** digits) / 10 ** digits;

function statusCount(summary: AccessSummary, ...codes: number[]): number {
  return codes.reduce((sum, code) => sum + (summary.status[code] ?? 0), 0);
}

export function accessFindings(
  summary: AccessSummary,
  crawlers: CrawlerSummary,
  coverage: Coverage,
  comparison?: WindowComparison,
): Finding[] {
  const findings: Finding[] = [];
  const total = summary.requests;
  if (!total) return findings;
  const s5xx = summary.statusClasses['5xx'];
  const share5xx = s5xx / total;

  if (s5xx >= T.serverErrorMin && share5xx >= T.serverErrorShareWarning) {
    findings.push({
      id: 'access.server-errors',
      severity: share5xx >= T.serverErrorShareCritical ? 'critical' : 'warning',
      params: { count: s5xx, total, share: round(share5xx) },
      evidence: summary.errorPaths5xx
        .slice(0, 5)
        .map((p) => ({ kind: 'path', path: p.key, count: p.count, detail: p.statuses })),
    });
  }

  // An endpoint can be broken while the site as a whole looks healthy: one failing checkout among
  // thousands of asset requests never moves the overall share.
  const failing = summary.failingPaths.filter(
    (p) => p.s5xx >= T.failingPathMin && p.s5xx / p.count >= T.failingPathShare,
  );
  if (failing.length) {
    findings.push({
      id: 'access.failing-paths',
      severity: failing.some((p) => p.s5xx / p.count >= T.failingPathShareCritical)
        ? 'critical'
        : 'warning',
      params: { paths: failing.length, count: failing.reduce((sum, p) => sum + p.s5xx, 0) },
      evidence: failing.slice(0, 5).map((p) => ({
        kind: 'path',
        path: p.key,
        count: p.s5xx,
        detail: { requests: p.count, share: round(p.s5xx / p.count) },
      })),
    });
  }

  const timeline = densify(summary.timeline);
  const spikes = findSpikes(
    timeline.map((b) => b.values.s5xx),
    { minCount: T.spikeMinPerBucket },
  );
  if (spikes.length) {
    const bucketMs = summary.timeline.bucketMs;
    const largest = Math.max(...spikes.map((s) => s.total));
    findings.push({
      id: 'access.server-error-spike',
      severity: largest >= 50 ? 'critical' : 'warning',
      params: {
        spikes: spikes.length,
        peak: Math.max(...spikes.map((s) => s.peak)),
        bucketMinutes: bucketMs / 60_000,
      },
      evidence: spikes
        .sort((a, b) => b.total - a.total)
        .slice(0, 3)
        .map((s) => ({
          kind: 'time-range',
          from: timeline[s.from]!.start,
          to: timeline[s.to]!.start + bucketMs,
          count: s.total,
          baseline: s.baseline,
        })),
    });
  }

  const s502 = statusCount(summary, 502);
  const s504 = statusCount(summary, 504);
  if (s502 + s504 >= T.gatewayMin) {
    findings.push({
      id: 'access.gateway-errors',
      severity: 'warning',
      params: { s502, s504 },
      evidence: summary.errorPaths5xx
        .filter((p) => (p.statuses['502'] ?? 0) + (p.statuses['504'] ?? 0) > 0)
        .slice(0, 5)
        .map((p) => ({ kind: 'path', path: p.key, count: p.count, detail: p.statuses })),
    });
  }
  const s503 = statusCount(summary, 503);
  if (s503 >= T.gatewayMin) {
    findings.push({
      id: 'access.service-unavailable',
      severity: 'warning',
      params: { count: s503 },
      evidence: summary.errorPaths5xx
        .filter((p) => (p.statuses['503'] ?? 0) > 0)
        .slice(0, 5)
        .map((p) => ({ kind: 'path', path: p.key, count: p.statuses['503']! })),
    });
  }

  const s499 = statusCount(summary, 499);
  if (s499 >= T.clientClosedMin && s499 / total >= T.clientClosedShare) {
    findings.push({
      id: 'access.client-closed',
      severity: 'warning',
      params: { count: s499, share: round(s499 / total) },
      evidence: summary.errorPaths4xx
        .filter((p) => (p.statuses['499'] ?? 0) > 0)
        .slice(0, 5)
        .map((p) => ({ kind: 'path', path: p.key, count: p.statuses['499']! })),
    });
  }

  const s429 = statusCount(summary, 429);
  if (s429 >= T.rateLimitedMin) {
    findings.push({
      id: 'access.rate-limited',
      severity: 'info',
      params: { count: s429 },
      evidence: summary.errorPaths4xx
        .filter((p) => (p.statuses['429'] ?? 0) > 0)
        .slice(0, 5)
        .map((p) => ({ kind: 'path', path: p.key, count: p.statuses['429']! })),
    });
  }

  const s404 = statusCount(summary, 404);
  if (s404 >= T.notFoundMin) {
    const rows = summary.errorPaths4xx.filter(
      (p) => (p.statuses['404'] ?? 0) > 0 && !probeKind(p.key.split('?')[0]!),
    );
    findings.push({
      id: 'access.not-found',
      severity: 'info',
      params: { count: s404 },
      evidence: rows.slice(0, 5).map((p) => ({
        kind: 'path',
        path: p.key,
        count: p.statuses['404']!,
        detail: { automated: p.automated, other: p.count - p.automated },
      })),
    });
  }

  const durations = summary.durations;
  if (durations && durations.p95 >= T.slowP95Ms) {
    findings.push({
      id: 'access.slow-responses',
      severity: durations.p95 >= T.slowP95CriticalMs ? 'critical' : 'warning',
      params: {
        p50: durations.p50,
        p95: durations.p95,
        p99: durations.p99,
        count: durations.count,
      },
      evidence: summary.slowPaths
        .filter((p) => (p.durationP95 ?? 0) >= T.slowP95Ms)
        .slice(0, 5)
        .map((p) => ({
          kind: 'path',
          path: p.key,
          count: p.timed,
          detail: { p95: p.durationP95!, mean: p.durationMean!, max: p.durationMax! },
        })),
    });
  }

  const exposed = summary.probes.paths.filter(
    (p) =>
      probeKind(p.key) === 'secret' && Object.keys(p.statuses).some((code) => code.startsWith('2')),
  );
  if (exposed.length) {
    findings.push({
      id: 'access.sensitive-file-exposed',
      severity: 'critical',
      params: { paths: exposed.length },
      evidence: exposed
        .slice(0, 10)
        .map((p) => ({ kind: 'path', path: p.key, count: p.count, detail: p.statuses })),
    });
  }
  if (summary.probes.requests >= T.probingMin) {
    findings.push({
      id: 'access.probing',
      severity: 'info',
      params: { count: summary.probes.requests, share: round(summary.probes.requests / total) },
      evidence: summary.probes.paths
        .slice(0, 5)
        .map((p) => ({ kind: 'path', path: p.key, count: p.count, detail: p.statuses })),
    });
  }

  const topClient = summary.clients[0];
  if (
    topClient &&
    total >= T.dominantClientMinRequests &&
    topClient.count / total >= T.dominantClientShare
  ) {
    findings.push({
      id: 'access.dominant-client',
      severity: 'info',
      params: { share: round(topClient.count / total), count: topClient.count },
      evidence: summary.clients
        .filter((c) => c.count / total >= T.dominantClientShare / 2)
        .slice(0, 3)
        .map((c) => ({ kind: 'client', client: c.key, count: c.count })),
    });
  }

  if (crawlers.totals.mismatch > 0) {
    findings.push({
      id: 'access.crawler-mismatch',
      severity: crawlers.totals.mismatch >= 100 ? 'warning' : 'info',
      params: { count: crawlers.totals.mismatch },
      evidence: crawlers.crawlers
        .filter((c) => c.mismatch > 0)
        .slice(0, 5)
        .map((c) => ({
          kind: 'crawler',
          crawlerId: c.id,
          count: c.mismatch,
          detail: { verified: c.verified },
        })),
    });
  }

  const struggling = crawlers.crawlers.filter((c) => {
    if (
      c.requests < T.crawlerErrorMinRequests ||
      (c.category !== 'search' && c.category !== 'ai-search')
    )
      return false;
    return (
      c.statusClasses['5xx'] / c.requests >= T.crawler5xxShare ||
      c.statusClasses['4xx'] / c.requests >= T.crawler4xxShare
    );
  });
  if (struggling.length) {
    findings.push({
      id: 'access.crawler-errors',
      severity: 'warning',
      params: { crawlers: struggling.length },
      evidence: struggling.slice(0, 5).map((c) => ({
        kind: 'crawler',
        crawlerId: c.id,
        count: c.requests,
        detail: { s4xx: c.statusClasses['4xx'], s5xx: c.statusClasses['5xx'] },
      })),
    });
  }

  const robots = crawlers.special.robots;
  const robotsFailures = Object.entries(robots.statuses).filter(
    ([code]) => code.startsWith('5') || code === '429',
  );
  if (robotsFailures.length) {
    findings.push({
      id: 'access.robots-server-error',
      severity: 'critical',
      params: { count: robotsFailures.reduce((sum, [, n]) => sum + n, 0), requests: robots.count },
      evidence: [
        { kind: 'path', path: '/robots.txt', count: robots.count, detail: robots.statuses },
      ],
      references: [ROBOTS_DOCS],
    });
  }
  const sitemaps = crawlers.special.sitemaps;
  const sitemapFailures = Object.entries(sitemaps.statuses).filter(
    ([code]) => code.startsWith('4') || code.startsWith('5'),
  );
  if (sitemapFailures.length) {
    const failedPaths = [...summary.errorPaths4xx, ...summary.errorPaths5xx]
      .filter((p) => specialFile(pathOf(p.key)) === 'sitemaps')
      .sort((a, b) => b.count - a.count);
    findings.push({
      id: 'access.sitemap-errors',
      severity: 'warning',
      params: {
        count: sitemapFailures.reduce((sum, [, n]) => sum + n, 0),
        requests: sitemaps.count,
      },
      evidence: failedPaths.length
        ? failedPaths
            .slice(0, 5)
            .map((p) => ({ kind: 'path', path: p.key, count: p.count, detail: p.statuses }))
        : [{ kind: 'metric', name: 'sitemap-requests', value: sitemaps.count, unit: 'count' }],
    });
  }

  if (
    coverage.malformedRequests >= T.malformedMin &&
    coverage.malformedRequests / total >= T.malformedShare
  ) {
    findings.push({
      id: 'access.malformed-requests',
      severity: 'info',
      params: {
        count: coverage.malformedRequests,
        share: round(coverage.malformedRequests / total),
      },
      evidence: [],
    });
  }

  const s3xx = summary.statusClasses['3xx'];
  if (s3xx >= T.redirectMin && s3xx / total >= T.redirectShare) {
    findings.push({
      id: 'access.redirect-heavy',
      severity: 'info',
      params: { count: s3xx, share: round(s3xx / total) },
      evidence: summary.redirectPaths
        .slice(0, 5)
        .map((p) => ({ kind: 'path', path: p.key, count: p.count })),
    });
  }

  if (comparison) {
    const a = comparison.statusShare['5xx'].a;
    const b = comparison.statusShare['5xx'].b;
    if (b - a >= T.windowShareIncrease && b >= a * 2) {
      findings.push({
        id: 'access.window-error-increase',
        severity: 'warning',
        params: {
          a: round(a),
          b: round(b),
          labelA: comparison.labels[0],
          labelB: comparison.labels[1],
        },
        evidence: comparison.newErrorPaths
          .slice(0, 5)
          .map((p) => ({ kind: 'path', path: p.key, count: p.b, detail: { before: p.a } })),
      });
    }
    // The question behind --split is usually "did the deploy break something?". One broken
    // endpoint answers it even when the site-wide error share hardly changes.
    const fresh = comparison.newErrorPaths.filter((p) => p.b >= T.windowNewErrorPathMin);
    if (fresh.length) {
      findings.push({
        id: 'access.window-new-error-paths',
        severity: 'warning',
        params: {
          paths: fresh.length,
          count: fresh.reduce((sum, p) => sum + p.b, 0),
          labelA: comparison.labels[0],
          labelB: comparison.labels[1],
        },
        evidence: fresh.slice(0, 5).map((p) => ({ kind: 'path', path: p.key, count: p.b })),
      });
    }
  }
  return findings;
}
