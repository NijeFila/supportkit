# Integrating SupportKit into other tools

SupportKit can sit behind a hosting control panel, a support desk, a CI job or an internal dashboard. This page covers the three ways to embed it and the rules that keep its privacy properties intact when you do.

## Choose an integration

| Situation                                                                 | Use                                                           |
| ------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Logs live on a server you control, and results go to a person or a ticket | The CLI with `--format json` or `report`                      |
| Users analyse logs they download themselves, in your web UI               | The core library in a Web Worker, or the prebuilt browser app |
| A build or smoke test should fail on server errors                        | The CLI with `--fail-on`                                      |

## The command line as a service component

Every analysis command has machine-readable output and documented exit codes ([cli.md](cli.md#exit-status)):

```sh
supportkit logs /path/to/access.log --since "2026-03-10T00:00Z" --format json > analysis.json
supportkit report /path/to/access.log /path/to/error.log --format json --lang sr > report.json
```

- `--format json` on `logs`, `errors`, `crawlers` and `har` prints the full analysis. It contains raw paths and addresses; keep it on the server or in the user's own session.
- `report --format json` prints the redacted report (`schema: "supportkit.report"`, `schemaVersion: 1`, [schema](report.schema.json)). This is the object to store in a ticket or show to support staff.
- Exit status 3 means the input is not a supported format; 4 means a limit was reached. Both come with a one-line message on standard error that you can show as is.
- Run it as an unprivileged user that can read the logs it is given and nothing else. It needs no network access; `ranges --update` and `verify-dns` are the only commands that use the network, and only when called.
- Pass paths, not shell strings, when calling it from code (`execFile`, not `exec`): log file names can contain anything.
- Log files can be large and are read sequentially. Set a time limit on the process for very large inputs, or use `--since`/`--until` to bound the work.

## The library in a web application

Run the analysis where the data already is. In a browser UI that means a Web Worker, so parsing never blocks the page and the data never goes to your server:

```ts
// worker.ts
import { analyzeLog, buildReport } from '@nijefila/supportkit-core';
import { bundledRanges } from '@nijefila/supportkit-core/crawler-ranges';

const ranges = bundledRanges();
self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  const analysis = await analyzeLog(file, {
    ranges,
    onProgress: (p) => self.postMessage({ progress: p }),
  });
  self.postMessage({ analysis, report: buildReport([{ name: file.name, analysis }]) });
};
```

`apps/web/src/worker.ts` and `apps/web/src/client.ts` in this repository are a complete example with cancellation and error handling.

If your page has a Content Security Policy, the worker needs `worker-src` for wherever you serve it from; the core itself needs no `connect-src`.

## The prebuilt browser app

`supportkit.html` from a release is a single file with no external resources. You can host it unchanged on any static path, or let users download it. It cannot read files on its own; the user picks them. Two things to keep:

- Serve it as is. Its CSP is a `<meta>` element tied to the hashes of its own scripts; editing the file breaks the hashes, and adding scripts or analytics would defeat its purpose.
- If you frame it, the frame's own policy still applies to your page, not to the app's network rules, which stay in force inside the frame.

## Showing results

- Use the **report** for anything that leaves the user's machine or session: tickets, chat, e-mail, storage. Analysis objects are for local display.
- Show the three parts of a finding separately and with their labels: _observed_, _possible causes (not verified)_, _what to check_. Merging them turns hypotheses into apparent facts.
- Keep the limitations and the redaction notice with the findings when you display them elsewhere. In particular: requests are not visitors, crawler requests are not rankings or citations, and a redacted report is not anonymous.
- Text from logs is hostile. Render paths, messages, user agents and URLs as text, never as HTML or Markdown, and do not make URLs from logs clickable.
- Translations: `findingText(locale, id, params)` gives the wording for any finding in English or Serbian. Show the finding `id` somewhere unobtrusive so support staff can look it up in [findings.md](findings.md).

## Versioning and upgrades

- The packages use semantic versioning. Finding ids are part of the public interface; new ids can appear in minor versions, and removing or renaming one is a major change.
- `schemaVersion` of the report changes only when an existing field changes meaning or disappears. Check it before reading a stored report.
- The crawler registry and the bundled IP-range snapshot change with releases. Every crawler result names the registry version and the date of the range data, so you can tell how current a stored result is.

## Checklist

- [ ] Logs are analysed where they already are; nothing raw is uploaded for analysis.
- [ ] Only redacted reports are stored or shared.
- [ ] No telemetry or third-party scripts added around the analysis.
- [ ] Log-derived text is rendered as text.
- [ ] Findings keep observed, possible causes and checks apart, and limitations are shown.
- [ ] The CLI runs unprivileged, without network access, and is called with argument arrays.
- [ ] Users are told that redaction is automatic and should be reviewed before sharing.
