import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalog, DIAGNOSTIC_RULES, findingText, formatter, LOCALES } from '../src/index.js';

const SRC = new URL('../src/', import.meta.url);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(join(dir, entry.name))
      : entry.name.endsWith('.ts')
        ? [join(dir, entry.name)]
        : [],
  );
}

/** Finding ids emitted anywhere in the source, found by scanning for `id: '…'` and add('…'). */
function emittedFindingIds(): string[] {
  const ids = new Set<string>();
  for (const file of sourceFiles(SRC.pathname.replace(/^\/([A-Z]:)/, '$1'))) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(
      /(?:id: |add\(\s*)'((?:access|errors|har|correlation)\.[a-z0-9.-]+)'/g,
    ))
      ids.add(m[1]!);
  }
  return [...ids];
}

describe('message catalogues', () => {
  it('have the same keys in every language', () => {
    const en = catalog('en');
    for (const locale of LOCALES) {
      const c = catalog(locale);
      expect(Object.keys(c.findings).sort(), locale).toEqual(Object.keys(en.findings).sort());
      expect(Object.keys(c.rules).sort(), locale).toEqual(Object.keys(en.rules).sort());
      expect(Object.keys(c.notes).sort(), locale).toEqual(Object.keys(en.notes).sort());
      expect(Object.keys(c.labels.report).sort(), locale).toEqual(
        Object.keys(en.labels.report).sort(),
      );
      expect(Object.keys(c.labels.metrics).sort(), locale).toEqual(
        Object.keys(en.labels.metrics).sort(),
      );
    }
  });

  it('cover every finding the analysers can emit and every diagnostic rule', () => {
    const ids = emittedFindingIds();
    expect(ids.length).toBeGreaterThan(30);
    for (const locale of LOCALES) {
      for (const id of ids) expect(catalog(locale).findings[id], `${locale}: ${id}`).toBeDefined();
      for (const rule of DIAGNOSTIC_RULES)
        expect(catalog(locale).rules[rule.id], `${locale}: ${rule.id}`).toBeDefined();
    }
  });

  it('render every message without leftover placeholders', () => {
    const params = {
      count: 3,
      total: 10,
      share: 0.3,
      spikes: 2,
      peak: 9,
      bucketMinutes: 5,
      s502: 1,
      s504: 2,
      p50: 10,
      p95: 900,
      p99: 1500,
      paths: 2,
      crawlers: 1,
      requests: 4,
      a: 0.01,
      b: 0.2,
      labelA: 'A',
      labelB: 'B',
      incidents: 1,
      groups: 2,
      serverErrors: 1,
      clientErrors: 1,
      noResponse: 1,
      maxWait: 700,
      hops: 2,
      totalMs: 300,
      urls: 1,
      bytes: 2048,
      hosts: 1,
      from: 'x',
      to: 'y',
      errors: 5,
    };
    for (const locale of LOCALES) {
      for (const id of Object.keys(catalog(locale).findings)) {
        const text = findingText(locale, id, params);
        expect(`${text.title} ${text.observed}`, `${locale}: ${id}`).not.toMatch(
          /NaN|\$\{|[:(] ?undefined\b|undefined$/,
        );
      }
      for (const rule of DIAGNOSTIC_RULES) {
        const text = findingText(locale, `errors.rule.${rule.id}`, { count: 7, groups: 2 });
        expect(text.title).not.toMatch(/NaN|\(undefined\)|undefined$/);
        expect((text.causes?.length ?? 0) + (text.checks?.length ?? 0)).toBeGreaterThan(0);
      }
    }
  });

  it('use Serbian plural forms', () => {
    const f = formatter('sr');
    const forms = { one: 'zahtev', few: 'zahteva', other: 'zahteva' };
    expect(f.count(1, forms)).toBe('1 zahtev');
    expect(f.count(21, { one: 'putanja', few: 'putanje', other: 'putanja' })).toBe('21 putanja');
    expect(f.count(3, { one: 'putanja', few: 'putanje', other: 'putanja' })).toBe('3 putanje');
    expect(f.n(1234567)).toBe('1.234.567');
  });
});
