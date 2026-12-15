import { formatter, INTL_LOCALE, type Locale, type TimeBasis } from '@nijefila/supportkit-core';

/**
 * Times are UTC instants for logs that record a zone, and wall-clock values stored as if UTC for
 * logs that do not. Both are therefore formatted in UTC; only the label differs.
 */
export function timeFormatter(locale: Locale, basis: TimeBasis | undefined) {
  const floating = basis?.kind === 'floating';
  const full = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'UTC',
    hourCycle: 'h23',
  });
  const short = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    hourCycle: 'h23',
  });
  const day = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const suffix = floating ? '' : ' UTC';
  return {
    floating,
    full: (ms: number) => `${full.format(ms)}${suffix}`,
    short: (ms: number) => short.format(ms),
    day: (ms: number) => day.format(ms),
    suffix,
  };
}

/**
 * A column width in the largest unit that divides it evenly: 13 merged 5-minute buckets are
 * "65 min", never "1.0833333333333333 h".
 */
export function durationLabel(ms: number, locale: Locale): string {
  const n = (value: number) => new Intl.NumberFormat(INTL_LOCALE[locale]).format(value);
  const minutes = Math.round(ms / 60_000);
  if (minutes % 1440 === 0) return `${n(minutes / 1440)} d`;
  if (minutes % 60 === 0) return `${n(minutes / 60)} h`;
  return `${n(minutes)} min`;
}

/** `<input type="datetime-local">` value ↔ milliseconds on the log's clock (always read as UTC). */
export function toInputValue(ms: number | undefined): string {
  if (ms === undefined) return '';
  return new Date(ms).toISOString().slice(0, 16);
}

export function fromInputValue(value: string): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(`${value}:00Z`);
  return Number.isNaN(ms) ? undefined : ms;
}

export { formatter };
