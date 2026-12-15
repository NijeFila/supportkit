/**
 * How a timestamp's instant is known.
 * - `offset`: the record carries a UTC offset (or `Z`, or is an epoch number).
 * - `named`: the record names an IANA zone (PHP writes `Europe/Belgrade`), converted with DST rules.
 * - `floating`: the record has no zone. `ms` encodes the recorded wall-clock time as if it were UTC
 *   so it can be ordered and bucketed, but it is not an instant and must not be shown as UTC.
 * - `assumed`: a floating time converted with a zone the user supplied.
 */
export type ZoneKind = 'offset' | 'named' | 'floating' | 'assumed';

export interface Timestamp {
  ms: number;
  zone: ZoneKind;
  /** Minutes east of UTC, when the instant is known. */
  offset?: number;
}

const MONTHS: Record<string, number> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

export function monthIndex(name: string): number | undefined {
  return MONTHS[name] ?? MONTHS[name.charAt(0).toUpperCase() + name.slice(1, 3).toLowerCase()];
}

/** Date.UTC that refuses out-of-range fields instead of rolling them over (31 Feb → 2 Mar). */
export function strictUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): number | undefined {
  if (
    month < 0 ||
    month > 11 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 60 ||
    Number.isNaN(year + month + day + hour + minute + second + ms)
  ) {
    return undefined;
  }
  const value = Date.UTC(year, month, day, hour, minute, Math.min(second, 59), ms);
  return new Date(value).getUTCDate() === day ? value : undefined;
}

function num(text: string, start: number, length: number): number {
  let value = 0;
  for (let i = start; i < start + length; i++) {
    const digit = text.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return Number.NaN;
    value = value * 10 + digit;
  }
  return value;
}

/** `10/Oct/2000:13:55:36 -0700`, as written by Apache `%t` and nginx `$time_local`. */
// Busy logs write many lines per second, so the same time string arrives repeatedly. Timestamps
// are never mutated after parsing, which makes sharing the last result safe.
let lastClfText = '';
let lastClfResult: Timestamp | undefined;

export function parseClfTime(text: string): Timestamp | undefined {
  if (text === lastClfText) return lastClfResult;
  lastClfText = text;
  lastClfResult = parseClfTimeUncached(text);
  return lastClfResult;
}

function parseClfTimeUncached(text: string): Timestamp | undefined {
  if (text.length < 26 || text.charCodeAt(2) !== 47 || text.charCodeAt(6) !== 47) return undefined;
  const month = monthIndex(text.slice(3, 6));
  if (month === undefined) return undefined;
  const wall = strictUtc(
    num(text, 7, 4),
    month,
    num(text, 0, 2),
    num(text, 12, 2),
    num(text, 15, 2),
    num(text, 18, 2),
  );
  const offset = parseOffset(text.slice(21));
  if (wall === undefined || offset === undefined) return undefined;
  return { ms: wall - offset * 60_000, zone: 'offset', offset };
}

/** Parses `+0130`, `+01:30`, `-07`, `Z`. Returns minutes east of UTC. */
export function parseOffset(text: string): number | undefined {
  if (text === 'Z' || text === 'z') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})?$/.exec(text);
  if (!match) return undefined;
  const hours = Number(match[2]);
  const minutes = Number(match[3] ?? 0);
  if (hours > 14 || minutes > 59) return undefined;
  return (match[1] === '-' ? -1 : 1) * (hours * 60 + minutes);
}

const ISO_LIKE =
  /^(\d{4})[-/](\d{2})[-/](\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?\s?(Z|z|[+-]\d{2}(?::?\d{2})?)?$/;

/**
 * ISO 8601 and the common relatives logging libraries write: space instead of `T`, comma before the
 * fraction, `/` date separators (Go, nginx). Without an offset the result is floating.
 */
export function parseIsoLikeTime(text: string): Timestamp | undefined {
  const m = ISO_LIKE.exec(text);
  if (!m) return undefined;
  const fraction = m[7] ? Math.floor(Number(`0.${m[7]}`) * 1000) : 0;
  const wall = strictUtc(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6]),
    fraction,
  );
  if (wall === undefined) return undefined;
  if (!m[8]) return { ms: wall, zone: 'floating' };
  const offset = parseOffset(m[8]);
  if (offset === undefined) return undefined;
  return { ms: wall - offset * 60_000, zone: 'offset', offset };
}

