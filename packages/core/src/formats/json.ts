import { InputError } from '../errors.js';
import { epochTime, parseClfTime, parseIsoLikeTime, type Timestamp } from '../time/timestamp.js';
import { applyRequestLine, parseUpstreamSeconds } from './access-pattern.js';
import { normalizeLevel } from './events.js';
import type {
  AccessField,
  AccessFormat,
  AccessRecord,
  EventFormat,
  EventRecord,
  Level,
} from './types.js';

/**
 * Newline-delimited JSON logs. JSON has no fixed schema, so each file is matched against known
 * logger profiles (Caddy, Traefik, Elastic Common Schema, pino-http, nginx `escape=json`) and the
 * key paths are fixed from a sample before the stream is parsed. Duration units come only from a
 * profile's documentation or an explicit mapping; a bare `duration` key is never assigned a unit.
 */

type DurationUnit = 's' | 'ms' | 'us' | 'ns';
type Candidate = string | { path: string; unit: DurationUnit };

export interface FieldMappingEntry {
  path: string;
  unit?: DurationUnit;
}
export type JsonFieldMapping = Partial<
  Record<AccessField | 'level' | 'message', FieldMappingEntry>
>;

const FIELD_ALIASES: Record<string, AccessField | 'level' | 'message'> = {
  time: 'time',
  timestamp: 'time',
  ip: 'client',
  client: 'client',
  user: 'user',
  method: 'method',
  path: 'target',
  url: 'target',
  uri: 'target',
  target: 'target',
  protocol: 'protocol',
  status: 'status',
  bytes: 'bytes',
  size: 'bytes',
  referer: 'referer',
  referrer: 'referer',
  ua: 'userAgent',
  useragent: 'userAgent',
  'user-agent': 'userAgent',
  host: 'host',
  duration: 'durationMs',
  durationms: 'durationMs',
  upstream: 'upstreamMs',
  upstreamms: 'upstreamMs',
  xff: 'forwardedFor',
  forwardedfor: 'forwardedFor',
  level: 'level',
  message: 'message',
  msg: 'message',
};

/** Parses `field=path[:unit]` entries, e.g. `duration=timing.total:ms`. */
export function parseFieldMapping(entries: readonly string[]): JsonFieldMapping {
  const mapping: JsonFieldMapping = {};
  for (const entry of entries) {
    const m = /^([\w-]+)=([^:]+)(?::(s|ms|us|ns))?$/.exec(entry.trim());
    const field = m ? FIELD_ALIASES[m[1]!.toLowerCase()] : undefined;
    if (!m || !field) {
      const unit = /:(\w+)$/.exec(entry)?.[1];
      throw new InputError(
        'invalid-option',
        unit && !['s', 'ms', 'us', 'ns'].includes(unit)
          ? `Unknown unit "${unit}" in "${entry}". Use s, ms, us or ns.`
          : `Cannot read field mapping "${entry}". Expected field=path, e.g. duration=timing.total:ms.`,
      );
    }
    mapping[field] = m[3] ? { path: m[2]!, unit: m[3] as DurationUnit } : { path: m[2]! };
  }
  return mapping;
}

// ---------------------------------------------------------------------------------------------

function lookup(obj: unknown, path: string): unknown {
  if (obj === null || typeof obj !== 'object') return undefined;
  const record = obj as Record<string, unknown>;
  if (path in record) return record[path];
  // Flattened and nested keys mix freely ("http.response.status_code" vs http → response → …).
  let dot = path.indexOf('.');
  while (dot !== -1) {
    const head = path.slice(0, dot);
    if (head in record) {
      const found = lookup(record[head], path.slice(dot + 1));
      if (found !== undefined) return found;
    }
    dot = path.indexOf('.', dot + 1);
  }
  // Header maps differ in case between loggers (User-Agent vs user-agent).
  if (!path.includes('.')) {
    const lower = path.toLowerCase();
    for (const key in record) if (key.toLowerCase() === lower) return record[key];
  }
  return undefined;
}

function scalar(value: unknown): string | number | undefined {
  if (Array.isArray(value)) value = value[0];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return undefined;
}

function nonEmpty(value: unknown): string | undefined {
  const v = scalar(value);
  if (v === undefined) return undefined;
  const text = String(v);
  return text === '' || text === '-' ? undefined : text;
}

