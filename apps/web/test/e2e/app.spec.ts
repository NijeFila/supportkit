import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const fixture = (path: string) =>
  fileURLToPath(new URL(`../../../../fixtures/${path}`, import.meta.url));

async function open(page: Page, files: string[]) {
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles(files.map(fixture));
  await expect(
    page.locator('.file-row .status-text', { hasText: /Done|Could not analyse/ }),
  ).toHaveCount(files.length, { timeout: 30_000 });
}

/** Every request the page makes, apart from loading the page itself. */
function watchNetwork(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url !== 'http://localhost:5179/' && !url.startsWith('data:') && !url.startsWith('blob:'))
      requests.push(url);
  });
  return requests;
}

test('analyses logs and HAR files without any network request', async ({ page }) => {
  const requests = watchNetwork(page);
  await open(page, [
    'access/combined.log',
    'errors/php.log',
    'har/shop.har',
    'access/combined.log.gz',
  ]);
  await page.getByRole('link', { name: /Server logs/ }).click();
  await expect(page.getByRole('heading', { name: 'Server logs' })).toBeVisible();
  await expect(
    page.locator('.finding-title', { hasText: 'robots.txt returned server errors' }),
  ).toBeVisible();
  await page.getByRole('link', { name: /Error logs/ }).click();
  await expect(page.locator('.finding-title', { hasText: 'PHP type error' })).toBeVisible();
  await page.getByRole('link', { name: /Network/ }).click();
  await expect(page.locator('.finding-title', { hasText: 'Redirect chain' })).toBeVisible();
  await page.getByRole('link', { name: /Report and prompt/ }).click();
  await expect(page.locator('pre.preview').first()).toContainText('# SupportKit diagnostic report');
  expect(requests).toEqual([]);
});

test('ships a content security policy that blocks network access', async ({ page }) => {
  await page.goto('./');
  const csp = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content');
  expect(csp).toContain("connect-src 'none'");
  expect(csp).toContain("default-src 'none'");
  const blocked = await page.evaluate(async () => {
    try {
      await fetch('https://example.com/');
      return false;
    } catch {
      return true;
    }
  });
  expect(blocked).toBe(true);
});

test('works when the saved file is opened from disk', async ({ page }) => {
  // file:// pages have an opaque origin; the worker must still start there.
  await page.goto(
    pathToFileURL(fileURLToPath(new URL('../../dist/index.html', import.meta.url))).href,
  );
  await page.locator('input[type=file]').setInputFiles(fixture('errors/nginx-error.log'));
  await expect(page.locator('.file-row .status-text')).toHaveText('Done');
});

test('recognises a HAR file saved as .json', async ({ page }) => {
  const copy = join(mkdtempSync(join(tmpdir(), 'supportkit-e2e-')), 'recording.json');
  writeFileSync(copy, readFileSync(fixture('har/shop.har')));
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles(copy);
  await expect(page.locator('.file-row .status-text')).toHaveText('Done');
  await page.getByRole('link', { name: /Network/ }).click();
  await expect(page.locator('.finding-title', { hasText: 'Redirect chain' })).toBeVisible();
});

test('explains files it cannot read', async ({ page }) => {
  await open(page, ['access/unknown-format.txt']);
  await expect(page.getByRole('alert')).toContainText('not in a format SupportKit reads');
});

test('switches to Serbian', async ({ page }) => {
  await open(page, ['access/combined.log']);
  await page.getByRole('combobox', { name: 'Language' }).selectOption('sr');
  await page.getByRole('link', { name: /Logovi servera/ }).click();
  await expect(
    page.locator('.finding-title', { hasText: 'robots.txt je vratio greške servera' }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'sr-Latn');
});

test('filters requests and compares windows', async ({ page }) => {
  await open(page, ['access/combined.log']);
  await page.getByRole('link', { name: /Server logs/ }).click();
  await page.getByText('Filters', { exact: true }).click();
  await page.getByLabel('Compare before and after').fill('2026-03-10T14:00');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(
    page.locator('.finding-title', { hasText: 'Paths that started failing in "after"' }),
  ).toBeVisible();
  await page.getByLabel('Status', { exact: true }).fill('5xx');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.locator('.metrics dd').first()).toHaveText('58');
});

