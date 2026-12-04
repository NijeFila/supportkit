#!/usr/bin/env node
// Seals the single-file build: adds a Content-Security-Policy that allows exactly the inlined
// scripts (by hash), the inlined worker and inline styles, and nothing from the network. Then it
// checks that the page references no remote resource and prints the file's SHA-256 so two builds
// of the same commit can be compared.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../dist/index.html', import.meta.url));
let html = readFileSync(file, 'utf8');

const hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
  .filter((m) => !/\bsrc=/.test(m[0].slice(0, m[0].indexOf('>'))))
  .map((m) => `'sha256-${createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
if (!hashes.length) throw new Error('No inline script found; the single-file build did not run.');

const policy = [
  "default-src 'none'",
  `script-src ${hashes.join(' ')}`,
  // The analysis worker is inlined and started from a blob: URL.
  'worker-src blob:',
  "style-src 'unsafe-inline'",
  'font-src data:',
  'img-src data: blob:',
  // No fetch, XHR, WebSocket or beacon can leave the page, from the page or from the worker.
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// The bundle itself contains report templates with their own CSP, so look only before the code.
if (html.slice(0, html.indexOf('<script')).includes('Content-Security-Policy'))
  throw new Error('CSP already present: run a clean build.');
html = html.replace(
  '<meta charset="utf-8" />',
  `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
);

// Remote references in markup would be blocked by the policy anyway; fail loudly instead.
const markup = html
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
  .replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '');
const remote = [...markup.matchAll(/\s(?:src|href)=["'](https?:)?\/\/[^"']+/g)].map((m) =>
  m[0].trim(),
);
if (remote.length) throw new Error(`Remote resources referenced: ${remote.join(', ')}`);

writeFileSync(file, html);
const digest = createHash('sha256').update(html).digest('hex');
console.log(`dist/index.html  ${(html.length / 1024).toFixed(0)} KB  sha256 ${digest}`);
