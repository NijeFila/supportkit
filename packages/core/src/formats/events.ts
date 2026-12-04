import {
  monthIndex,
  parseIsoLikeTime,
  parseNamedZoneTime,
  strictUtc,
  type Timestamp,
} from '../time/timestamp.js';
import { unescapeLogValue } from './access-pattern.js';
import type { EventFormat, EventRecord, Level } from './types.js';

// ---------------------------------------------------------------------------------------------
// PHP messages appear on their own (error_log) and embedded in nginx and Apache error logs.

const PHP_MESSAGE =
  /^(?:PHP )?(Fatal error|Parse error|Warning|Notice|Deprecated|Strict Standards|Recoverable fatal error|Catchable fatal error|Core error|Core warning|Compile error|Compile warning|User error|User warning|User notice|User deprecated|Unknown error):\s+(.*)$/s;

const PHP_LEVELS: Record<string, Level> = {
  'Fatal error': 'fatal',
  'Parse error': 'fatal',
  'Core error': 'fatal',
  'Compile error': 'fatal',
  'Recoverable fatal error': 'error',
  'Catchable fatal error': 'error',
  'User error': 'error',
  'Unknown error': 'error',
  Warning: 'warning',
  'Core warning': 'warning',
  'Compile warning': 'warning',
  'User warning': 'warning',
  Notice: 'notice',
  'User notice': 'notice',
  'Strict Standards': 'notice',
  Deprecated: 'notice',
  'User deprecated': 'notice',
};

export interface PhpMessage {
  level: Level;
  levelLabel: string;
  message: string;
  file?: string;
  line?: number;
  exception?: string;
}

/** Parses `PHP Warning:  message in /path/file.php on line 12` and its uncaught-exception form. */
export function parsePhpMessage(text: string): PhpMessage | undefined {
  const m = PHP_MESSAGE.exec(text);
  if (!m) return undefined;
  const kind = m[1]!;
  let message = m[2]!.trim();
  const result: PhpMessage = {
    level: PHP_LEVELS[kind] ?? 'error',
    levelLabel: `PHP ${kind}`,
    message,
  };
  const location = /^(.*?) in (\/\S+?|[A-Za-z]:\\\S+?|\S+\.php)(?:(?: on line |:)(\d+))?$/s.exec(
    message,
  );
  if (location) {
    message = location[1]!.trim();
    result.file = location[2]!;
    if (location[3]) result.line = Number(location[3]);
  }
  const uncaught = /^Uncaught ([A-Za-z_\\][\w\\]*)(?:\(code: -?\d+\))?:/.exec(message);
  if (uncaught) result.exception = uncaught[1]!;
  result.message = message;
  return result;
}

function applyPhp(record: EventRecord, text: string): boolean {
  const php = parsePhpMessage(text);
  if (!php) return false;
  record.level = php.level;
  record.levelLabel = php.levelLabel;
  record.message = php.message;
  record.source = 'php';
  if (php.file) record.file = php.file;
  if (php.line !== undefined) record.line = php.line;
  if (php.exception) record.exception = php.exception;
  return true;
}

// ---------------------------------------------------------------------------------------------

const SYSLOG_LEVELS: Record<string, Level> = {
  emerg: 'fatal',
  alert: 'fatal',
  crit: 'fatal',
  error: 'error',
  err: 'error',
  warn: 'warning',
  warning: 'warning',
  notice: 'notice',
  info: 'info',
  debug: 'debug',
  trace1: 'debug',
  trace2: 'debug',
  trace3: 'debug',
  trace4: 'debug',
  trace5: 'debug',
  trace6: 'debug',
  trace7: 'debug',
  trace8: 'debug',
};

/** Maps the many spellings of log levels to SupportKit's seven. */
export function normalizeLevel(label: string): Level {
  const key = label.toLowerCase();
  const syslog = SYSLOG_LEVELS[key];
  if (syslog) return syslog;
  if (/^(fatal|critical|emergency|panic|severe)$/.test(key))
    return key === 'severe' ? 'error' : 'fatal';
  if (key === 'information' || key === 'informational') return 'info';
  if (key === 'trace' || key === 'verbose' || key === 'fine' || key === 'finer' || key === 'finest')
    return 'debug';
  if (key === 'w' || key === 'warn') return 'warning';
  return 'unknown';
}

// ---------------------------------------------------------------------------------------------
// nginx: 2024/03/05 10:11:12 [error] 1234#1234: *5678 message, client: …, server: …

const NGINX_LINE =
  /^(\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}) \[([a-z]+)\] (\d+)#(\d+): (?:\*\d+ )?(.*)$/s;
const NGINX_CONTEXT =
  /, (client|server|request|subrequest|upstream|host|referrer): ("(?:[^"\\]|\\.)*"|[^,]*)/g;
