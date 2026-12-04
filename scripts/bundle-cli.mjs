#!/usr/bin/env node
// Bundles the CLI and the core library into one file, release/supportkit.mjs, which runs with a
// plain `node supportkit.mjs …` and needs no npm install. Attached to each GitHub release.
//
//   pnpm build && node scripts/bundle-cli.mjs
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const root = fileURLToPath(new URL('..', import.meta.url));
const file = `${root}release/supportkit.mjs`;

await build({
  input: `${root}packages/cli/dist/cli.js`,
  platform: 'node',
  logLevel: 'warn',
  output: {
    file,
    format: 'esm',
    // One file: the crawler snapshot and other lazily imported modules go inline.
    // The CLI entry already starts with a #! line, which is kept.
    codeSplitting: false,
  },
});

const sha = createHash('sha256').update(readFileSync(file)).digest('hex');
console.log(`release/supportkit.mjs  ${Math.round(statSync(file).size / 1024)} KB  sha256 ${sha}`);
