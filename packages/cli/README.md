# @nijefila/supportkit

The `supportkit` command: local diagnostics for web-server access logs, error logs, crawler traffic and HAR files, with redacted reports you can share. Nothing is uploaded.

```sh
npm install --global @nijefila/supportkit

supportkit logs /var/log/nginx/access.log
supportkit logs access.log --split "2026-03-10T14:00+01:00"   # before and after a deploy
supportkit errors php_errors.log
supportkit crawlers access.log.gz
supportkit har checkout.har
supportkit report access.log error.log --format html --output report.html
supportkit prompt access.log error.log --scenario server-errors --assistant claude
supportkit sanitize checkout.har --output checkout.sanitized.har
```

Requires Node.js 22 or later. `supportkit --help` lists every option; the [command-line reference](https://github.com/NijeFila/supportkit/blob/main/docs/cli.md) explains them, and the [project README](https://github.com/NijeFila/supportkit#readme) covers formats, findings, crawler verification and privacy.

The only commands that use the network are `supportkit ranges --update` (downloads the official crawler IP-range files) and `supportkit verify-dns --yes` (sends DNS queries). Everything else works offline.

Apache License 2.0.