function numeric(value: unknown): number | undefined {
  const v = scalar(value);
  if (v === undefined || v === '' || v === '-') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** Epoch numbers are told apart by magnitude; the plausible-date window makes the ranges disjoint. */
export function jsonTime(value: unknown): Timestamp | undefined {
  const v = scalar(value);
  if (v === undefined) return undefined;
  const n = typeof v === 'number' ? v : /^\d+(\.\d+)?$/.test(v) ? Number(v) : Number.NaN;
  if (Number.isFinite(n)) {
    const unit: DurationUnit = n > 1e17 ? 'ns' : n > 1e14 ? 'us' : n > 1e11 ? 'ms' : 's';
    return epochTime(n, unit);
  }
  const text = String(v);
  const parsed = parseIsoLikeTime(text) ?? parseClfTime(text);
  if (parsed) return parsed;
  // RFC 1123 dates carry "GMT"; Date.parse is only trusted when the zone is explicit.
  if (/\b(GMT|UTC)$|[+-]\d{4}$/.test(text)) {
    const ms = Date.parse(text);
    if (Number.isFinite(ms)) return { ms, zone: 'offset', offset: 0 };
  }
  return undefined;
}

function toMs(value: unknown, unit: DurationUnit): number | undefined {
  const v = scalar(value);
  if (v === undefined) return undefined;
  const seconds =
    typeof v === 'string' && /[,:]/.test(v)
      ? (parseUpstreamSeconds(v) ?? Number.NaN) / 1000
      : Number.NaN;
  const n = Number.isFinite(seconds) ? seconds : numeric(v);
  if (n === undefined || !Number.isFinite(n) || n < 0) return undefined;
  const ms = Number.isFinite(seconds) ? n * 1000 : n * { s: 1000, ms: 1, us: 1e-3, ns: 1e-6 }[unit];
  return Math.round(ms * 1000) / 1000;
}

// ---------------------------------------------------------------------------------------------

type AccessPaths = Partial<Record<AccessField | 'request', Candidate[]>>;

interface Profile {
  id: string;
  label: string;
  matches(obj: Record<string, unknown>): boolean;
  paths: AccessPaths;
}

const GENERIC: AccessPaths = {
  time: [
    'time_local',
    'time_iso8601',
    '@timestamp',
    'timestamp',
    'time',
    'ts',
    'date',
    'datetime',
    'start_time',
    'msec',
  ],
  status: [
    'status',
    'status_code',
    'statusCode',
    'response_code',
    'http.response.status_code',
    'response.status',
    'res.statusCode',
  ],
  method: ['request_method', 'method', 'http.request.method', 'req.method', 'request.method'],
  target: [
    'request_uri',
    'uri',
    'url',
    'path',
    'request_path',
    'url.original',
    'url.path',
    'req.url',
    'request.uri',
  ],
  request: ['request'],
  client: [
    'remote_addr',
    'client_ip',
    'clientip',
    'client_addr',
    'ip',
    'client.ip',
    'source.ip',
    'remoteAddress',
    'realip_remote_addr',
  ],
  userAgent: ['http_user_agent', 'user_agent', 'userAgent', 'user_agent.original', 'agent'],
  referer: ['http_referer', 'referer', 'referrer', 'http.request.referrer'],
  bytes: ['body_bytes_sent', 'bytes_sent', 'bytes', 'response_size', 'http.response.body.bytes'],
  host: ['host', 'http_host', 'server_name', 'vhost'],
  protocol: ['server_protocol', 'protocol', 'http.version'],
  forwardedFor: ['http_x_forwarded_for', 'x_forwarded_for'],
  user: ['remote_user'],
  durationMs: [
    { path: 'request_time', unit: 's' },
    { path: 'duration_ms', unit: 'ms' },
    { path: 'response_time_ms', unit: 'ms' },
    { path: 'request_duration_ms', unit: 'ms' },
    { path: 'elapsed_ms', unit: 'ms' },
    { path: 'latency_ms', unit: 'ms' },
    { path: 'duration_seconds', unit: 's' },
    { path: 'event.duration', unit: 'ns' },
  ],
  upstreamMs: [{ path: 'upstream_response_time', unit: 's' }],
};

const PROFILES: Profile[] = [
  {
    id: 'caddy',
    label: 'Caddy access log',
    matches: (o) =>
      typeof o.logger === 'string' &&
      o.logger.startsWith('http.log.access') &&
      typeof o.request === 'object',
    paths: {
      time: ['ts'],
      status: ['status'],
      method: ['request.method'],
      target: ['request.uri'],
      client: ['request.client_ip', 'request.remote_ip'],
      userAgent: ['request.headers.User-Agent'],
      referer: ['request.headers.Referer'],
      bytes: ['size'],
      host: ['request.host'],
      protocol: ['request.proto'],
      // Caddy documents `duration` in seconds.
      durationMs: [{ path: 'duration', unit: 's' }],
    },
  },
  {
    id: 'traefik',
    label: 'Traefik access log',
    matches: (o) => 'DownstreamStatus' in o || ('RequestMethod' in o && 'RequestPath' in o),
    paths: {
      time: ['StartUTC', 'StartLocal', 'time'],
      status: ['DownstreamStatus', 'OriginStatus'],
      method: ['RequestMethod'],
      target: ['RequestPath'],
      client: ['ClientHost', 'ClientAddr'],
      userAgent: ['request_User-Agent'],
      referer: ['request_Referer'],
      bytes: ['DownstreamContentSize'],
      host: ['RequestHost'],
      protocol: ['RequestProtocol'],
      // Traefik writes Go time.Duration values: nanoseconds.
      durationMs: [{ path: 'Duration', unit: 'ns' }],
    },
  },
  {
    id: 'pino-http',
    label: 'pino-http request log',
    matches: (o) => typeof o.req === 'object' && typeof o.res === 'object' && 'responseTime' in o,
    paths: {
      time: ['time'],
      status: ['res.statusCode'],
      method: ['req.method'],
      target: ['req.url'],
      client: ['req.remoteAddress'],
      userAgent: ['req.headers.user-agent'],
      referer: ['req.headers.referer'],
      host: ['req.headers.host'],
      durationMs: [{ path: 'responseTime', unit: 'ms' }],
    },
  },
  {
    id: 'ecs',
    label: 'Elastic Common Schema',
    matches: (o) =>
      '@timestamp' in o &&
      (lookup(o, 'http.response.status_code') !== undefined ||
        lookup(o, 'ecs.version') !== undefined),
    paths: {
      time: ['@timestamp'],
      status: ['http.response.status_code'],
      method: ['http.request.method'],
      target: ['url.original', 'url.path'],
      client: ['client.ip', 'source.ip'],
      userAgent: ['user_agent.original'],
      referer: ['http.request.referrer'],
      bytes: ['http.response.body.bytes'],
      host: ['url.domain'],
      protocol: ['http.version'],
      durationMs: [{ path: 'event.duration', unit: 'ns' }],
    },
  },
];

const AMBIGUOUS_DURATIONS = [
  'duration',
  'latency',
  'elapsed',
  'response_time',
  'responseTime',
  'took',
  'time_taken',
];

function parseSample(lines: readonly string[]): Record<string, unknown>[] {
  const objects: Record<string, unknown>[] = [];
  for (const line of lines) {
    const text = line.trim();
    if (!text.startsWith('{')) continue;
    try {
      const value: unknown = JSON.parse(text);
      if (value && typeof value === 'object' && !Array.isArray(value))
        objects.push(value as Record<string, unknown>);
    } catch {
      // Malformed lines are counted later; the sample only needs well-formed ones.
    }
  }
  return objects;
}

function resolve(
  candidates: Candidate[] | undefined,
  sample: Record<string, unknown>[],
): FieldMappingEntry | undefined {
  for (const c of candidates ?? []) {
    const entry = typeof c === 'string' ? { path: c } : c;
    if (sample.some((o) => scalar(lookup(o, entry.path)) !== undefined)) return entry;
  }
  return undefined;
}

function isAccessShaped(o: Record<string, unknown>, paths: AccessPaths): boolean {
  const status = numeric(lookup(o, String(resolveAny(paths.status, o))));
  const hasTarget =
    resolveAny(paths.target, o) !== undefined || typeof lookup(o, 'request') === 'string';
  return status !== undefined && status >= 100 && status <= 599 && hasTarget;
}

function resolveAny(
  candidates: Candidate[] | undefined,
  o: Record<string, unknown>,
): string | undefined {
  for (const c of candidates ?? []) {
    const path = typeof c === 'string' ? c : c.path;
    if (scalar(lookup(o, path)) !== undefined) return path;
  }
  return undefined;
}

/**
 * Builds a JSON access-log parser fitted to `sample`, or returns undefined when most sample lines
 * are not HTTP requests (no status code and path).
 */
export function jsonAccessFormat(
  sample: readonly string[],
  mapping: JsonFieldMapping = {},
): AccessFormat | undefined {
  const objects = parseSample(sample);
  if (!objects.length) return undefined;
  const profile = PROFILES.find(
    (p) => objects.filter((o) => p.matches(o)).length / objects.length >= 0.8,
  );
  const paths: AccessPaths = profile ? { ...GENERIC, ...profile.paths } : GENERIC;
  const shaped = objects.filter((o) => isAccessShaped(o, paths)).length;
  if (shaped / objects.length < 0.8 && !mapping.status) return undefined;

  const fields = new Map<AccessField | 'request', FieldMappingEntry>();
  for (const key of Object.keys(paths) as (AccessField | 'request')[]) {
    const entry = resolve(paths[key], objects);
    if (entry) fields.set(key, entry);
  }
  for (const [key, entry] of Object.entries(mapping)) {
    if (key !== 'level' && key !== 'message' && entry) fields.set(key as AccessField, entry);
  }
  const notes: string[] = [];
  if (!fields.has('durationMs')) {
    const ambiguous = AMBIGUOUS_DURATIONS.find((k) =>
      objects.some((o) => numeric(o[k]) !== undefined),
    );
    if (ambiguous) notes.push(`ambiguous-duration:${ambiguous}`);
  }
  const get = (key: AccessField | 'request', o: Record<string, unknown>) => {
    const entry = fields.get(key);
    return entry ? lookup(o, entry.path) : undefined;
  };

  return {
    kind: 'access',
    id: `json-access:${profile?.id ?? 'generic'}`,
    label: profile ? profile.label : 'JSON access log',
    dialect: 'json',
    fields: [...fields.keys()].map((k) => (k === 'request' ? 'target' : k)),
    specificity: 40,
    notes,
    parse(line: string): AccessRecord | undefined {
      if (line.charCodeAt(0) !== 123 && !line.trimStart().startsWith('{')) return undefined;
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return undefined;
      }
      if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
      const record: AccessRecord = {};
      const rawTime = get('time', o);
      if (rawTime !== undefined) {
        const time = jsonTime(rawTime);
        if (!time) return undefined;
        record.time = time;
        record.rawTime = String(scalar(rawTime));
      }
      const client = nonEmpty(get('client', o));
      if (client) record.client = client;
      const user = nonEmpty(get('user', o));
      if (user) record.user = user;
      const method = nonEmpty(get('method', o));
      if (method) record.method = method.toUpperCase();
      const target = nonEmpty(get('target', o));
      if (target) record.target = target;
      else {
        const request = nonEmpty(get('request', o));
        if (request) applyRequestLine(record, request);
      }
      const protocol = nonEmpty(get('protocol', o));
      if (protocol) record.protocol = protocol;
      const status = numeric(get('status', o));
      if (status !== undefined) {
        if (status < 100 || status > 599) return undefined;
        record.status = status;
      }
      const bytes = numeric(get('bytes', o));
      if (bytes !== undefined) record.bytes = bytes;
      const referer = nonEmpty(get('referer', o));
      if (referer) record.referer = referer;
      const userAgent = nonEmpty(get('userAgent', o));
      if (userAgent) record.userAgent = userAgent;
      const host = nonEmpty(get('host', o));
      if (host) record.host = host;
      const forwardedFor = nonEmpty(get('forwardedFor', o));
      if (forwardedFor) record.forwardedFor = forwardedFor;
      for (const key of ['durationMs', 'upstreamMs'] as const) {
        const entry = fields.get(key);
        if (!entry) continue;
        const ms = toMs(lookup(o, entry.path), entry.unit ?? 'ms');
        if (ms !== undefined) record[key] = ms;
      }
      return record;
    },
  };
}

