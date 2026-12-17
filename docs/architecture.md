# Architecture

```
packages/core   @nijefila/supportkit-core   parsing, analysis, findings, redaction, reports, prompts
packages/cli    @nijefila/supportkit        the `supportkit` command (Node.js)
apps/web        @nijefila/supportkit-web    the browser app, built into one HTML file
scripts/        fixture generator, crawler dataset update, docs generator
fixtures/       synthetic inputs used by tests and benchmarks
bench/          benchmark scripts and recorded results
```

The core never touches the file system, the network or Node.js APIs; the CLI and the browser app supply bytes and display results. A lint rule forbids `node:` imports in the core.

## From bytes to findings

```
ByteSource ─► LineReader ─► format detection ─► RecordAssembler ─► analyser ─► findings ─► report
              (gzip, BOM,    (sample of 200     (multi-line        (bounded     (rules)     (redactor,
               limits,        lines, scored)     entries)           aggregates)              renderers)
               progress)
```

**LineReader** (`io/line-reader.ts`) turns any byte source into batches of lines. It sniffs compression from magic bytes, decompresses gzip with fflate (every member of a concatenated file, the same way in every runtime), enforces the decompressed-size and compression-ratio limits, decodes UTF-8 or UTF-16, never buffers a line longer than the limit, reports progress and honours an `AbortSignal`. Lines come in batches of a few thousand so the async machinery is paid per batch, not per line.

**Formats** (`formats/`) are data, not code paths. Access formats are compiled from Apache `LogFormat` or nginx `log_format` strings into one regular expression and a list of field setters; the built-in presets go through the same compiler as user patterns. Error and application formats are line parsers plus a continuation rule. JSON formats resolve key paths once from a sample. Detection scores every format on a sample of lines.

**Analysers** (`access/`, `errorlog/`, `har/`) make one pass over the records and keep only bounded aggregates:

- `TopCounter`: counts per key with a fixed capacity (Misra–Gries, pruned in batches). It holds up to twice that many keys, then keeps the capacity's worth with the highest possible counts. Counts are never too high, and none, not even for a key that was dropped and came back, is low by more than the reported bound, which is at most the total divided by the capacity plus one.
- `DistinctCounter`: exact up to 10,000 values, then HyperLogLog (precision 12, about 1.6% error).
- `QuantileSketch`: DDSketch with 1% relative error, for response-time percentiles.
- `TimeSeries`: starts at one-minute buckets and widens them as the covered span grows, so a timeline never spans more than 1,500 buckets, empty ones included, and can always be drawn and searched for bursts with its gaps filled in.

**Findings** are rules over those aggregates. They produce ids, severities, parameters and evidence, no prose. Wording comes from message catalogues (`i18n/en.ts`, `i18n/sr.ts`) at render time, so a finding reads the same in the CLI, the browser and a report, in either language.

**Time.** Each timestamp records whether it had an offset, a zone name, no zone, or an assumed zone. Logs without a zone keep their wall-clock values in the same numeric field, flagged as floating; analysers never mix the two kinds without saying so, and reports do not correlate inputs whose clocks are not comparable.

**Crawlers.** `ClientClassifier` maps a User-Agent to a registry entry (cached per agent string) and checks the address against a `RangeIndex`: merged, sorted IPv4 ranges as numbers and IPv6 ranges as `bigint`, searched with binary search.

**Reports** (`report/`) are built from analyses through a single `Redactor` instance with a fresh random HMAC key, so pseudonyms are consistent within a report and unrelated across reports. Renderers treat every string as hostile: Markdown escaping and adaptive code fences, HTML escaping plus a CSP, CSV formula neutralisation.

## Browser app

Preact, built by Vite into a single `index.html` with scripts, styles, fonts and the worker inlined. A post-build step adds a Content Security Policy that allows only the hashes of the inlined scripts and forbids network access, and prints the file's SHA-256; two builds of the same commit produce the same file.

Files are passed to a Web Worker as `File` objects (no copy) and read there as streams. The worker posts progress and finally the analysis object; the main thread only renders. The waterfall renders only the rows in view. Reports and prompts are built on the main thread from the finished analyses, which takes milliseconds.

## Testing

- Unit tests (Vitest) for every module, run against the sources: formats, time handling, statistics, crawler classification, findings, redaction, reports, prompts and the CLI.
- Every finding the code can emit must have text in both languages; a test scans the sources to enforce it.
- The report JSON is validated against the published schema.
- Redaction is also tested with generated input: a seeded generator puts synthetic secrets, addresses and user names into the layouts logs use (key/value pairs, JSON, PHP arrays, XML, URLs, headers, stack traces) and checks that none survives. SHA-256 and HMAC are compared with `node:crypto` and Web Crypto at every length around the block size.
- End-to-end tests (Playwright) run the production build in Chromium, Firefox and WebKit: no network requests, the CSP, opening from disk, keyboard use, cancelling, phone width, axe accessibility checks in both themes, redacted downloads, and main-thread responsiveness (measured in Chromium, the engine with the Long Tasks API).
- Fixtures are generated from seeded code (`scripts/fixtures-lib.mjs`) with documentation IP ranges and invented credentials. No real logs are used anywhere in the repository.