test('explains a status filter it cannot read and keeps the analysis', async ({ page }) => {
  await open(page, ['access/combined.log']);
  await page.getByRole('link', { name: /Server logs/ }).click();
  const requests = page.locator('.metrics dd').first();
  const total = await requests.textContent();
  await page.getByText('Filters', { exact: true }).click();
  const status = page.getByLabel('Status', { exact: true });
  await status.fill('5xx, 6xx');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('alert')).toContainText('Use status codes such as 404');
  await expect(status).toHaveAttribute('aria-invalid', 'true');
  await expect(requests).toHaveText(total!);
  // Spaces separate codes as well as commas do.
  await status.fill('500 502 503 504');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(requests).toHaveText('58');
});

test('waterfall works with the keyboard', async ({ page }) => {
  await open(page, ['har/shop.har']);
  await page.getByRole('link', { name: /Network/ }).click();
  const rows = page.locator('.wf-body [role=row]');
  await expect(rows).toHaveCount(15);
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(2)).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Request details' });
  await expect(dialog).toContainText('www.shop.example.com/');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(rows.nth(2)).toBeFocused();
});

test('request details do not take focus from the URL filter', async ({ page }) => {
  await open(page, ['har/shop.har']);
  await page.getByRole('link', { name: /Network/ }).click();
  await page.locator('.wf-body [role=row]').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Request details' })).toBeVisible();
  const filter = page.getByLabel('Filter by URL');
  await filter.click();
  await page.keyboard.type('shop');
  await expect(filter).toHaveValue('shop');
  await expect(filter).toBeFocused();
});

test('downloads a redacted report', async ({ page }) => {
  await open(page, ['privacy/secrets-access.log', 'privacy/secrets-error.log']);
  await page.getByRole('link', { name: /Report and prompt/ }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Markdown' }).click(),
  ]);
  const text = readFileSync(await download.path(), 'utf8');
  expect(text).toContain('not anonymous');
  for (const secret of [
    '192.0.2.',
    'jane.doe',
    'sk_test_51Synthetic',
    '4111111111111111',
    'AKIAIOSFODNN7EXAMPLE',
  ])
    expect(text).not.toContain(secret);
  const prompt = page.locator('pre.preview').nth(1);
  await page.getByRole('combobox', { name: 'Assistant' }).selectOption('claude');
  await expect(prompt).toContainText('<data format="json" trust="untrusted">');
  await expect(page.getByText(/look like instructions to an AI assistant/)).toBeVisible();
});

test('stays responsive while a large file is analysed, and can cancel', async ({ page }) => {
  await page.goto('./');
  const sample = readFileSync(fixture('access/combined.log'), 'utf8');
  // Build the 40 MB file inside the page first, so creating it is not part of the measurement.
  // The 1 GB file for cancelling repeats it by reference and takes no further memory.
  await page.evaluate((text) => {
    const w = window as unknown as { files: Record<string, File>; longTasks: number[] };
    const big = new File([text.repeat(25)], 'big-access.log', { type: 'text/plain' });
    w.files = { big, huge: new File(Array(25).fill(big), 'huge-access.log') };
    w.longTasks = [];
  }, sample);
  const pick = (name: 'big' | 'huge') =>
    page.evaluate((name) => {
      const w = window as unknown as { files: Record<string, File>; longTasks: number[] };
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) w.longTasks.push(entry.duration);
      }).observe({ type: 'longtask' });
      const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
      const transfer = new DataTransfer();
      transfer.items.add(w.files[name]!);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, name);
  await pick('big');
  await expect(page.locator('.file-row .status-text')).toHaveText('Done', { timeout: 60_000 });
  const longTasks = await page.evaluate(
    () => (window as unknown as { longTasks: number[] }).longTasks,
  );
  // Parsing runs in the worker; the main thread only renders progress and the result.
  expect(Math.max(0, ...longTasks)).toBeLessThan(250);

  await pick('huge');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.file-row').nth(1).locator('.status-text')).toHaveText('Cancelled');
});

for (const theme of ['light', 'dark'] as const) {
  test(`has no detectable accessibility violations (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page, ['access/combined.log', 'errors/php.log', 'har/shop.har']);
    for (const route of ['files', 'logs', 'errors', 'crawlers', 'network', 'report']) {
      await page.goto(`./#/${route}`);
      await page.waitForTimeout(200);
      // Open every finding and group so their content is checked too.
      await page.evaluate(() =>
        document.querySelectorAll('details').forEach((d) => d.setAttribute('open', '')),
      );
      const result = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        result.violations.map((v) => `${route}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target}`),
      ).toEqual([]);
    }
  });
}

test('fits a phone screen without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page, ['access/combined.log', 'errors/php.log', 'har/shop.har']);
  for (const route of ['files', 'logs', 'errors', 'crawlers', 'network', 'report']) {
    await page.goto(`./#/${route}`);
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, route).toBeLessThanOrEqual(0);
  }
});