// ---------------------------------------------------------------------------------------------

const EVENT_PATHS = {
  time: [
    '@timestamp',
    'timestamp',
    'time',
    'ts',
    'date',
    'datetime',
    't',
    '__REALTIME_TIMESTAMP',
    'eventTime',
    'asctime',
  ],
  level: [
    'level',
    'log.level',
    'severity',
    'lvl',
    'levelname',
    'loglevel',
    'level_name',
    'severity_text',
    'SeverityText',
    'PRIORITY',
  ],
  message: ['message', 'msg', '@message', 'MESSAGE', 'event', 'text', 'body', 'Body', 'log'],
  errorMessage: [
    'err.message',
    'error.message',
    'exception.message',
    'context.exception.message',
    'error',
  ],
  exception: [
    'err.type',
    'err.name',
    'error.type',
    'error.kind',
    'error.name',
    'exception.class',
    'exception.type',
    'exc_type',
    'context.exception.class',
    'error_class',
  ],
  stack: [
    'err.stack',
    'error.stack',
    'error.stack_trace',
    'stack_trace',
    'stack',
    'exception.stacktrace',
    'exception.trace',
    'exc_info',
    'context.exception.trace',
  ],
  source: [
    'logger',
    'log.logger',
    'logger_name',
    'name',
    'channel',
    'SYSLOG_IDENTIFIER',
    'service.name',
    'service',
    'component',
  ],
  file: ['context.exception.file', 'file', 'log.origin.file.name'],
  line: ['context.exception.line', 'line', 'log.origin.file.line'],
};

