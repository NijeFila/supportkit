#!/usr/bin/env node
// Writes docs/findings.md from the code: titles come from the English catalogue, numbers from the
// threshold constants, and the rule list from DIAGNOSTIC_RULES. Run after changing any of them;
// `--check` fails when the committed file is out of date (used by the test suite and CI).
//
//   pnpm --filter @nijefila/supportkit-core build && node scripts/docs-findings.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const core = await import('../packages/core/dist/index.js');
const { ACCESS_THRESHOLDS: A, HAR_THRESHOLDS: H, DIAGNOSTIC_RULES, catalog } = core;
const en = catalog('en');
const OUT = fileURLToPath(new URL('../docs/findings.md', import.meta.url));

const pct = (x) => `${Math.round(x * 1000) / 10}%`;
const n = (x) => x.toLocaleString('en');
const title = (id) =>
  en.findings[id](
    { labelA: 'first window', labelB: 'second window' },
    core.formatter('en'),
  ).title.replace(/ \(undefined\)/, '');

/** When each finding appears and how severe it is. Kept next to the code it describes. */
const WHEN = {
  'access.server-errors': `At least ${n(A.serverErrorMin)} responses with 5xx and a 5xx share of ${pct(A.serverErrorShareWarning)} or more. Critical from ${pct(A.serverErrorShareCritical)}.`,
  'access.failing-paths': `A path with at least ${n(A.failingPathMin)} 5xx responses that make up ${pct(A.failingPathShare)} or more of its requests. Critical when a path fails ${pct(A.failingPathShareCritical)} of the time or more. Catches a broken endpoint that the site-wide share hides.`,
  'access.server-error-spike': `5xx counts per time bucket that rise above the median by more than six robust deviations (MAD, with a Poisson floor), with at least ${n(A.spikeMinPerBucket)} errors per bucket. Critical when the largest burst has 50 or more errors.`,
  'access.gateway-errors': `${n(A.gatewayMin)} or more 502 or 504 responses. Warning.`,
  'access.service-unavailable': `${n(A.gatewayMin)} or more 503 responses. Warning.`,
  'access.client-closed': `At least ${n(A.clientClosedMin)} nginx 499 responses (client closed the connection) and ${pct(A.clientClosedShare)} of requests. Warning.`,
  'access.rate-limited': `${n(A.rateLimitedMin)} or more 429 responses. Info.`,
  'access.not-found': `${n(A.notFoundMin)} or more 404 responses. Info; evidence separates automated clients from browsers.`,
  'access.slow-responses': `Only when the log records response times: 95th percentile of ${n(A.slowP95Ms)} ms or more. Critical from ${n(A.slowP95CriticalMs)} ms.`,
  'access.sensitive-file-exposed':
    'A request for a secret-bearing path that scanners try (`/.env`, `/.git/config` and similar) answered with a 2xx status. Critical.',
  'access.probing': `${n(A.probingMin)} or more requests for paths that vulnerability scanners try on every site. Info.`,
  'access.dominant-client': `One client address sends ${pct(A.dominantClientShare)} or more of at least ${n(A.dominantClientMinRequests)} requests. Info: it may be a proxy, a NAT gateway or a monitor.`,
  'access.crawler-mismatch':
    'Requests with a crawler User-Agent from outside the ranges its operator publishes. Warning from 100 such requests, info below.',
  'access.crawler-errors': `A search or AI-search crawler with at least ${n(A.crawlerErrorMinRequests)} requests and ${pct(A.crawler5xxShare)} or more 5xx, or ${pct(A.crawler4xxShare)} or more 4xx. Warning.`,
  'access.robots-server-error':
    'Any 5xx or 429 response to `/robots.txt`. Critical, because Google documents that it stops crawling for 12 hours after such a response.',
  'access.sitemap-errors': 'Any 4xx or 5xx response to a sitemap URL. Warning.',
  'access.malformed-requests': `At least ${n(A.malformedMin)} logged requests whose request line is not HTTP, and ${pct(A.malformedShare)} of all requests. Info.`,
  'access.redirect-heavy': `At least ${n(A.redirectMin)} redirects that make up ${pct(A.redirectShare)} or more of requests. Info.`,
  'access.window-new-error-paths': `With \`--split\` or two \`--window\` ranges: a path with ${n(A.windowNewErrorPathMin)} or more 5xx in the second window and none in the first. Warning.`,
  'access.window-error-increase': `With two windows: the 5xx share grows by ${pct(A.windowShareIncrease)} or more and at least doubles. Warning.`,
  'errors.rule.*':
    'An error group matches a documented diagnostic pattern (list below). Severity follows the log level (fatal: critical; error: warning; others: info), raised to at least warning for patterns that mean a dependency is unavailable, and lowered to info for patterns that are usually noise.',
  'errors.spike':
    'Error and fatal entries per bucket burst above the median, as for server-error bursts, with at least 5 per bucket. Critical when a burst has 50 or more entries.',
  'errors.frequent':
    'The most frequent error or fatal groups that no rule explains. States only what was logged; no cause is suggested. Warning if any is fatal.',
  'errors.new-in-window':
    'With two windows: error groups present in the second window and absent from the first. Warning.',
  'har.failed-requests':
    'Requests with status 0, 4xx or 5xx, or a browser error. Critical when any 5xx or failed request without a response is present.',
  'har.blocked-by-client':
    'Requests the browser reports as blocked by the client (an extension or content blocker). Info.',
  'har.slow-server-response': `Time to first byte (\`wait\`) of ${n(H.slowWaitMs)} ms or more. Warning.`,
  'har.slow-requests':
    'Requests taking a second or more in total that are not already reported for slow server response. Info.',
  'har.redirect-chain': 'Two or more redirects in a row before the final response. Warning.',
  'har.duplicate-requests':
    'The same method and URL fetched more than once without being served from cache. Info.',
  'har.uncompressed-text': `Successful text, JSON, JavaScript, CSS or SVG responses of ${n(H.compressibleMinBytes)} bytes or more without \`Content-Encoding\`. Warning.`,
  'har.no-cache-validators':
    'Static resources answered with 200 and none of `Cache-Control`, `Expires`, `ETag` or `Last-Modified`. Info.',
  'har.large-assets': `Resources of ${n(H.largeAssetBytes / 1000)} KB or more. Info.`,
  'har.mixed-content': 'On an HTTPS page: subresources loaded over plain HTTP. Warning.',
  'har.cors-preflight-failed':
    'An `OPTIONS` preflight with request headers that failed (status 0 or 3xx and above). Warning.',
  'har.cors-origin-mismatch':
    "`Access-Control-Allow-Origin` names a different origin than the request's `Origin`. Warning.",
  'har.cors-wildcard-credentials':
    '`Access-Control-Allow-Origin: *` together with `Access-Control-Allow-Credentials: true`, which browsers reject. Warning.',
  'har.cors-header-missing':
    'A cross-origin `fetch` or XHR with an `Origin` header that succeeded on the server but has no `Access-Control-Allow-Origin` in the recorded response. Warning. A failed request with no response is never reported as CORS: the HAR does not show why it failed.',
  'har.queueing': `At least ${n(H.queueingMinRequests)} requests queued (\`blocked\`) for ${n(H.queueingMs)} ms or more. Info.`,
  'har.http1-many-requests': `At least ${n(H.http1MinRequests)} requests to one host over HTTP/1.x. Info.`,
  'correlation.errors-during-spike':
    'In a report with an access log and an error log on compatible clocks: error-log entries inside a server-error burst. Shown under *Hypotheses*, never as a finding.',
};

