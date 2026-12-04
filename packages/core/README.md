# @nijefila/supportkit-core

Streaming parsers and analysers for web-server access logs, error and application logs and HAR files, with crawler verification, redaction, reports and AI-assistant prompts. One dependency (fflate, for gzip) and no Node.js built-ins: the same code runs in browsers, Web Workers and Node.js 22 or later.

```ts
import { analyzeAccessLog, buildReport, renderMarkdown } from '@nijefila/supportkit-core';
import { bundledRanges } from '@nijefila/supportkit-core/crawler-ranges';

const analysis = await analyzeAccessLog(file.stream(), { ranges: bundledRanges() });
console.log(analysis.findings.map((f) => f.id));
console.log(renderMarkdown(buildReport([{ name: file.name, analysis }])));
```

This is the engine behind the [`supportkit` command](https://www.npmjs.com/package/@nijefila/supportkit) and the [browser app](https://nijefila.github.io/supportkit/). See the [library documentation](https://github.com/NijeFila/supportkit/blob/main/docs/library.md), the [input formats](https://github.com/NijeFila/supportkit/blob/main/docs/formats.md) and the [report schema](https://github.com/NijeFila/supportkit/blob/main/docs/report.schema.json).

Apache License 2.0. The bundled crawler IP-range snapshot comes from the operators' public files; see THIRD_PARTY_NOTICES.md in the repository.
