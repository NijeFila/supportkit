# Changelog

All notable changes are listed here. The project follows [semantic versioning](https://semver.org/); the report JSON has its own `schemaVersion`.

## 1.0.0 (2026-12-04)

First public release.

- **Core library** (`@nijefila/supportkit-core`): streaming parsers for Apache and nginx access logs (presets and custom `LogFormat`/`log_format` patterns), JSON access and application logs, nginx, Apache and PHP error logs and timestamped application logs; gzip (every member of concatenated files, via fflate) with bomb protection; explicit time-zone handling; bounded-memory aggregation; 40 finding types and 60 documented error patterns, in English and Serbian; HAR analysis with redirect chains, duplicates, caching, compression and evidence-based CORS findings.
- **Crawler verification** against 25 official IP-range datasets covering 62 of 107 registry entries, offline; DNS verification only on explicit request.
- **Redaction and reports:** keyed IP pseudonyms, structured URL, header and HAR redaction, secret detection; reports in JSON (schema version 1), Markdown, HTML and CSV; prompts for AI assistants with an untrusted-data boundary.
- **CLI** (`@nijefila/supportkit`): `logs`, `errors`, `crawlers`, `har`, `report`, `prompt`, `sanitize`, `formats`, `ranges`, `verify-dns`.
- **Browser app:** one offline HTML file with a worker, a CSP that blocks all network access, English and Serbian, light and dark themes.
- **Release files:** `supportkit.html` (the browser app) and `supportkit.mjs` (the command line in one file, no install needed), with SHA-256 checksums.