const sections = [
  ['Access logs', (id) => id.startsWith('access.')],
  ['Error logs', (id) => id.startsWith('errors.')],
  ['HAR files', (id) => id.startsWith('har.')],
  ['Across inputs', (id) => id.startsWith('correlation.')],
];
const ids = [...Object.keys(en.findings), 'errors.rule.*'];
const missing = ids.filter((id) => !WHEN[id]);
if (missing.length) throw new Error(`No description for: ${missing.join(', ')}`);

const lines = [
  '# Findings and thresholds',
  '',
  '<!-- Generated by scripts/docs-findings.mjs from the code. Edit the script, not this file. -->',
  '',
  'A finding is a rule that matched the data. Each one has three parts, kept apart in every output: what was *observed* (numbers from your input), *possible causes* (common explanations for that pattern, not a diagnosis of your system), and *what to check* next. Wording comes from the message catalogues in `packages/core/src/i18n`; thresholds from `ACCESS_THRESHOLDS` and `HAR_THRESHOLDS`.',
  '',
  'No finding is not the same as no problem: rules only see what the log records.',
  '',
];
for (const [name, test] of sections) {
  lines.push(`## ${name}`, '', '| Finding | When it appears |', '| --- | --- |');
  for (const id of ids.filter(test)) {
    const label = id === 'errors.rule.*' ? 'Documented error pattern' : title(id);
    lines.push(`| **${label}**<br>\`${id}\` | ${WHEN[id]} |`);
  }
  lines.push('');
}
lines.push(
  '## Documented error patterns',
  '',
  `${DIAGNOSTIC_RULES.length} patterns, each with possible causes and checks. Messages are matched as text; nothing in a log is ever executed.`,
  '',
  '| Pattern | Id |',
  '| --- | --- |',
);
for (const rule of DIAGNOSTIC_RULES) {
  const text = en.rules[rule.id]({}, core.formatter('en'));
  lines.push(
    `| ${text.title.replace(/ \(undefined\)/, '').replace(/\|/g, '\\|')} | \`${rule.id}\` |`,
  );
}
lines.push('');
const markdown = `${lines.join('\n')}`;

if (process.argv.includes('--check')) {
  const current = readFileSync(OUT, 'utf8');
  if (current !== markdown) {
    console.error('docs/findings.md is out of date. Run: node scripts/docs-findings.mjs');
    process.exit(1);
  }
} else {
  writeFileSync(OUT, markdown);
  console.log(`Wrote ${OUT}`);
}