function levelFrom(value: unknown, path: string): { level: Level; label: string } | undefined {
  const v = scalar(value);
  if (v === undefined) return undefined;
  const label = String(v);
  const n = typeof v === 'number' ? v : /^\d+$/.test(label) ? Number(label) : Number.NaN;
  if (Number.isFinite(n)) {
    // journald/syslog priorities are 0–7; pino/bunyan levels are 10–60.
    if (path === 'PRIORITY' || n <= 7) {
      const syslog: Level[] = [
        'fatal',
        'fatal',
        'fatal',
        'error',
        'warning',
        'notice',
        'info',
        'debug',
      ];
      return { level: syslog[n] ?? 'unknown', label };
    }
    const pino: Record<number, Level> = {
      10: 'debug',
      20: 'debug',
      30: 'info',
      40: 'warning',
      50: 'error',
      60: 'fatal',
    };
    return { level: pino[n] ?? 'unknown', label };
  }
  return { level: normalizeLevel(label), label };
}

export function jsonEventFormat(
  sample: readonly string[],
  mapping: JsonFieldMapping = {},
): EventFormat | undefined {
  const objects = parseSample(sample);
  if (!objects.length) return undefined;
  const pick = (key: keyof typeof EVENT_PATHS) => resolve(EVENT_PATHS[key], objects)?.path;
  const paths = {
    time: mapping.time?.path ?? pick('time'),
    level: mapping.level?.path ?? pick('level'),
    message: mapping.message?.path ?? pick('message'),
    errorMessage: pick('errorMessage'),
    exception: pick('exception'),
    stack: pick('stack'),
    source: pick('source'),
    file: pick('file'),
    line: pick('line'),
  };
  if (!paths.message && !paths.errorMessage && !paths.level) return undefined;

  return {
    kind: 'events',
    id: 'json-events',
    label: 'JSON application log',
    specificity: 35,
    parse(line: string): EventRecord | undefined {
      if (!line.trimStart().startsWith('{')) return undefined;
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return undefined;
      }
      if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
      const record: EventRecord = { level: 'unknown', message: '' };
      if (paths.time) {
        const raw = lookup(o, paths.time);
        const time = jsonTime(raw);
        if (time) {
          record.time = time;
          record.rawTime = String(scalar(raw));
        }
      }
      if (paths.level) {
        const level = levelFrom(lookup(o, paths.level), paths.level);
        if (level) {
          record.level = level.level;
          record.levelLabel = level.label;
        }
      }
      const source = paths.source ? nonEmpty(lookup(o, paths.source)) : undefined;
      if (source) record.source = source;
      const message = paths.message ? scalar(lookup(o, paths.message)) : undefined;
      const errorMessage = paths.errorMessage ? scalar(lookup(o, paths.errorMessage)) : undefined;
      record.message = String(message ?? errorMessage ?? '');
      const exception = paths.exception ? nonEmpty(lookup(o, paths.exception)) : undefined;
      if (exception) record.exception = exception;
      const stack = paths.stack ? lookup(o, paths.stack) : undefined;
      const stackLines =
        typeof stack === 'string'
          ? stack.split('\n')
          : Array.isArray(stack)
            ? stack.map(String)
            : undefined;
      if (stackLines?.length) record.detail = stackLines.slice(0, 200);
      const file = paths.file ? nonEmpty(lookup(o, paths.file)) : undefined;
      const lineNo = paths.line ? numeric(lookup(o, paths.line)) : undefined;
      if (file && lineNo !== undefined) {
        record.file = file;
        record.line = lineNo;
      }
      return record;
    },
  };
}
