# SupportKit

SupportKit reads web-server access logs, error logs and browser HAR files and tells you what went wrong: which paths fail and since when, which errors repeat, whether the Googlebot in your log is really Google, and why a page loads slowly. It runs on your machine, as a command-line tool or as a single HTML file in the browser, and it never uploads anything.

When you need help from someone else (a colleague, your hosting provider, an AI assistant), it writes a redacted report or a ready-to-paste prompt, so you can share the findings without sharing your users' addresses, tokens or cookies.

![SupportKit in the browser, showing request and server-error timelines and findings for an access log](docs/images/server-logs-light.png)

## Try it

### In the browser

Open the [web app](https://nijefila.github.io/supportkit/) and drop in a log or HAR file, or use one of the synthetic samples. It is also attached to every [release](https://github.com/NijeFila/supportkit/releases) as `supportkit.html`, which you can save and open offline. The page's Content Security Policy forbids every network request, so the file you open stays in that tab.

### On the command line

You need Node.js 22 or later. Install the command from npm:

```sh
npm install --global @nijefila/supportkit
supportkit --help
```

The command is also one file, `supportkit.mjs`, attached to every release with its checksum in `SHA256SUMS`. On Linux and macOS, make it executable and copy it into a directory on your `PATH` under the name `supportkit`:

```sh
curl -LO https://github.com/NijeFila/supportkit/releases/latest/download/supportkit.mjs
node supportkit.mjs --help
```

From 1.2.0 on, release files carry a signed build attestation and the npm packages carry npm provenance. `gh attestation verify supportkit.mjs --repo NijeFila/supportkit` confirms that a file was built from this repository by its release workflow; on npm, the page of each version links to the commit and the workflow run that built it.

```sh
supportkit logs /var/log/nginx/access.log
supportkit errors php_errors.log
supportkit crawlers access.log.gz
supportkit har checkout.har
supportkit report access.log error.log --output report.md
```

`supportkit --help` lists every command and option. Each command reads standard input when you give `-` as the file:

```sh
zcat access.log.*.gz | supportkit logs - --status 5xx --since "2026-03-10 14:00"
```

## What it reads

| Input                      | Formats                                                                                                                                                                                                                                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access logs                | Apache Common and Combined, `vhost_combined`, nginx `combined` and `main`, any Apache `LogFormat` or nginx `log_format` you pass with `--log-pattern`, JSON lines (Caddy, Traefik, Elastic Common Schema, pino-http, nginx `escape=json`, or your own field mapping), W3C extended logs from IIS and Amazon CloudFront |
| Error and application logs | nginx error log, Apache 2.2/2.4 error log, PHP and PHP-FPM, timestamped application logs (Laravel/Monolog, Rails, logback, Python logging, Go), JSON lines (pino, bunyan, ECS)                                                                                                                                         |
| Network recordings         | HAR 1.2, as exported by the network panel of browser developer tools                                                                                                                                                                                                                                                   |
| Compression                | gzip, including several members concatenated together                                                                                                                                                                                                                                                                  |

The format is detected from a sample of lines, and you can override it. Every result says which format was used, how many lines were parsed, skipped or unreadable, and which time zone the timestamps carry. Timestamps without a zone are shown as recorded and never quietly treated as UTC. [docs/formats.md](docs/formats.md) has the details.

## What it looks for

In access logs: status codes over time, server-error bursts, paths that fail much more often than the rest of the site, gateway errors, slow endpoints (when the log records response times), missing pages and vulnerability scans. Give it a deploy time with `--split` and it compares before with after. It also lists the busiest paths, clients, referrers and user agents.

In error logs, entries are grouped by message template, with IDs, numbers and paths taken out, and matched against 60 documented patterns such as PHP memory exhaustion or an nginx upstream timeout. Each match keeps three things apart: what the log shows, what might cause it, and what to check next.

For crawlers there is a registry of 107 crawlers and fetchers (search engines, AI companies, SEO tools, social networks). 62 of them have IP ranges published by their operator, and for those each request is checked offline and marked _verified_, _outside published ranges_ or _declared only_. Requests for robots.txt, sitemaps, feeds and llms.txt get a table of their own.

In HAR files: a waterfall, failed requests, redirect chains, files downloaded twice, slow server responses, uncompressed text and caching headers. CORS problems are reported only when the recorded headers show one.

Request counts and client addresses are not visitors, and crawler requests say nothing about search rankings or AI citations; the reports say so where it matters. [docs/findings.md](docs/findings.md) lists every rule and threshold.

## Sharing results

`supportkit report` (or the _Report and prompt_ page in the browser) builds one report from any number of inputs, in JSON, Markdown, HTML or CSV. Before anything goes into it:

- client IP addresses are replaced with keyed pseudonyms, unique to that report;
- query-string values, e-mail addresses, cookies, authorization headers and request bodies are removed;
- tokens, API keys, JWTs, card numbers and home-directory names found in messages and paths are replaced;
- raw log lines are left out unless you ask for redacted examples.

A report like this is pseudonymized, not anonymous, and automatic redaction can miss things. It says so at the top. Read it before you send it. `supportkit sanitize` writes a redacted copy of a HAR file or log instead. [docs/privacy.md](docs/privacy.md) lists what is removed and what is kept.

`supportkit prompt` turns the report into a prompt for Claude, Codex or any other assistant, in English or Serbian, for tasks such as "investigate repeated 500 errors" or "prepare a request to my hosting provider". The log data goes into a fenced block marked as untrusted, and text in the logs that looks like instructions to an AI is flagged. SupportKit does not call any AI service itself.

## How much it can handle

Measured on a Ryzen 7 6800H laptop; method, environment and raw results in [docs/benchmarks.md](docs/benchmarks.md):

| Input                                               |   Size |   Time | Peak memory |
| --------------------------------------------------- | -----: | -----: | ----------: |
| Access log, 1 million lines, CLI (Node.js 24)       | 197 MB |  3.7 s |      197 MB |
| Access log, 4 million lines, CLI                    | 788 MB | 13.6 s |      201 MB |
| Same 1 million lines, gzip, CLI                     |  14 MB |  4.3 s |      281 MB |
| PHP error log, 480,000 entries, CLI                 |  94 MB |  2.9 s |      138 MB |
| HAR file, 200,000 requests, CLI                     | 171 MB |  3.0 s |      890 MB |
| Access log, 1 million lines, browser app (Chromium) | 197 MB |  2.6 s |             |

For logs, memory depends on the number of distinct paths, clients and error groups, not on file size, because every table has a fixed capacity. When a table fills up, the report says its counts are approximate and by how much. A HAR file is one JSON document and is read whole, so its memory grows with its size.

## Using it as a library

```sh
npm install @nijefila/supportkit-core
```

```ts
import { analyzeAccessLog, buildReport, renderMarkdown } from '@nijefila/supportkit-core';
import { bundledRanges } from '@nijefila/supportkit-core/crawler-ranges';

const analysis = await analyzeAccessLog(file.stream(), { ranges: bundledRanges() });
const report = buildReport([{ name: file.name, analysis }]);
console.log(renderMarkdown(report));
```

The core package depends only on [fflate](https://github.com/101arrowz/fflate) (gzip) and runs in browsers, workers and Node.js. See [docs/library.md](docs/library.md) and the [report schema](docs/report.schema.json).

## Documentation

- [Input formats](docs/formats.md)
- [Command-line reference](docs/cli.md)
- [Findings and thresholds](docs/findings.md)
- [Crawler verification](docs/crawlers.md)
- [Privacy and redaction](docs/privacy.md)
- [Reports and prompts](docs/reports.md)
- [Library API](docs/library.md)
- [Architecture](docs/architecture.md)
- [Benchmarks](docs/benchmarks.md)
- [Integrating SupportKit into other tools](docs/integration.md)

## Contributing

Bug reports with a synthetic example that reproduces the problem are the most useful kind. Please never attach real logs: they contain other people's addresses. See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The crawler IP-range snapshot comes from the operators' public files, and the bundled fonts are under the SIL Open Font License; [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists the sources.