/** Epoch seconds or milliseconds, as JSON loggers write them. */
export function epochTime(value: number, unit: 's' | 'ms' | 'us' | 'ns'): Timestamp | undefined {
  const factor = { s: 1000, ms: 1, us: 1e-3, ns: 1e-6 }[unit];
  const ms = Math.round(value * factor);
  // Plausibility window keeps numeric ids and durations from being read as dates.
  if (!Number.isFinite(ms) || ms < Date.UTC(1995, 0, 1) || ms > Date.UTC(2100, 0, 1))
    return undefined;
  return { ms, zone: 'offset', offset: 0 };
}

// ---------------------------------------------------------------------------------------------
// IANA zones

const formatters = new Map<string, Intl.DateTimeFormat | null>();
const offsetCache = new Map<string, number>();

function formatterFor(zone: string): Intl.DateTimeFormat | null {
  let formatter = formatters.get(zone);
  if (formatter === undefined) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
    } catch {
      formatter = null;
    }
    formatters.set(zone, formatter);
  }
  return formatter;
}

export function isKnownZone(zone: string): boolean {
  return formatterFor(zone) !== null;
}

/** UTC offset of `zone` at the instant `utcMs`, in minutes. */
export function zoneOffsetAt(zone: string, utcMs: number): number {
  const formatter = formatterFor(zone);
  if (!formatter) throw new RangeError(`Unknown time zone: ${zone}`);
  // Offsets only change on quarter-hour boundaries, so cache per 15 minutes.
  const key = `${zone}|${Math.floor(utcMs / 900_000)}`;
  const cached = offsetCache.get(key);
  if (cached !== undefined) return cached;
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(utcMs)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(
    parts.year!,
    parts.month! - 1,
    parts.day!,
    parts.hour!,
    parts.minute!,
    parts.second!,
  );
  const offset = Math.round((asUtc - (utcMs - (((utcMs % 1000) + 1000) % 1000))) / 60_000);
  if (offsetCache.size > 20_000) offsetCache.clear();
  offsetCache.set(key, offset);
  return offset;
}

const DAY_MS = 86_400_000;
const wallCache = new Map<string, { shift: number; offset: number }>();

/**
 * Converts a wall-clock time in `zone` to an instant. Times inside a DST gap resolve with the
 * offset in force before the gap; ambiguous times in an overlap resolve to the first occurrence.
 */
export function wallClockToUtc(zone: string, wallMs: number): { ms: number; offset: number } {
  // Transitions fall on quarter hours of the wall clock too, so the answer holds for the whole
  // quarter hour and logs with many entries per minute pay for it once.
  const key = `${zone}|${Math.floor(wallMs / 900_000)}`;
  let resolved = wallCache.get(key);
  if (!resolved) {
    resolved = resolveWallClock(zone, wallMs);
    if (wallCache.size > 20_000) wallCache.clear();
    wallCache.set(key, resolved);
  }
  return { ms: wallMs - resolved.shift * 60_000, offset: resolved.offset };
}

function resolveWallClock(zone: string, wallMs: number): { shift: number; offset: number } {
  // A day either side of a transition, the zone is on the offsets that meet at it. An offset fits
  // when the instant it gives has that offset; in an overlap both fit, in a gap neither does.
  const before = zoneOffsetAt(zone, wallMs - DAY_MS);
  const candidates = new Set([
    before,
    zoneOffsetAt(zone, wallMs),
    zoneOffsetAt(zone, wallMs + DAY_MS),
  ]);
  let best: number | undefined;
  for (const offset of candidates) {
    if (zoneOffsetAt(zone, wallMs - offset * 60_000) !== offset) continue;
    // The larger offset gives the earlier instant, which is the first occurrence.
    if (best === undefined || offset > best) best = offset;
  }
  if (best !== undefined) return { shift: best, offset: best };
  return { shift: before, offset: zoneOffsetAt(zone, wallMs - before * 60_000) };
}

/** A wall-clock time with an IANA zone name. Unknown names stay floating. */
export function parseNamedZoneTime(wallMs: number, zone: string): Timestamp | undefined {
  if (!isKnownZone(zone)) return { ms: wallMs, zone: 'floating' };
  const { ms, offset } = wallClockToUtc(zone, wallMs);
  return { ms, zone: 'named', offset };
}

