export type Locale = 'en' | 'sr';

export const LOCALES: readonly Locale[] = ['en', 'sr'];

/** BCP 47 tags used with Intl. Serbian is written in Latin script throughout SupportKit. */
export const INTL_LOCALE: Record<Locale, string> = { en: 'en-GB', sr: 'sr-Latn-RS' };

export interface Formatter {
  locale: Locale;
  n(value: number, digits?: number): string;
  pct(share: number): string;
  bytes(value: number): string;
  ms(value: number): string;
  /** Picks the plural form; Serbian distinguishes one, few and other. */
  plural(count: number, forms: { one: string; few?: string; other: string }): string;
  /** Count followed by the correctly inflected noun. */
  count(count: number, forms: { one: string; few?: string; other: string }): string;
}

const cache = new Map<Locale, Formatter>();

export function formatter(locale: Locale): Formatter {
  const cached = cache.get(locale);
  if (cached) return cached;
  const tag = INTL_LOCALE[locale];
  const integer = new Intl.NumberFormat(tag, { maximumFractionDigits: 0 });
  const plurals = new Intl.PluralRules(tag);
  const f: Formatter = {
    locale,
    n: (value, digits = 0) =>
      digits === 0
        ? integer.format(value)
        : new Intl.NumberFormat(tag, { maximumFractionDigits: digits }).format(value),
    pct: (share) => {
      const digits = share > 0 && share < 0.001 ? 3 : share < 0.1 ? 1 : 0;
      return new Intl.NumberFormat(tag, {
        style: 'percent',
        maximumFractionDigits: digits,
        minimumFractionDigits: 0,
      }).format(share);
    },
    bytes: (value) => {
      const units = ['B', 'KB', 'MB', 'GB', 'TB'];
      let v = value;
      let i = 0;
      while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
      }
      return `${new Intl.NumberFormat(tag, { maximumFractionDigits: v < 10 && i > 0 ? 1 : 0 }).format(v)} ${units[i]}`;
    },
    ms: (value) => {
      if (value >= 60_000)
        return `${new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }).format(value / 60_000)} min`;
      if (value >= 1000)
        return `${new Intl.NumberFormat(tag, { maximumFractionDigits: 2 }).format(value / 1000)} s`;
      return `${new Intl.NumberFormat(tag, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ms`;
    },
    plural: (count, forms) => {
      const rule = plurals.select(count);
      if (rule === 'one') return forms.one;
      if (rule === 'few' && forms.few) return forms.few;
      return forms.other;
    },
    count: (count, forms) => `${f.n(count)} ${f.plural(count, forms)}`,
  };
  cache.set(locale, f);
  return f;
}
