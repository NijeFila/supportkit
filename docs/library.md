# Library API

`@nijefila/supportkit-core` is the engine behind the CLI and the browser app. It is an ES module with one dependency, fflate for gzip, and no Node.js built-ins, so the same code runs in browsers, Web Workers and Node.js 22 or later.

Install it from npm with `npm install @nijefila/supportkit-core`. Each release since 1.0.1 also carries the same package as a tarball (for example `npm install https://github.com/NijeFila/supportkit/releases/download/v1.2.0/nijefila-supportkit-core-1.2.0.tgz`, checksum in that release's `SHA256SUMS`), or you can build it from this repository (`pnpm install && pnpm build`) and depend on `packages/core` by path.

## Inputs

Every analysis function takes a `ByteSource`: a `ReadableStream<Uint8Array>`, an async or sync iterable of `Uint8Array` (a Node.js `fs.ReadStream` works), a `Blob` or `File`, a `Uint8Array`, or a string. gzip is detected from its magic bytes and decompressed with fflate, including files made of several gzip members.

Common options:

```ts
interface CommonOptions {
  signal?: AbortSignal; // cancel; the promise rejects with an AbortError
  totalBytes?: number; // for progress percentages
  onProgress?: (p: { bytesRead: number; lines: number; totalBytes?: number }) => void;
  limits?: Partial<Limits>; // see DEFAULT_LIMITS and CONSTRAINED_LIMITS
}
```

## Analyses

```ts
import {
  analyzeAccessLog,
  analyzeErrorLog,
  analyzeHar,
  analyzeLog,
} from '@nijefila/supportkit-core';
import { bundledRanges } from '@nijefila/supportkit-core/crawler-ranges';

const access = await analyzeAccessLog(stream, {
  ranges: bundledRanges(), // offline crawler verification; omit to skip
  filter: { status: ['5xx'], path: '/api/' }, // optional
  windows: [
    { label: 'before', to: deployMs },
    { label: 'after', from: deployMs },
  ],
  format: 'combined', // optional; detected when omitted
  pattern: '$remote_addr - [$time_local] "$request" $status $body_bytes_sent', // custom layouts
  timezone: 'Europe/Belgrade', // only for logs without a zone
});

const errors = await analyzeErrorLog(stream, { filter: { levels: ['error', 'fatal'] } });
const har = await analyzeHar(file); // or a parsed HAR object
const either = await analyzeLog(stream); // detects access vs. error log in one pass
```

The crawler range snapshot is a separate entry point (about 240 KB of JavaScript) so code that does not verify crawlers does not load it. You can also build a `RangeIndex` from your own data with `RangeIndex.fromDatasets(datasets)`.

Results are plain, structured-cloneable objects, so they can cross a `postMessage` boundary:

- `AccessAnalysis`: `coverage`, `summary` (status codes, timeline, paths, failing and slow paths, clients, user agents, referrers, client types, durations), `crawlers` (identity totals, per-crawler rows, special files), `comparison` when two windows were given, and `findings`.
- `ErrorAnalysis`: `coverage`, `summary`, `groups` (template, level, rule, counts, first and last seen, samples, triggering requests), `incidents` (bursts), `comparison`, `findings`.
- `HarAnalysis`: `input`, `coverage`, `entries` (one row per request with timings, sizes, cache and CORS facts), `summary`, `redirectChains`, `duplicates`, `findings`.

`coverage` always says what was read: format, whether it was detected, line and record counts, unreadable and over-long lines, compression, time basis and notes.

Raw values (addresses, paths, samples) in analysis results are _not_ redacted: they are for local display. Use a report to share.

## Findings

```ts
interface Finding {
  id: string; // e.g. 'access.failing-paths', 'errors.rule.php.memory-exhausted'
  severity: 'critical' | 'warning' | 'info';
  params: Record<string, string | number>;
  evidence: Evidence[]; // paths, clients, crawlers, groups, requests, time ranges, metrics
  references?: string[]; // documentation URLs
}
```

Findings carry numbers, not sentences. `findingText(locale, id, params)` returns `{ title, observed, causes, checks }` from the English or Serbian catalogue; `registerCatalog(locale, catalog)` adds a language. [findings.md](findings.md) lists every id.

## Reports and prompts

```ts
import {
  buildReport,
  renderMarkdown,
  renderHtml,
  renderJson,
  renderCsv,
  buildPrompt,
} from '@nijefila/supportkit-core';

const report = buildReport(
  [
    { name: 'access.log', analysis: access },
    { name: 'error.log', analysis: errors },
  ],
  { locale: 'en', redaction: { ip: 'pseudonymize', email: 'remove', queryAllowlist: ['page'] } },
);
renderMarkdown(report);
renderHtml(report);
renderJson(report);
renderCsv(
  report.tables.find((t) => t.id === 'top-paths')!,
  { bom: true },
);

const prompt = buildPrompt(report, {
  scenario: 'server-errors',
  assistant: 'claude',
  context: 'Deployed at 14:00',
});
prompt.text; // the prompt
prompt.flagged; // strings in the data that look like instructions to an AI
```

Lower-level pieces are exported too: `openLog` (format detection and record streaming), `Redactor` and `sanitizeHar`, `ClientClassifier`, `normalizeTarget`, the statistics sketches, and the time-zone helpers. They are stable within a major version but documented only in the source comments.

## Versioning

The packages follow semantic versioning. The report JSON has its own `schemaVersion`; see [reports.md](reports.md).