/** A zone the user asked SupportKit to assume for logs that do not record one. */
export type AssumedZone =
  { kind: 'fixed'; offset: number; label: string } | { kind: 'named'; zone: string; label: string };

export function parseAssumedZone(text: string): AssumedZone {
  const trimmed = text.trim();
  if (/^utc$/i.test(trimmed)) return { kind: 'fixed', offset: 0, label: 'UTC' };
  const offset = parseOffset(trimmed);
  if (offset !== undefined) return { kind: 'fixed', offset, label: formatOffset(offset) };
  if (isKnownZone(trimmed)) return { kind: 'named', zone: trimmed, label: trimmed };
  throw new RangeError(
    `"${text}" is not a time zone name (such as Europe/Belgrade) or an offset (such as +01:00).`,
  );
}

export function resolveFloating(ts: Timestamp, assumed: AssumedZone | undefined): Timestamp {
  if (!assumed || ts.zone !== 'floating') return ts;
  if (assumed.kind === 'fixed')
    return { ms: ts.ms - assumed.offset * 60_000, zone: 'assumed', offset: assumed.offset };
  const { ms, offset } = wallClockToUtc(assumed.zone, ts.ms);
  return { ms, zone: 'assumed', offset };
}

export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** Formats a timestamp for display in its own recorded offset, or as wall-clock time if floating. */
export function formatTimestamp(ts: Timestamp, precision: 'minute' | 'second' = 'second'): string {
  const offset = ts.offset ?? 0;
  const local = new Date(ts.ms + (ts.zone === 'floating' ? 0 : offset * 60_000)).toISOString();
  const text = local.slice(0, precision === 'minute' ? 16 : 19).replace('T', ' ');
  return ts.zone === 'floating' ? text : `${text} ${formatOffset(offset)}`;
}

// ---------------------------------------------------------------------------------------------

export type TimeBasisKind = 'explicit' | 'floating' | 'assumed' | 'mixed' | 'none';

export interface TimeBasis {
  /** `explicit`: every timestamp knew its zone. `floating`: none did. `mixed`: both occurred. */
  kind: TimeBasisKind;
  withTime: number;
  withoutTime: number;
  floating: number;
  assumed: number;
  /** Distinct UTC offsets seen (at most 12), e.g. both sides of a DST change. */
  offsets: string[];
  zoneNames: string[];
  assumedZone?: string;
}

/** Collects what is known about the time zones of a dataset, for coverage reporting. */
export class TimeBasisTracker {
  private withTime = 0;
  private withoutTime = 0;
  private floating = 0;
  private assumed = 0;
  private readonly offsets = new Set<number>();
  private readonly zoneNames = new Set<string>();

  constructor(private readonly assumedZone?: string) {}

  add(ts: Timestamp | undefined, zoneName?: string): void {
    if (!ts) {
      this.withoutTime++;
      return;
    }
    this.withTime++;
    if (ts.zone === 'floating') this.floating++;
    else if (ts.zone === 'assumed') this.assumed++;
    if (ts.offset !== undefined && ts.zone !== 'assumed' && this.offsets.size < 12)
      this.offsets.add(ts.offset);
    if (zoneName && this.zoneNames.size < 12) this.zoneNames.add(zoneName);
  }

  summary(): TimeBasis {
    const explicit = this.withTime - this.floating - this.assumed;
    let kind: TimeBasisKind = 'none';
    if (this.withTime > 0) {
      const kinds = [explicit > 0, this.floating > 0, this.assumed > 0].filter(Boolean).length;
      if (kinds > 1) kind = 'mixed';
      else if (explicit > 0) kind = 'explicit';
      else if (this.floating > 0) kind = 'floating';
      else kind = 'assumed';
    }
    return {
      kind,
      withTime: this.withTime,
      withoutTime: this.withoutTime,
      floating: this.floating,
      assumed: this.assumed,
      offsets: [...this.offsets].sort((a, b) => a - b).map(formatOffset),
      zoneNames: [...this.zoneNames].sort(),
      ...(this.assumedZone ? { assumedZone: this.assumedZone } : {}),
    };
  }
}
