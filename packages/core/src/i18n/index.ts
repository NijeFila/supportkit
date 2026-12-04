import { en } from './en.js';
import { sr } from './sr.js';
import { formatter, type Locale } from './format.js';
import type { Catalog, FindingText, Params, RuleText } from './types.js';

const catalogs: Partial<Record<Locale, Catalog>> = { en, sr };

/** Registers a catalogue; used for Serbian and by integrators adding languages. */
export function registerCatalog(locale: Locale, catalog: Catalog): void {
  catalogs[locale] = catalog;
}

export function catalog(locale: Locale): Catalog {
  return catalogs[locale] ?? en;
}

export function ruleText(locale: Locale, id: string, params: Params): RuleText | undefined {
  const fn = catalog(locale).rules[id] ?? en.rules[id];
  return fn?.(params, formatter(locale));
}

/** Text for a finding. Rule-based error findings borrow their title, causes and checks from the rule. */
export function findingText(locale: Locale, id: string, params: Params): FindingText {
  const f = formatter(locale);
  const cat = catalog(locale);
  if (id.startsWith('errors.rule.')) {
    const rule = ruleText(locale, id.slice('errors.rule.'.length), params);
    const observed = (cat.notes['rule-observed'] ?? en.notes['rule-observed']!)(params, f);
    return {
      title: rule?.title ?? id,
      observed,
      causes: rule?.causes ?? [],
      checks: rule?.checks ?? [],
    };
  }
  const fn = cat.findings[id] ?? en.findings[id];
  return fn ? fn(params, f) : { title: id, observed: '' };
}

export function note(locale: Locale, id: string, params: Params = {}): string {
  const fn = catalog(locale).notes[id] ?? en.notes[id];
  return fn ? fn(params, formatter(locale)) : id;
}

export { formatter, INTL_LOCALE, LOCALES, type Formatter, type Locale } from './format.js';
export type { Catalog, FindingText, Params, RuleText } from './types.js';
