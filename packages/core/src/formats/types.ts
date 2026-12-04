import type { Timestamp } from '../time/timestamp.js';

export type AccessField =
  | 'time'
  | 'client'
  | 'user'
  | 'method'
  | 'target'
  | 'protocol'
  | 'status'
  | 'bytes'
  | 'referer'
  | 'userAgent'
  | 'host'
  | 'durationMs'
  | 'upstreamMs'
  | 'forwardedFor';

/** One request from an access log. Fields the format does not record are absent, never guessed. */
export interface AccessRecord {
  time?: Timestamp;
  /** The timestamp exactly as written in the log. */
  rawTime?: string;
  /** IANA zone name, when the log named one. */
  zoneName?: string;
  client?: string;
  user?: string;
  method?: string;
  /** The request target as logged, including any query string. */
  target?: string;
  protocol?: string;
  status?: number;
  /** Response body bytes. */
  bytes?: number;
  referer?: string;
  userAgent?: string;
  host?: string;
  durationMs?: number;
  upstreamMs?: number;
  forwardedFor?: string;
  /** The logged request line was not an HTTP request (TLS on a plain port, scanners, garbage). */
  malformedRequest?: boolean;
  /** Trailing text the format does not describe. Kept only to report that it exists. */
  extra?: string;
}

export interface AccessFormat {
  kind: 'access';
  id: string;
  label: string;
  dialect?: 'apache' | 'nginx' | 'json';
  /** The LogFormat / log_format pattern this parser was compiled from, if any. */
  pattern?: string;
  /** Fields this format can provide. Labelled trailing fields may add durations per record. */
  fields: AccessField[];
  /** Detection prefers more specific formats when several match equally well. */
  specificity: number;
  /** Machine-readable remarks from format setup, e.g. `ambiguous-duration:duration`. */
  notes?: string[];
  parse(line: string): AccessRecord | undefined;
}

export type Level = 'fatal' | 'error' | 'warning' | 'notice' | 'info' | 'debug' | 'unknown';

/** One entry from an error or application log. Multi-line entries carry their extra lines in `detail`. */
export interface EventRecord {
  time?: Timestamp;
  rawTime?: string;
  zoneName?: string;
  level: Level;
  /** The level as written, e.g. `PHP Fatal error`, `crit`, `WARNING`, `50`. */
  levelLabel?: string;
  /** Where the entry came from: `php`, `php-fpm`, `nginx`, `apache`, a logger or channel name. */
  source?: string;
  message: string;
  detail?: string[];
  /** Number of continuation lines dropped because the entry exceeded `maxRecordLines`. */
  droppedLines?: number;
  file?: string;
  line?: number;
  exception?: string;
  /** Server-specific code such as Apache's `AH01630`. */
  code?: string;
  client?: string;
  request?: string;
  upstream?: string;
  host?: string;
  status?: number;
}

export interface EventFormat {
  kind: 'events';
  id: string;
  label: string;
  specificity: number;
  notes?: string[];
  parse(line: string): EventRecord | undefined;
  /** True when a line continues the previous entry (stack traces, wrapped messages). */
  isContinuation?(line: string): boolean;
}

export type LogFormat = AccessFormat | EventFormat;
