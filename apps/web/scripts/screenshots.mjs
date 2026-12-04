#!/usr/bin/env node
// Captures the README and docs screenshots from the production build with the synthetic samples,
// so the images always show invented data.
//
//   pnpm --filter @nijefila/supportkit-web build && node apps/web/scripts/screenshots.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const page = pathToFileURL(fileURLToPath(new URL('../dist/index.html', import.meta.url))).href;
const out = fileURLToPath(new URL('../../../docs/images/', import.meta.url));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
for (const theme of ['light', 'dark']) {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 860 },
    deviceScaleFactor: 1,
    colorScheme: theme,
  });
  const tab = await context.newPage();
  await tab.goto(page);
  for (const button of await tab.locator('.samples button').all()) await button.click();
  await tab.locator('.file-row .status-text', { hasText: 'Done' }).nth(2).waitFor();

  const shots = theme === 'light' ? ['logs', 'errors', 'crawlers', 'network', 'report'] : ['logs'];
  for (const route of shots) {
    await tab.mouse.move(2, 2);
    await tab.evaluate((r) => (location.hash = `#/${r}`), route);
    await tab.waitForTimeout(250);
    if (route === 'network') await tab.locator('#waterfall-h').scrollIntoViewIfNeeded();
    if (route === 'logs') await tab.locator('.multiples').scrollIntoViewIfNeeded();
    await tab.screenshot({
      path: `${out}${route === 'logs' ? 'server-logs' : route}-${theme}.png`,
    });
  }
  if (theme === 'light') {
    await tab.setViewportSize({ width: 390, height: 844 });
    await tab.evaluate(() => (location.hash = '#/crawlers'));
    await tab.waitForTimeout(250);
    await tab.screenshot({ path: `${out}crawlers-phone.png` });
  }
  await context.close();
}
await browser.close();
console.log(`Screenshots in ${out}`);
