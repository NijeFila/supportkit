# Changelog

All notable changes are listed here. The project follows [semantic versioning](https://semver.org/); the report JSON has its own `schemaVersion`.

## 1.1.0 (2026-12-15)

Reads IIS and CloudFront logs, and HAR files saved under other names. Everything else comes from a review of the whole code base; four of the fixes close gaps in redaction.

New:

- W3C extended logs from IIS and Amazon CloudFront are detected and read (`--input-format w3c`). Columns come from the file's `#Fields:` line; [formats](docs/formats.md#w3c-extended-logs-iis-cloudfront) explains how `time-taken`, `sc-bytes` and CloudFront's host fields are read. `sanitize` redacts them column by column, so user names, cookies and query values in their own columns are removed too.
- A HAR file saved as `.json` or under any other name is recognised by its first bytes, in the CLI and in the browser app.
- An address in the prompt context (`--context`, or _What you know_ in the browser) gets the same pseudonym it has in the report. Library code passes the report's key as `redactionKey`.
- In a report built from several files, each table names its file in the title and carries the index of its input (`input`, optional in the schema; `schemaVersion` stays 1).

Redaction fixes. Each of these let a value through that a report should not carry:

- `::ffff:203.0.113.7`, an address right after a colon (`ip:203.0.113.7`) and an Apache IPv6 client with its port (`[client 2001:db8::1:51234]`) were kept in full or in part.
- `/home/<user>` at the end of a line was kept, and so were hexadecimal keys of 32 characters or more.
- In HAR files, `--keep-query` kept the value of a parameter with a credential name.
- The limitation that quotes trailing fields from a log line skipped the redactor.

Other fixes:

- Wall-clock times next to a daylight-saving change could be an hour off (01:30 Europe/Belgrade on 31 March 2024 was read as 00:30), and a time that occurs twice in autumn was read as its second occurrence instead of the first.
- `sanitize -o` could write over its input when the output name differed only in case (Windows, macOS) or was a hard link to it. Output files are now written under a temporary name and renamed when complete. `sanitize` also streams now: a 197 MB log peaked at 214 MB of memory instead of 1,001 MB.
- In sparse logs that cover a long period, such as 200 errors in a month or an access log filtered to 5xx, bursts hours apart were merged into one incident, and chart columns hours apart were drawn side by side.
- HAR files with more than about 120,000 entries failed with a stack overflow.
- `--include-samples` added no examples to PHP error groups.
- `--since`, `--until`, `--split` and `--window` accepted impossible dates: `2024-02-31` rolled over to 2 March. They are refused now.
- A path's p95 could be higher than its slowest request.
- A misspelled `--timezone` left the input open and half read.
- `verify-dns` passed addresses to the resolver with their port.
- The terminal view printed limitations without removing control characters.
- Logs without a size column reported "Response body bytes: 0 B". The metric is left out now.

Browser app:

- Applying filters blanked the page until the new result arrived. The previous result now stays visible, and a status filter that cannot be read is explained next to the field.
- With request details open, typing in _Filter by URL_ lost focus after one character.
- Screen readers announced the progress counter and the prompt's character count over and over.
- CSV export chose tables by id, so a second file's tables could not be exported.
- Labels that were wrong or English-only in Serbian: error bursts, the chart's peak, the middle grid line, column widths such as "per 1.0833333333333333 h", and safety limits.
- A browser that blocks site storage showed an empty page.

## 1.0.1 (2026-12-05)

Redaction fixes. Both let a value through that a report should not carry.

- A credential-bearing pair inside an ordinary key's value is now redacted: in `env: DB_PASSWORD=…` the matcher took `env` as the key and never looked at the password.
- An IPv4 address after a word that ends in "ver", such as `server 203.0.113.7` or `driver 203.0.113.7`, was kept as if it were a version number. Only `version` and `ver` as whole words keep the number that follows.
- The release now carries the core library as `nijefila-supportkit-core-<version>.tgz`, listed in `SHA256SUMS`, so it can be installed from the release until the npm packages are published.

## 1.0.0 (2026-12-04)

First public release.

- **Core library** (`@nijefila/supportkit-core`): streaming parsers for Apache and nginx access logs (presets and custom `LogFormat`/`log_format` patterns), JSON access and application logs, nginx, Apache and PHP error logs and timestamped application logs; gzip (every member of concatenated files, via fflate) with bomb protection; explicit time-zone handling; bounded-memory aggregation; 40 finding types and 60 documented error patterns, in English and Serbian; HAR analysis with redirect chains, duplicates, caching, compression and evidence-based CORS findings.
- **Crawler verification** against 25 official IP-range datasets covering 62 of 107 registry entries, offline; DNS verification only on explicit request.
- **Redaction and reports:** keyed IP pseudonyms, structured URL, header and HAR redaction, secret detection; reports in JSON (schema version 1), Markdown, HTML and CSV; prompts for AI assistants with an untrusted-data boundary.
- **CLI** (`@nijefila/supportkit`): `logs`, `errors`, `crawlers`, `har`, `report`, `prompt`, `sanitize`, `formats`, `ranges`, `verify-dns`.
- **Browser app:** one offline HTML file with a worker, a CSP that blocks all network access, English and Serbian, light and dark themes.
- **Release files:** `supportkit.html` (the browser app) and `supportkit.mjs` (the command line in one file, no install needed), with SHA-256 checksums.
