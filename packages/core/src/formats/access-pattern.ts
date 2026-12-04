import { InputError } from '../errors.js';
import { epochTime, parseClfTime, parseIsoLikeTime, type Timestamp } from '../time/timestamp.js';
import type { AccessField, AccessFormat, AccessRecord } from './types.js';

/**
 * Compiles Apache `LogFormat` and nginx `log_format` patterns into line parsers.
 *
 * Built-in presets go through the same compiler, so a custom pattern behaves exactly like a
 * preset. Unknown directives and variables are matched and ignored rather than rejected: a site
 * that logs `$ssl_protocol` should still get its status codes analysed.
 */

type Kind =
  | 'client'
  | 'ident'
  | 'user'
  | 'time-clf'
  | 'time-iso'
  | 'time-epoch-s'
  | 'time-epoch-ms'
  | 'time-epoch-us'
  | 'time-strftime'
  | 'request'
  | 'method'
  | 'path'
  | 'query'
  | 'target'
  | 'protocol'
  | 'status'
  | 'bytes'
  | 'referer'
  | 'userAgent'
  | 'forwardedFor'
  | 'host'
  | 'duration-us'
  | 'duration-ms'
  | 'duration-s'
  | 'upstream-s'
  | 'ignore';

interface Token {
  kind: Kind;
  /** Display name for error messages, e.g. `%D` or `$request_time`. */
  name: string;
  /** strftime pattern for `%{...}t`. */
  strftime?: string;
}

type Part = { literal: string } | { token: Token };

const NGINX_VARS: Record<string, Kind> = {
  remote_addr: 'client',
  realip_remote_addr: 'client',
  binary_remote_addr: 'ignore',
  remote_user: 'user',
  time_local: 'time-clf',
  time_iso8601: 'time-iso',
  msec: 'time-epoch-s',
  request: 'request',
  request_method: 'method',
  request_uri: 'target',
  uri: 'path',
  document_uri: 'path',
  args: 'query',
  query_string: 'query',
  server_protocol: 'protocol',
  status: 'status',
  body_bytes_sent: 'bytes',
  bytes_sent: 'bytes',
  http_referer: 'referer',
  http_user_agent: 'userAgent',
  http_x_forwarded_for: 'forwardedFor',
  host: 'host',
  http_host: 'host',
  server_name: 'host',
  request_time: 'duration-s',
  upstream_response_time: 'upstream-s',
};

const APACHE_HEADERS: Record<string, Kind> = {
  referer: 'referer',
  'user-agent': 'userAgent',
  'x-forwarded-for': 'forwardedFor',
  host: 'host',
};

function apacheKind(letter: string, arg: string | undefined): Token['kind'] {
  switch (letter) {
    case 'h':
    case 'a':
      return 'client';
    case 'l':
      return 'ident';
    case 'u':
      return 'user';
    case 't':
      if (!arg) return 'time-clf';
      if (arg === 'sec') return 'time-epoch-s';
      if (arg === 'msec') return 'time-epoch-ms';
      if (arg === 'usec') return 'time-epoch-us';
      return /^(begin:|end:)?(msec_frac|usec_frac)$/.test(arg) ? 'ignore' : 'time-strftime';
    case 'r':
      return 'request';
    case 'm':
      return 'method';
    case 'U':
      return 'path';
    case 'q':
      return 'query';
    case 'H':
      return 'protocol';
    case 's':
      return 'status';
    case 'b':
    case 'B':
    case 'O':
      return 'bytes';
    case 'v':
    case 'V':
      return 'host';
    case 'D':
      return 'duration-us';
    case 'T':
      return arg === 'ms' ? 'duration-ms' : arg === 'us' ? 'duration-us' : 'duration-s';
    case 'i':
      return APACHE_HEADERS[(arg ?? '').toLowerCase()] ?? 'ignore';
    default:
      return 'ignore';
  }
}

