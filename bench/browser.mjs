#!/usr/bin/env node
// Measures the browser app on the generated 1M-line access log: Chromium (Playwright) opens the
// built single file, the log is picked through the file input, and the time the worker reports
// is recorded with the longest main-thread task seen meanwhile.
//
//   pnpm build && node bench/run.mjs && node bench/browser.mjs
import { chromium } from '@playwright/test';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = join(ROOT, 'apps', 'web', 'dist', 'index.html');
const input = join(ROOT, 'bench', '.data', 'access-1000000.log');
if (!existsSync(page) || !existsSync(input))
  throw new Error('Run pnpm build and node bench/run.mjs first.');

const browser = await chromium.launch();
const results = [];
for (let run = 0; run < 3; run++) {
  const context = await browser.newContext();
  const tab = await context.newPage();
  await tab.goto(pathToFileURL(page).href);
  await tab.evaluate(() => {
    window.longest = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.longest = Math.max(window.longest, e.duration);
    }).observe({ type: 'longtask' });
  });
  await tab.locator('input[type=file]').setInputFiles(input);
  await tab.locator('.file-row .status-text', { hasText: 'Done' }).waitFor({ timeout: 300_000 });
  const text = await tab.locator('.file-row').innerText();
  const ms =
    Number(/in ([\d.,]+) (ms|s)/.exec(text)?.[1].replace(/,/g, '')) *
    (/in [\d.,]+ s\b/.test(text) ? 1000 : 1);
  const longest = await tab.evaluate(() => window.longest);
  results.push({ ms, longestMainThreadTaskMs: Math.round(longest) });
  console.log(`run ${run + 1}: ${ms} ms, longest main-thread task ${Math.round(longest)} ms`);
  await context.close();
}
const version = browser.version();
await browser.close();

results.sort((a, b) => a.ms - b.ms);
const median = results[1];
const bytes = statSync(input).size;
const out = {
  browser: `Chromium ${version} (Playwright)`,
  file: 'access-1000000.log',
  fileBytes: bytes,
  medianMs: median.ms,
  mbPerSecond: Math.round((bytes / 1024 ** 2 / (median.ms / 1000)) * 10) / 10,
  longestMainThreadTaskMs: Math.max(...results.map((r) => r.longestMainThreadTaskMs)),
  runs: results,
};
const stamp = new Date().toISOString().slice(0, 10);
const file = join(ROOT, 'bench', 'results', `${stamp}-browser.json`);
writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(out));
