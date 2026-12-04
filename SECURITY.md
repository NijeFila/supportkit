# Security policy

SupportKit processes untrusted input by design: log lines and HAR files are written by whoever sent the requests. Problems in how it handles that input are security issues.

## Reporting a vulnerability

Report privately through GitHub: on the repository page, open **Security → Report a vulnerability**. Please do not open a public issue for a vulnerability.

Include a description, the affected version, and a synthetic input that reproduces the problem. Never attach real logs or HAR files: they contain other people's data.

You will get an acknowledgement within seven days. Fixes for confirmed issues are released as soon as they are ready, with credit in the changelog unless you prefer otherwise.

## In scope

- Code execution, script injection or markup injection through log, HAR or JSON content, in the CLI output, the browser app, or HTML, Markdown and CSV reports.
- Anything that makes the browser app send data over the network, or makes the CLI use the network outside `ranges --update` and `verify-dns`.
- Redaction failures: secrets, cookies, authorization values or client addresses that survive into a report or sanitized file under the default settings.
- Resource exhaustion that the documented limits fail to stop (decompression bombs, pathological lines, oversized HAR files).
- Prompt construction that lets data in a log escape the untrusted data block.
- Writing over input files or existing files without `--force`.

## Out of scope

- Secrets in formats the redactor does not claim to recognise (see `docs/privacy.md`). These are welcome as ordinary feature requests.
- Results that are wrong but harmless, such as a misclassified crawler. Please open a normal issue.
- Behaviour of AI assistants that receive a SupportKit prompt.

## Supported versions

The latest release receives security fixes.