/** Accepts a bare pattern or a `LogFormat`/`log_format` directive pasted from a config file. */
function unwrapDirective(input: string): string {
  const text = input.trim();
  const apache = /^LogFormat\s+"((?:[^"\\]|\\.)*)"/i.exec(text);
  if (apache) return apache[1]!.replace(/\\(["\\])/g, '$1');
  if (/^log_format\s/i.test(text)) {
    const body = text.replace(/^log_format\s+\S+\s+(?:escape=\S+\s+)?/i, '');
    const segments = [...body.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g)].map(
      (m) => m[1] ?? m[2] ?? '',
    );
    if (segments.length) return segments.join('');
  }
  return text;
}

function tokenize(pattern: string): { parts: Part[]; dialect: 'apache' | 'nginx' } {
  const nginxCount = (pattern.match(/\$\{?[a-z_]/gi) ?? []).length;
  const apacheCount = (pattern.match(/%[<>!\d,{]*[a-zA-Z]/g) ?? []).length;
  const dialect = nginxCount > apacheCount ? 'nginx' : 'apache';
  const parts: Part[] = [];
  let literal = '';
  const flush = () => {
    if (literal) parts.push({ literal });
    literal = '';
  };
  const re =
    dialect === 'nginx'
      ? /\$\{([a-z0-9_]+)\}|\$([a-z0-9_]+)/gi
      : /%%|%[<>]?(?:!?\d+(?:,\d+)*)?(?:\{([^}]*)\})?([a-zA-Z])/g;
  let last = 0;
  for (const m of pattern.matchAll(re)) {
    literal += pattern.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[0] === '%%') {
      literal += '%';
      continue;
    }
    flush();
    if (dialect === 'nginx') {
      const name = (m[1] ?? m[2]!).toLowerCase();
      const kind = NGINX_VARS[name] ?? (name.startsWith('http_') ? 'ignore' : 'ignore');
      parts.push({ token: { kind, name: `$${name}` } });
    } else {
      const kind = apacheKind(m[2]!, m[1]);
      parts.push({
        token: { kind, name: m[0], ...(kind === 'time-strftime' ? { strftime: m[1] } : {}) },
      });
    }
  }
  literal += pattern.slice(last);
  flush();
  return { parts, dialect };
}

const STRFTIME: Record<string, string> = {
  Y: '\\d{4}',
  m: '\\d{2}',
  d: '\\d{2}',
  e: ' ?\\d{1,2}',
  H: '\\d{2}',
  M: '\\d{2}',
  S: '\\d{2}',
  z: '[+-]\\d{4}',
  b: '[A-Za-z]{3}',
  F: '\\d{4}-\\d{2}-\\d{2}',
  T: '\\d{2}:\\d{2}:\\d{2}',
};

function strftimeRegex(format: string, name: string): string {
  return format.replace(/%(.)|[.*+?^${}()|[\]\\]/g, (match, spec: string | undefined) => {
    if (!spec) return `\\${match}`;
    const re = STRFTIME[spec];
    if (!re)
      throw new InputError('invalid-pattern', `Unsupported time format %${spec} in ${name}.`);
    return re;
  });
}

function escapeLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, ' +');
}

const QUOTED = '((?:[^"\\\\]|\\\\.)*)';

function captureFor(
  token: Token,
  quoted: boolean,
  next: string | undefined,
  inBrackets: boolean,
): string {
  if (token.kind === 'time-clf') {
    const clf = '(\\d{2}/[A-Za-z]{3}/\\d{4}:\\d{2}:\\d{2}:\\d{2} [+-]\\d{4})';
    return token.name === '%t' ? `\\[${clf}\\]` : clf;
  }
  if (quoted) return QUOTED;
  const stop = next && !/^\s/.test(next) ? escapeClass(next[0]!) : '';
  const word = `([^\\s${stop}]+)`;
  switch (token.kind) {
    case 'time-iso':
      return '(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:?\\d{2}))';
    case 'time-epoch-s':
      return '(\\d{9,11}(?:\\.\\d+)?)';
    case 'time-epoch-ms':
    case 'time-epoch-us':
      return '(\\d{12,17})';
    case 'time-strftime':
      return inBrackets ? '([^\\]]+)' : `(${strftimeRegex(token.strftime ?? '', token.name)})`;
    case 'status':
      return '(\\d{3}|-)';
    case 'bytes':
    case 'duration-us':
    case 'duration-ms':
      return '(\\d+|-)';
    case 'duration-s':
      return '(\\d+(?:\\.\\d+)?|-)';
    case 'upstream-s':
      return '((?:\\d+(?:\\.\\d+)?|-)(?: ?[,:] ?(?:\\d+(?:\\.\\d+)?|-))*)';
    case 'path':
      return `([^\\s?${stop}]*)`;
    case 'query':
      return `(\\?[^\\s${stop}]*|)`;
    case 'request':
      return '(.*?)';
    default:
      return word;
  }
}