const NGINX_START = /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} \[/;

function parseNginxError(line: string): EventRecord | undefined {
  const m = NGINX_LINE.exec(line);
  if (!m) return undefined;
  const time = parseIsoLikeTime(m[1]!);
  if (!time) return undefined;
  const label = m[2]!;
  let message = m[5]!;
  const record: EventRecord = {
    time,
    rawTime: m[1]!,
    level: normalizeLevel(label),
    levelLabel: label,
    source: 'nginx',
    message,
  };
  const contextStart = message.search(/, (client|server): /);
  if (contextStart !== -1) {
    const context = message.slice(contextStart);
    message = message.slice(0, contextStart);
    for (const c of context.matchAll(NGINX_CONTEXT)) {
      const value = unescapeLogValue(c[2]!.replace(/^"|"$/g, ''));
      if (c[1] === 'client') record.client = value;
      else if (c[1] === 'request') record.request = value;
      else if (c[1] === 'upstream') record.upstream = value;
      else if (c[1] === 'host') record.host = value;
    }
  }
  record.message = message;
  // "FastCGI sent in stderr: "PHP message: PHP Fatal error: …" while reading response header…"
  const fastcgi = /^FastCGI sent in stderr: "(?:PHP message: )?(.*?)"(?: while .*)?$/s.exec(
    message,
  );
  if (fastcgi) {
    const inner = fastcgi[1]!.split(/(?:"?; |\n)PHP message: /)[0]!;
    if (!applyPhp(record, inner)) record.message = message;
  }
  return record;
}

// ---------------------------------------------------------------------------------------------
// Apache 2.4: [Tue Mar 05 10:11:12.123456 2024] [module:level] [pid N:tid N] [client ip:port] AH00000: message
// Apache 2.2: [Tue Mar 05 10:11:12 2024] [level] [client ip] message

const APACHE_LINE =
  /^\[[A-Z][a-z]{2} ([A-Z][a-z]{2}) {1,2}(\d{1,2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))? (\d{4})\] \[(?:([\w-]+):)?([a-z0-9]+)\] (.*)$/s;
const APACHE_START = /^\[[A-Z][a-z]{2} [A-Z][a-z]{2} {1,2}\d{1,2} \d{2}:\d{2}:\d{2}/;

function parseApacheError(line: string): EventRecord | undefined {
  const m = APACHE_LINE.exec(line);
  if (!m) return undefined;
  const month = monthIndex(m[1]!);
  if (month === undefined) return undefined;
  const ms = m[6] ? Math.floor(Number(`0.${m[6]}`) * 1000) : 0;
  const wall = strictUtc(
    Number(m[7]),
    month,
    Number(m[2]),
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    ms,
  );
  if (wall === undefined) return undefined;
  const label = m[9]!;
  const record: EventRecord = {
    time: { ms: wall, zone: 'floating' },
    rawTime: line.slice(1, line.indexOf(']')),
    level: normalizeLevel(label),
    levelLabel: m[8] ? `${m[8]}:${label}` : label,
    source: m[8] ? `apache:${m[8]}` : 'apache',
    message: '',
  };
  let rest = m[10]!;
  for (;;) {
    const bracket = /^\[(pid|client|remote) ([^\]]*)\] /.exec(rest);
    if (!bracket) break;
    if (bracket[1] === 'client')
      record.client = bracket[2]!.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    rest = rest.slice(bracket[0].length);
  }
  const code = /^(AH\d{5}): /.exec(rest);
  if (code) {
    record.code = code[1]!;
    rest = rest.slice(code[0].length);
  }
  rest = rest.replace(/, referer: \S*$/, '');
  record.message = rest;
  // mod_proxy_fcgi wraps PHP output: Got error 'PHP message: PHP Warning:  …'
  const embedded =
    /(?:Got error '|FastCGI: server .* stderr: )(?:PHP message: )?(PHP [^']*)'?/.exec(rest);
  if (embedded) applyPhp(record, embedded[1]!.split(/\\nPHP message: |\nPHP message: /)[0]!);
  else if (rest.startsWith('PHP ')) applyPhp(record, rest);
  return record;
}

// ---------------------------------------------------------------------------------------------
// PHP error_log: [05-Mar-2024 10:11:12 Europe/Belgrade] PHP Warning:  …
// PHP-FPM:       [05-Mar-2024 10:11:12] WARNING: [pool www] …

const PHP_LINE =
  /^\[(\d{2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?: ([A-Za-z_]+(?:\/[\w+-]+)*))?\] (.*)$/s;
const PHP_START = /^\[\d{2}-[A-Za-z]{3}-\d{4} \d{2}:\d{2}:\d{2}/;
const FPM_MESSAGE = /^(DEBUG|NOTICE|WARNING|ERROR|ALERT|EMERGENCY|SYSTEM): (?:pid \d+, )?(.*)$/s;

function parsePhpLog(line: string): EventRecord | undefined {
  const m = PHP_LINE.exec(line);
  if (!m) return undefined;
  const month = monthIndex(m[2]!);
  if (month === undefined) return undefined;
  const ms = m[7] ? Math.floor(Number(`0.${m[7]}`) * 1000) : 0;
  const wall = strictUtc(
    Number(m[3]),
    month,
    Number(m[1]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6]),
    ms,
  );
  if (wall === undefined) return undefined;
  const zoneName = m[8];
  const time: Timestamp | undefined = zoneName
    ? parseNamedZoneTime(wall, zoneName)
    : { ms: wall, zone: 'floating' };
  const rawTime = line.slice(1, line.indexOf(']'));
  const text = m[9]!;
  const record: EventRecord = { time, rawTime, level: 'unknown', message: text, source: 'php' };
  if (zoneName && time?.zone === 'named') record.zoneName = zoneName;
  if (applyPhp(record, text)) return record;
  const fpm = FPM_MESSAGE.exec(text);
  if (fpm) {
    record.source = 'php-fpm';
    record.levelLabel = fpm[1]!;
    record.level =
      fpm[1] === 'SYSTEM'
        ? 'info'
        : fpm[1] === 'ALERT' || fpm[1] === 'EMERGENCY'
          ? 'fatal'
          : normalizeLevel(fpm[1]!);
    record.message = fpm[2]!;
  }
  return record;
}

// ---------------------------------------------------------------------------------------------
// Timestamped application logs: Monolog/Laravel, Rails, logback/log4j, Python logging, Go.

const MONOLOG =
  /^\[(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[+-]\d{2}:?\d{2}|Z)?)\] ([\w-]+)\.([A-Z]+): (.*)$/s;
const RAILS =
  /^[DIWEFAU], \[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?) #\d+\]\s+([A-Z]+) -- [^:]*: (.*)$/s;
const LEADING_TIME =
  /^\[?(\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:\s?(?:Z|[+-]\d{2}(?::?\d{2})?))?)\]?(?:\s+[-|]\s+|\s+|$)/;
const LEVEL_TOKEN =
  /^(?:[-|:\s]*)(?:\[|<)?(TRACE|DEBUG|INFO|INFORMATION|NOTICE|WARN|WARNING|ERROR|ERR|SEVERE|CRITICAL|CRIT|FATAL|ALERT|EMERG|EMERGENCY|PANIC)(?:\]|>)?(?:[-|:\s]+|$)/i;

function parseAppText(line: string): EventRecord | undefined {
  const monolog = MONOLOG.exec(line);
  if (monolog) {
    const time = parseIsoLikeTime(monolog[1]!.replace('T', ' ')) ?? undefined;
    if (!time) return undefined;
    return {
      time,
      rawTime: monolog[1]!,
      level: normalizeLevel(monolog[3]!),
      levelLabel: monolog[3]!,
      source: monolog[2]!,
      message: monolog[4]!,
    };
  }
  const rails = RAILS.exec(line);
  if (rails) {
    const time = parseIsoLikeTime(rails[1]!);
    if (!time) return undefined;
    return {
      time,
      rawTime: rails[1]!,
      level: normalizeLevel(rails[2]!),
      levelLabel: rails[2]!,
      message: rails[3]!,
    };
  }
  const lead = LEADING_TIME.exec(line);
  if (!lead) return undefined;
  const time = parseIsoLikeTime(lead[1]!);
  if (!time) return undefined;
  let rest = line.slice(lead[0].length);
  // Python's "%(asctime)s - %(name)s - %(levelname)s - %(message)s" puts the logger name first.
  const named = /^([\w.$-]+) - (?=[A-Z]+ - )/.exec(rest);
  const source = named?.[1];
  if (named) rest = rest.slice(named[0].length);
  const level = LEVEL_TOKEN.exec(rest);
  const record: EventRecord = { time, rawTime: lead[1]!, level: 'unknown', message: rest };
  if (level) {
    record.level = normalizeLevel(level[1]!);
    record.levelLabel = level[1]!;
    record.message = rest.slice(level[0].length);
  }
  if (source) record.source = source;
  return record;
}

function startsWithTimestamp(line: string): boolean {
  return MONOLOG.test(line) || RAILS.test(line) || LEADING_TIME.test(line);
}

export const EVENT_FORMATS: readonly EventFormat[] = [
  {
    kind: 'events',
    id: 'nginx-error',
    label: 'nginx error log',
    specificity: 30,
    parse: parseNginxError,
    isContinuation: (line) => !NGINX_START.test(line),
  },
  {
    kind: 'events',
    id: 'apache-error',
    label: 'Apache error log',
    specificity: 30,
    parse: parseApacheError,
    isContinuation: (line) => !APACHE_START.test(line),
  },
  {
    kind: 'events',
    id: 'php',
    label: 'PHP / PHP-FPM error log',
    specificity: 30,
    parse: parsePhpLog,
    isContinuation: (line) => !PHP_START.test(line),
  },
  {
    kind: 'events',
    id: 'app-text',
    label: 'Timestamped application log',
    specificity: 5,
    parse: parseAppText,
    isContinuation: (line) => !startsWithTimestamp(line),
  },
];

export function eventFormat(id: string): EventFormat {
  const format = EVENT_FORMATS.find((f) => f.id === id);
  if (!format) throw new RangeError(`Unknown error-log format: ${id}`);
  return format;
}
