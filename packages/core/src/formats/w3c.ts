import { parseIsoLikeTime } from '../time/timestamp.js';
import type { AccessField, AccessFormat, AccessRecord } from './types.js';

/**
 * W3C extended log files, as written by IIS and Amazon CloudFront. The file names its own columns
 * in a `#Fields:` directive, so the parser is fitted to the directive in the detection sample, as
 * JSON formats are fitted to their keys. Directive lines further down are comments and skipped;
 * lines with a different number of columns (after a restart with other fields) are invalid.
 *
 * Times are UTC, as the format prescribes. `time-taken` is in seconds by the W3C definition and in
 * CloudFront, but in milliseconds in IIS, which is recognised by its #Software line or its own
 * fields. `sc-bytes` counts the response headers as well as the body.
 */

type Profile = 'iis' | 'cloudfront' | 'generic';
type Setter = (record: AccessRecord, value: string) => boolean;

const LABELS: Record<Profile, string> = {
  iis: 'IIS (W3C extended)',
  cloudfront: 'Amazon CloudFront (W3C extended)',
  generic: 'W3C extended log',
};

const IIS_FIELDS = new Set(['s-sitename', 's-computername', 'sc-substatus', 'sc-win32-status']);

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function setterFor(name: string, profile: Profile): { setter: Setter; field?: AccessField } {
  const text =
    (field: 'client' | 'user' | 'referer' | 'host' | 'protocol' | 'forwardedFor') =>
    (r: AccessRecord, v: string) => {
      r[field] = v;
      return true;
    };
  switch (name) {
    case 'c-ip':
      return { field: 'client', setter: text('client') };
    case 'cs-username':
      return { field: 'user', setter: text('user') };
    case 'cs-method':
      return { field: 'method', setter: (r, v) => ((r.method = v.toUpperCase()), true) };
    case 'cs-uri':
      return { field: 'target', setter: (r, v) => ((r.target = v), true) };
    case 'cs-uri-stem':
      return { field: 'target', setter: (r, v) => ((r.target = v + (r.target ?? '')), true) };
    case 'cs-uri-query':
      return { setter: (r, v) => ((r.target = `${r.target ?? ''}?${v}`), true) };
    case 'sc-status':
      return {
        field: 'status',
        setter: (r, v) => {
          // CloudFront writes 000 when the viewer left before a response: no status, not an error.
          if (v === '000') return true;
          const status = Number(v);
          if (!/^\d{3}$/.test(v) || status < 100 || status > 599) return false;
          r.status = status;
          return true;
        },
      };
    case 'sc-bytes':
      return {
        field: 'bytes',
        setter: (r, v) => {
          const bytes = Number(v);
          if (!Number.isFinite(bytes)) return false;
          r.bytes = bytes;
          return true;
        },
      };
    case 'cs(user-agent)':
      return {
        field: 'userAgent',
        // IIS writes spaces as "+", CloudFront percent-encodes the whole value.
        setter: (r, v) => (
          (r.userAgent = profile === 'cloudfront' ? decode(v) : v.replace(/\+/g, ' ')),
          true
        ),
      };
    case 'cs(referer)':
      return { field: 'referer', setter: text('referer') };
    case 'cs(host)':
    case 'cs-host':
    case 'x-host-header':
      return { field: 'host', setter: text('host') };
    case 'cs-version':
    case 'cs-protocol-version':
      return { field: 'protocol', setter: text('protocol') };
    case 'cs(x-forwarded-for)':
    case 'x-forwarded-for':
      return { field: 'forwardedFor', setter: text('forwardedFor') };
    case 'time-taken': {
      const scale = profile === 'iis' ? 1 : 1000;
      return {
        field: 'durationMs',
        setter: (r, v) => {
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0) return false;
          r.durationMs = Math.round(n * scale * 1000) / 1000;
          return true;
        },
      };
    }
    default:
      return { setter: () => true };
  }
}

/** The column names of a `#Fields:` directive, lower-cased, or undefined for any other line. */
export function w3cFieldNames(line: string): string[] | undefined {
  const directive = /^#Fields:\s*(.+)$/i.exec(line.trim());
  return directive?.[1]!
    .trim()
    .split(/\s+/)
    .map((name) => name.toLowerCase());
}

/** Builds a parser from the `#Fields:` directive in `sample`, or undefined when there is none. */
export function w3cAccessFormat(sample: readonly string[]): AccessFormat | undefined {
  const names = sample.map(w3cFieldNames).find(Boolean);
  if (!names) return undefined;
  const profile: Profile = names.some((n) => n.startsWith('x-edge-'))
    ? 'cloudfront'
    : names.some((n) => IIS_FIELDS.has(n)) ||
        sample.some((line) => /^#Software:.*Internet Information Services/i.test(line))
      ? 'iis'
      : 'generic';
  // CloudFront logs the distribution's own domain in cs(Host) and the name the visitor used in
  // x-host-header; the visitor's name is the useful one.
  const skipped = names.includes('x-host-header') ? new Set(['cs(host)']) : new Set<string>();
  const date = names.indexOf('date');
  const time = names.indexOf('time');
  const fields = new Set<AccessField>(date !== -1 && time !== -1 ? ['time'] : []);
  const setters = names.map((name, i) => {
    if (i === date || i === time || skipped.has(name)) return undefined;
    const { setter, field } = setterFor(name, profile);
    if (field) fields.add(field);
    return setter;
  });
  // The query only makes sense after the stem, whatever order the columns come in.
  const stem = names.indexOf('cs-uri-stem');
  const query = names.indexOf('cs-uri-query');
  const order = names.map((_, i) => i);
  if (stem !== -1 && query !== -1 && query < stem) [order[stem], order[query]] = [query, stem];

  return {
    kind: 'access',
    id: `w3c:${profile}`,
    label: LABELS[profile],
    fields: [...fields],
    specificity: 40,
    notes: names.includes('sc-bytes') ? ['bytes-include-headers'] : [],
    parse(line: string): AccessRecord | undefined {
      const values = line.includes('\t') ? line.split('\t') : line.trimEnd().split(' ');
      if (values.length !== names.length) return undefined;
      const record: AccessRecord = {};
      if (date !== -1 && time !== -1) {
        const raw = `${values[date]} ${values[time]}`;
        const ts = parseIsoLikeTime(`${values[date]}T${values[time]}Z`);
        if (!ts) return undefined;
        record.time = ts;
        record.rawTime = raw;
      }
      for (const i of order) {
        const setter = setters[i];
        const value = values[i]!;
        if (!setter || value === '-' || value === '') continue;
        if (!setter(record, value)) return undefined;
      }
      return record;
    },
  };
}