function escapeClass(ch: string): string {
  return /[\]\\^-]/.test(ch) ? `\\${ch}` : ch;
}

export function unescapeLogValue(value: string): string {
  if (!value.includes('\\')) return value;
  return value.replace(
    /\\x([0-9a-fA-F]{2})|\\(.)/g,
    (_, hex: string | undefined, ch: string | undefined) =>
      hex
        ? String.fromCharCode(parseInt(hex, 16))
        : ch === 'n'
          ? '\n'
          : ch === 't'
            ? '\t'
            : (ch ?? ''),
  );
}

const REQUEST_LINE = /^([A-Za-z][A-Za-z0-9_-]{0,31}) (\S+)(?: (HTTP\/\d(?:\.\d)?))?$/;

export function applyRequestLine(record: AccessRecord, line: string): void {
  const m = REQUEST_LINE.exec(line);
  if (!m) {
    record.malformedRequest = true;
    return;
  }
  record.method = m[1]!.toUpperCase();
  record.target = m[2]!;
  if (m[3]) record.protocol = m[3];
}

function dash(value: string): string | undefined {
  return value === '-' || value === '' ? undefined : value;
}

/** Sum of comma/colon separated timings, as nginx writes for retried or redirected upstreams. */
export function parseUpstreamSeconds(value: string): number | undefined {
  let total = 0;
  let any = false;
  for (const part of value.split(/\s*[,:]\s*/)) {
    const n = Number(part);
    if (part !== '-' && part !== '' && Number.isFinite(n)) {
      total += n;
      any = true;
    }
  }
  return any ? Math.round(total * 1000 * 1000) / 1000 : undefined;
}

function parseAnyTime(text: string): Timestamp | undefined {
  return (
    parseClfTime(text) ??
    parseIsoLikeTime(text) ??
    parseIsoLikeTime(text.replace(/ ([+-]\d{4})$/, '$1'))
  );
}

type Setter = (record: AccessRecord, value: string) => boolean;

/** Returns false when a value makes the whole line invalid (bad time, impossible status). */
function setterFor(kind: Kind): { setter: Setter; field?: AccessField } {
  const time = (
    parse: (v: string) => Timestamp | undefined,
  ): { setter: Setter; field: AccessField } => ({
    field: 'time',
    setter: (r, v) => {
      const t = parse(v);
      if (!t) return false;
      r.time = t;
      r.rawTime = v;
      return true;
    },
  });
  const text = (
    field: AccessField & keyof AccessRecord,
  ): { setter: Setter; field: AccessField } => ({
    field,
    setter: (r, v) => {
      const value = dash(unescapeLogValue(v));
      if (value !== undefined) (r as Record<string, unknown>)[field] = value;
      return true;
    },
  });
  const duration = (scale: number): { setter: Setter; field: AccessField } => ({
    field: 'durationMs',
    setter: (r, v) => {
      if (v !== '-') r.durationMs = Math.round(Number(v) * scale * 1_000_000) / 1000;
      return true;
    },
  });
  switch (kind) {
    case 'client':
      return text('client');
    case 'user':
      return text('user');
    case 'referer':
      return text('referer');
    case 'userAgent':
      return text('userAgent');
    case 'forwardedFor':
      return text('forwardedFor');
    case 'host':
      return text('host');
    case 'method':
      return { field: 'method', setter: (r, v) => ((r.method = v.toUpperCase()), true) };
    case 'protocol':
      return text('protocol');
    case 'target':
      return text('target');
    case 'path':
      return { field: 'target', setter: (r, v) => ((r.target = v + (r.target ?? '')), true) };
    case 'query':
      return {
        setter: (r, v) => {
          if (v && v !== '-') r.target = (r.target ?? '') + (v.startsWith('?') ? v : `?${v}`);
          return true;
        },
      };
    case 'request':
      return {
        field: 'target',
        setter: (r, v) => (applyRequestLine(r, unescapeLogValue(v)), true),
      };
    case 'status':
      return {
        field: 'status',
        setter: (r, v) => {
          if (v === '-') return true;
          const status = Number(v);
          if (status < 100 || status > 599) return false;
          r.status = status;
          return true;
        },
      };
    case 'bytes':
      // Apache documents "-" in %b as "no bytes sent", so it counts as zero.
      return { field: 'bytes', setter: (r, v) => ((r.bytes = v === '-' ? 0 : Number(v)), true) };
    case 'time-clf':
      return time(parseClfTime);
    case 'time-iso':
      return time(parseIsoLikeTime);
    case 'time-strftime':
      return time(parseAnyTime);
    case 'time-epoch-s':
      return time((v) => epochTime(Number(v), 's'));
    case 'time-epoch-ms':
      return time((v) => epochTime(Number(v), 'ms'));
    case 'time-epoch-us':
      return time((v) => epochTime(Number(v), 'us'));
    case 'duration-us':
      return duration(1e-6);
    case 'duration-ms':
      return duration(1e-3);
    case 'duration-s':
      return duration(1);
    case 'upstream-s':
      return {
        field: 'upstreamMs',
        setter: (r, v) => {
          const ms = parseUpstreamSeconds(v);
          if (ms !== undefined) r.upstreamMs = ms;
          return true;
        },
      };
    default:
      return { setter: () => true };
  }
}

