# Command-line reference

```sh
supportkit <command> [options] [file …]
node supportkit.mjs <command> [options] [file …]    # the single file from a release
```

Node.js 22 or later. The tool reads files and standard input, writes to standard output or a file you name, and makes network requests only for the two commands that say so: `ranges --update` and `verify-dns`.

## Commands

| Command             | What it does                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `logs <file>`       | Analyses an access log: status codes, timelines, paths, clients, timing, crawlers and findings. Hands error and application logs to the error analysis automatically. |
| `errors <file>`     | Groups error-log entries by message template and matches them to documented patterns.                                                                                 |
| `crawlers <file>`   | The crawler part of an access-log analysis, with identity verification, robots.txt and sitemap requests, failed crawler requests and other automated clients.         |
| `har <file>`        | Analyses a HAR file.                                                                                                                                                  |
| `report <file …>`   | Builds one redacted report from any mix of access logs, error logs and HAR files. Markdown by default.                                                                |
| `prompt <file …>`   | Builds the redacted report and turns it into a prompt for an AI assistant.                                                                                            |
| `sanitize <file>`   | Writes a redacted copy of a HAR file or log, line by line for logs, so memory does not grow with the file. Needs `--output` or redirected output.                     |
| `formats`           | Lists the input formats.                                                                                                                                              |
| `ranges`            | Shows which crawler IP-range data is in use. `ranges --update` downloads the operators' official files into a local cache.                                            |
| `verify-dns <file>` | Checks crawler addresses from an access log with forward-confirmed reverse DNS. Sends DNS queries; needs `--yes`.                                                     |

## Input

