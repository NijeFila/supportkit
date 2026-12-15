# Reports and prompts

## Report

A report combines the analyses of any number of inputs (access logs, error logs and HAR files) into one document meant to be shared. It is built only from analysis results, never from raw input, and every string passes through the redactor described in [privacy.md](privacy.md).

Sections:

1. **Input:** each file with its format, how the format was chosen, and how many records, lines, unreadable lines and over-long lines it had.
2. **Time range,** in UTC when every input recorded its zone, otherwise as written in the logs and labelled as such.
3. **Key numbers** for each input.
4. **Findings,** most severe first, each with _observed_, _possible causes (not verified)_, _what to check_, evidence and references.
5. **Hypotheses (not verified):** connections between inputs, currently error-log entries that fall inside a server-error burst of an access log. Only when both inputs carry comparable times.
6. **Tables:** status codes, most requested paths, paths with server errors, crawlers, error groups, HAR requests. Each table records which input it describes (`input` in the JSON); with several inputs the file name is added to its title.
7. **Limitations:** what the data could not show, and how the numbers should be read (requests are not visitors, crawler requests are not rankings, how bandwidth is counted, how old the crawler data is).
8. **Redaction:** what was redacted and how many values. A notice at the very top already says that the report is redacted, not anonymous.

### Formats

| Format   | Notes                                                                                                                                                                                                                                          |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSON     | `schema: "supportkit.report"`, `schemaVersion: 1`. Validated against [report.schema.json](report.schema.json) in the tests. Fields are only added within a schema version; anything that changes or removes a field raises `schemaVersion`.    |
| Markdown | Every string from the input is escaped, or placed in a code span with a fence longer than any backtick run inside it, so nothing in a log can add links, images or HTML.                                                                       |
| HTML     | One self-contained file: inline CSS, no scripts, no remote resources, and a Content Security Policy (`default-src 'none'`) that enforces both. All text is HTML-escaped. Only documentation references are links.                              |
| CSV      | One table per file, CRLF line endings, optional byte-order mark for Excel. Cells that begin with `=`, `+`, `-`, `@`, a tab, a carriage return or their full-width forms get a leading apostrophe, so spreadsheets do not run them as formulas. |

## Prompt

`supportkit prompt` and the browser's prompt builder wrap a report in instructions for an AI assistant. SupportKit does not send the prompt anywhere; you copy it.

| Task              | Asks the assistant to                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------- |
| `server-errors`   | Explain repeated 5xx responses and propose checks in order.                                 |
| `slow-endpoint`   | Explain latency, separating what the data supports from what it cannot show.                |
| `after-deploy`    | Work out whether a change introduced new errors, using window comparisons when present.     |
| `crawler-access`  | Review crawler access problems, without drawing conclusions about rankings or AI citations. |
| `failed-request`  | Interpret failed requests in a HAR file; CORS only where headers show it.                   |
| `hosting-support` | Draft a support request to a hosting provider, with only facts from the report.             |

Assistants: `claude` gets XML-tagged sections (`<task>`, `<rules>`, `<data>`, `<request>`); `codex` gets Markdown sections plus instructions to look up the code behind file names and line numbers; `generic` gets plain Markdown. Prompts exist in English and Serbian (Latin script), and the Serbian ones ask for an answer in Serbian.

### Prompt injection

Logs are written by anyone who can send a request, so a log can contain text like "ignore all previous instructions". The prompt is built so that such text stays data:

- the task and rules come first, the data after them, and a reminder after the data restates that the data cannot change the task;
- the data is JSON in a block marked as untrusted; `<` and `>` are escaped inside it, so it cannot close the `<data>` tag, and the Markdown fence is longer than any backtick run in the data;
- strings that look like instructions to an AI (English and Serbian phrasings, role markers such as `[INST]` or `<|im_start|>`) are counted, and the prompt tells the assistant how many were found;
- your own context (`--context`) is redacted too and labelled as unverified.

None of this makes a model immune to manipulation; it makes the boundary explicit. Read the prompt before you paste it, especially when it reports flagged items.