const LABELLED_TAIL = /(\w+)=("[^"]*"|\S+)/g;

/** Reads `rt=0.245 urt="0.240"`-style timing suffixes some nginx configurations append. */
function applyTail(record: AccessRecord, tail: string): void {
  let recognised = false;
  for (const m of tail.matchAll(LABELLED_TAIL)) {
    const key = m[1]!.toLowerCase();
    const value = m[2]!.replace(/^"|"$/g, '');
    if (key === 'rt' || key === 'request_time') {
      const ms = parseUpstreamSeconds(value);
      if (ms !== undefined) record.durationMs = ms;
      recognised = true;
    } else if (key === 'urt' || key === 'upstream_response_time') {
      const ms = parseUpstreamSeconds(value);
      if (ms !== undefined) record.upstreamMs = ms;
      recognised = true;
    } else if (key === 'uct' || key === 'uht' || key === 'ua' || key === 'us' || key === 'cs') {
      recognised = true;
    }
  }
  if (!recognised) record.extra = tail;
}

export interface CompileOptions {
  id?: string;
  label?: string;
  /** Accept and inspect trailing text after the pattern (used by the combined presets). */
  allowTail?: boolean;
  specificity?: number;
}

export function compileAccessPattern(input: string, options: CompileOptions = {}): AccessFormat {
  const pattern = unwrapDirective(input);
  const { parts, dialect } = tokenize(pattern);
  let source = '^';
  const setters: Setter[] = [];
  const fields = new Set<AccessField>();
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if ('literal' in part) {
      source += escapeLiteral(part.literal);
      continue;
    }
    const prev = parts[i - 1];
    const next = parts[i + 1];
    const before = prev && 'literal' in prev ? prev.literal : '';
    const after = next && 'literal' in next ? next.literal : undefined;
    const quoted = before.endsWith('"') && (after?.startsWith('"') ?? false);
    const inBrackets = before.endsWith('[') && (after?.startsWith(']') ?? false);
    source += captureFor(part.token, quoted, after, inBrackets);
    const { setter, field } = setterFor(part.token.kind);
    setters.push(setter);
    if (field) fields.add(field);
    if (part.token.kind === 'request')
      ['method', 'protocol'].forEach((f) => fields.add(f as AccessField));
  }
  if (fields.size === 0) {
    throw new InputError(
      'invalid-pattern',
      'The pattern does not contain any field SupportKit understands.',
    );
  }
  const tail = options.allowTail === true;
  const regex = new RegExp(`${source}${tail ? '(?: +(.*))?' : ''}$`);

  return {
    kind: 'access',
    id: options.id ?? 'custom',
    label: options.label ?? 'Custom pattern',
    dialect,
    pattern,
    fields: [...fields],
    specificity: options.specificity ?? fields.size,
    parse(line: string): AccessRecord | undefined {
      const m = regex.exec(line);
      if (!m) return undefined;
      const record: AccessRecord = {};
      for (let i = 0; i < setters.length; i++) {
        if (!setters[i]!(record, m[i + 1]!)) return undefined;
      }
      const rest = tail ? m[setters.length + 1] : undefined;
      if (rest) applyTail(record, rest);
      return record;
    },
  };
}
