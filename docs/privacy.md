# Privacy and redaction

Logs and HAR files are full of other people's data: IP addresses, session cookies, tokens in URLs, e-mail addresses, sometimes passwords that ended up in an error message. SupportKit is built so that analysing them does not move that data anywhere, and so that what you share afterwards contains as little of it as possible.

## What never happens

- **No uploads.** The command-line tool reads local files and standard input. The browser app reads the files you open inside the tab. There is no server component.
- **No telemetry.** No analytics, crash reporting, update checks or third-party scripts, in the CLI or the browser.
- **No hidden lookups.** Crawler verification uses IP-range data shipped with the tool. Reverse DNS is used only by `supportkit verify-dns`, which states how many queries it will send and to whom, and runs only with `--yes`. Dataset updates happen only with `supportkit ranges --update`.
- **No replay.** Requests found in HAR files and logs are never repeated, and their URLs are never opened or made clickable. Only documentation links in findings are links.
- **No execution.** Log content is matched as text. Nothing from a log is evaluated, rendered as HTML or passed to a shell.
- **No changes to your files.** Output is written to standard output or to a new file you name. The CLI refuses to write over an input file, and over any existing file without `--force`.

## How the browser app enforces this

The page is one HTML file with everything inlined. Its Content Security Policy is:

```
default-src 'none'; script-src 'sha256-…'; worker-src blob:; style-src 'unsafe-inline';
font-src data:; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'
```

`connect-src 'none'` blocks `fetch`, XHR, WebSocket and beacons from the page and from the analysis worker, which inherits the policy. Scripts are allowed only by the hash of the code that was built, so an injected script would not run. The end-to-end tests check that analysing logs and HAR files causes no network request, and that a `fetch` from the page fails.

Settings (language and theme) are kept in `localStorage`. File contents and results are not stored; closing the tab discards them.

## What a report contains

Reports (`supportkit report`, the _Report and prompt_ page) are built from analysis results, not from raw lines, and every string in them goes through one redactor:

| Data                             | Default handling                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client IP addresses              | Replaced with `ip-` plus 16 hex characters: the first 64 bits of an HMAC-SHA-256 of the address under a random key made for that report and never stored. That is wide enough that two addresses in one log practically never share a pseudonym. The same address gets the same pseudonym within one report, and different ones across reports. Options: `truncate` (keep the /24 or /48 network), `remove`, `keep`.                                                                                                              |
| Query strings                    | Parameter names kept, values replaced with `[redacted]` unless the parameter is on `--keep-query`.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Path segments                    | Tables group paths by shape first (`/orders/:id`, `/files/:uuid`). Segments that still look like tokens (UUIDs, long hexadecimal, base64-like or high-entropy strings) become `[token]`; e-mail addresses in paths are handled like other e-mail addresses.                                                                                                                                                                                                                                                                       |
| E-mail addresses                 | Removed (`[email]`), also when percent-encoded (`jane%40example.com`); option `mask` keeps the first letter and the domain.                                                                                                                                                                                                                                                                                                                                                                                                       |
| Secrets in text                  | API keys and tokens in known formats (GitHub, GitLab, Slack, Stripe, AWS, Google, OpenAI, Anthropic, npm, SendGrid, Mailgun), JWTs, PEM private keys, values of credential names such as `password` or `token` (written as `key=value`, `key: value`, JSON, PHP and Ruby arrays, `print_r` output, XML elements or percent-encoded), `Authorization` values, whole `Cookie` and `Set-Cookie` values, card numbers that pass the Luhn check, and long random-looking strings, including hexadecimal ones of 32 characters or more. |
| Home directories                 | The user name in `/home/<user>`, `/Users/<user>` and `C:\Users\<user>` (also with the backslashes doubled, as JSON writes them) becomes `[user]`. Web paths that merely contain such a segment (`/site/home/index.php`, `GET /home/about`) are left alone.                                                                                                                                                                                                                                                                        |
| User agents                      | Kept (they identify software, not people), with any of the above removed.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Raw log lines and request bodies | Not included. Error groups appear as message templates; `--include-samples` adds a few redacted examples.                                                                                                                                                                                                                                                                                                                                                                                                                         |

Every report lists how many values of each kind were redacted and repeats the warning below.

## `sanitize`

`supportkit sanitize` writes a redacted copy of an input for when someone needs the file itself:

- **HAR:** rebuilt from an allowlist rather than edited in place. Headers outside a list of content and caching headers are dropped; cookies, `Authorization`, `Set-Cookie` and similar are removed; query values, URLs in headers and redirect locations are redacted; request and response bodies are removed unless `--keep-bodies` is given (then they are text-redacted); WebSocket messages and browser-specific fields are dropped.
- **Logs:** each line goes through the text redactor; in access logs the authenticated-user field is replaced too. W3C extended logs (IIS, CloudFront) are redacted column by column, following each `#Fields:` line: `cs-username` becomes `[user]`, query values in `cs-uri-query` are removed, and header columns such as `cs(Cookie)` follow the header rules above.

## Limits of redaction

Redaction is automatic and pattern-based where structure runs out. It removes what it recognises. A password written in an unusual way, a personal name in a URL path, or a customer number in a free-text message can survive. Pseudonymized data is still personal data under the GDPR, because the original addresses exist elsewhere. That is why reports are called _redacted_, never _anonymous_, and why every report asks you to read it before sending.

When you report a SupportKit bug, please build a synthetic example instead of attaching a real log.
