# Contributing

Thank you for helping. Issues and pull requests are welcome; for anything larger than a fix, open an issue first so we can agree on the approach.

## Never use real logs

Logs and HAR files contain IP addresses, cookies, tokens and other people's data. Do not attach them to issues and do not add them to tests. Reproduce the problem with a synthetic example instead: documentation IP ranges (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`, `2001:db8::/32`), `example.com` hosts and made-up tokens. If a real line is the only way to show a parser bug, replace every value in it by hand first.

## Setup

Node.js 22 or later and pnpm 9.

```sh
pnpm install
pnpm build            # core, CLI, browser app
pnpm test             # unit tests, against the sources
pnpm test:e2e         # browser tests (needs: pnpm --filter @nijefila/supportkit-web exec playwright install chromium firefox webkit)
pnpm check            # lint, format check, typecheck, tests and build, as CI runs them
```

Try the CLI from the repository with `node packages/cli/dist/cli.js logs fixtures/access/combined.log`, and the browser app with `pnpm --filter @nijefila/supportkit-web dev`.

## Where things live

See [docs/architecture.md](docs/architecture.md). In short: everything that understands logs is in `packages/core/src`; the CLI and the browser app only read files and display results.

### Adding an input format

Access formats are usually just a pattern: add a preset to `packages/core/src/formats/access.ts` using the same `LogFormat`/`log_format` syntax users pass with `--log-pattern`. Other formats go in `formats/events.ts` or `formats/json.ts`. Add tests in `packages/core/test/*-formats.test.ts` with a few synthetic lines, including at least one line the format must reject.

### Adding a finding or diagnostic rule

1. Implement the rule in `access/findings.ts`, `errorlog/rules.ts` or `har/findings.ts`. Findings carry parameters and evidence, not sentences.
2. Add the wording to **both** `i18n/en.ts` and `i18n/sr.ts`: a title, what was observed, possible causes and checks. Possible causes are common explanations, never a diagnosis; checks are things a person can actually do. A test fails when a finding has no text in either language.
3. If the rule has a threshold, put it in the thresholds object, describe it in `scripts/docs-findings.mjs` and regenerate `docs/findings.md` (`pnpm build && node scripts/docs-findings.mjs`).

### Updating the crawler registry

Every entry in `crawlers/registry.ts` needs a link to the operator's own documentation of its User-Agent. Do not add crawlers from third-party lists. If the operator publishes IP ranges, add the file to `crawlers/sources.ts` and run `node scripts/update-crawler-datasets.mjs`, which refreshes the bundled snapshot and fails if any file cannot be parsed.

### Serbian text

Serbian strings use the Latin script and standard (ekavian) Serbian. Avoid constructions where a verb or adjective must agree with a number that changes; `formatter.count` handles plural forms.

## Pull requests

- Keep changes focused and include tests. `pnpm check` must pass.
- Write commit messages that say what changed and why.
- By contributing you agree that your contribution is licensed under the Apache License 2.0.