| Option                      | Meaning                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `-`                         | Read standard input. Also used automatically when no file is given and input is piped.                                               |
| `--input-format <id>`       | Use this format instead of detecting it. `supportkit formats` lists the ids.                                                         |
| `--log-pattern <pattern>`   | Apache `LogFormat` or nginx `log_format` of a custom access log.                                                                     |
| `--map <field=path[:unit]>` | Field mapping for JSON logs, repeatable. See [formats.md](formats.md#json-field-mapping).                                            |
| `--timezone <zone>`         | Zone for timestamps written without one: an IANA name (`Europe/Belgrade`) or an offset (`+01:00`). Results say the zone was assumed. |

## Filters and comparison

Times in `--since`, `--until`, `--split` and `--window` are `2026-03-10T14:00`, `2026-03-10 14:00:00` or with an offset, `2026-03-10T14:00+01:00`. Without an offset they are read on the log's clock: as UTC for logs that record zones, as written for logs that do not, and in the `--timezone` zone when you give one.

| Option                                                          | Meaning                                                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `--since <time>`, `--until <time>`                              | Only records in this range (`--until` is exclusive).                                    |
| `--status <spec>`                                               | `404`, `5xx`, `400-499`; repeatable and comma-separated.                                |
| `--path <pattern>`                                              | `/api/` (prefix), `/api/*/orders` (glob), `checkout` (substring).                       |
| `--method`, `--host`                                            | Exact values, repeatable.                                                               |
| `--client <type>`                                               | `browser`, `crawler`, `tool`, `scanner`, `monitoring`, `unknown-bot`, `empty`, `other`. |
| `--crawler <id>`, `--identity <verified\|mismatch\|unverified>` | Crawler filters.                                                                        |
| `--level <level>`                                               | Error logs: `fatal`, `error`, `warning`, `notice`, `info`, `debug`, `unknown`.          |
| `--min-duration <ms>`                                           | Only requests at least this slow (logs with response times).                            |
| `--split <time>`                                                | Compare before and after this moment, for example a deploy.                             |
| `--window <from..to>` (twice)                                   | Compare two explicit windows.                                                           |

## Output

| Option                                | Meaning                                                                                                                                                                                         |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-f, --format <fmt>`                  | `text` (default for analysis commands), `json`, `markdown` (default for `report`), `html`, `csv`.                                                                                               |
| `-o, --output <file>`                 | Write to a file. Refuses to write over an input file (under any name or link that reaches it), and over any existing file unless `--force` is given. The file appears only when it is complete. |
| `--lang <en\|sr>`                     | Language of reports and prompts.                                                                                                                                                                |
| `--top <n>`                           | Rows per table.                                                                                                                                                                                 |
| `--table <id>`                        | Table for CSV: `status-codes`, `top-paths`, `error-paths`, `crawlers`, `error-groups`, `har-requests`.                                                                                          |
| `--bom`                               | Start CSV with a byte-order mark, which helps Excel read non-ASCII text.                                                                                                                        |
| `--fail-on <critical\|warning>`       | Exit with status 5 when a finding of that severity or higher exists. Useful in scripts and CI.                                                                                                  |
| `--progress`, `--quiet`, `--no-color` | Progress on standard error (on by default in a terminal), no notes, no colour. `NO_COLOR` is honoured.                                                                                          |

`text` output is a local view: it shows client addresses as recorded, while secrets and query values are still removed. `json` from the analysis commands is the full analysis object (see [library.md](library.md)); `json` from `report` is the redacted [report schema](report.schema.json).

## Redaction (report, prompt, sanitize)

| Option                | Default        | Choices                                                                         |
| --------------------- | -------------- | ------------------------------------------------------------------------------- |
| `--ip <mode>`         | `pseudonymize` | `truncate` (keep /24 or /48), `remove`, `keep`                                  |
| `--email <mode>`      | `remove`       | `mask`, `keep`                                                                  |
| `--keep-query <name>` | none           | Keep the values of this query parameter; repeatable.                            |
| `--include-samples`   | off            | Add redacted example entries for error groups.                                  |
| `--keep-bodies`       | off            | `sanitize` on HAR files: keep request and response bodies after text redaction. |

[privacy.md](privacy.md) describes what each mode does.

## Prompts

| Option               | Meaning                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------- |
| `--scenario <id>`    | `server-errors`, `slow-endpoint`, `after-deploy`, `crawler-access`, `failed-request`, `hosting-support`.   |
| `--assistant <name>` | `claude` (XML-tagged sections), `codex` (adds instructions for working in the code repository), `generic`. |
| `--context <text>`   | What you know, for example the deploy time. Redacted and marked as unverified.                             |
| `--focus <path>`     | A path or URL to concentrate on.                                                                           |

## Crawler data

| Option                       | Meaning                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--ranges <file>`            | Use IP-range datasets from this file instead of the cache or the bundled snapshot.                    |
| `--no-ranges`                | Do not verify crawlers.                                                                               |
| `--update`                   | With `ranges`: download the official files. The cache is written only when every download succeeds.   |
| `--yes`, `--max-lookups <n>` | With `verify-dns`: confirm that DNS queries may be sent, and at most how many addresses (default 50). |

The cache lives in `%LOCALAPPDATA%\supportkit` on Windows and `$XDG_CACHE_HOME/supportkit` (or `~/.cache/supportkit`) elsewhere. Without a cache, the snapshot bundled with the installed version is used; its date appears in every crawler result.

## Limits

`--max-line-length <n>`, `--max-decompressed <size>` and `--max-har-size <size>` raise or lower the limits in [formats.md](formats.md#limits). Sizes accept `500MB`, `2GB` and similar.

## Exit status

| Status | Meaning                                                                                       |
| ------ | --------------------------------------------------------------------------------------------- |
| 0      | Done.                                                                                         |
| 1      | Unexpected error (please report it).                                                          |
| 2      | Usage error: unknown option, missing file, refused output path.                               |
| 3      | The input is not in a supported format, or is not valid (for example JSON that is not a HAR). |
| 4      | A resource limit was reached.                                                                 |
| 5      | `--fail-on` matched a finding.                                                                |
| 130    | Interrupted with Ctrl+C.                                                                      |

## Examples

```sh
# What happened after the 14:00 deploy?
supportkit logs access.log --split "2026-03-10T14:00+01:00"

# Only failing API calls, as JSON for another tool
supportkit logs access.log --path /api/ --status 5xx --format json > api-errors.json

# A rotated set of logs, compressed and plain, through standard input
cat access.log.2.gz access.log.1 access.log | supportkit logs -

# Which "Googlebot" requests did not come from Google?
supportkit crawlers access.log --crawler googlebot --identity mismatch

# A report to attach to a support ticket
supportkit report access.log error.log --format html --output report.html

# A prompt for an assistant, in Serbian
supportkit prompt access.log php_errors.log --scenario after-deploy --lang sr --context "Deploy u 14:00"

# A HAR file you can share
supportkit sanitize checkout.har --output checkout.sanitized.har

# Fail a CI job when a smoke-test log has server errors
supportkit logs smoke-access.log --fail-on warning --quiet
```
