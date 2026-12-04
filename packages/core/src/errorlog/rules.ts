import type { EventRecord } from '../formats/types.js';

/**
 * Deterministic diagnostic rules. A rule recognises a well-known message and links it to the
 * explanation in the message catalogue (`rules.<id>` in i18n), which separates what the message
 * says, causes that commonly produce it, and what to check. Rules never claim a root cause:
 * they describe a pattern seen in many systems, and the evidence decides.
 *
 * Order matters: the first matching rule wins, so specific rules precede generic ones.
 */
export interface DiagnosticRule {
  id: string;
  /** Matched against the message, the exception class and the server error code. */
  pattern: RegExp;
  /** Restricts the rule to entries from these sources (prefix match, e.g. `apache`). */
  sources?: string[];
  /** Turns regex groups into template parameters. */
  params?: (m: RegExpExecArray) => Record<string, string | number>;
  references?: string[];
}

const PHP_INI = 'https://www.php.net/manual/en/ini.core.php';
const FPM_CONFIG = 'https://www.php.net/manual/en/install.fpm.configuration.php';
const NGINX_CORE = 'https://nginx.org/en/docs/http/ngx_http_core_module.html';
const NGINX_FASTCGI = 'https://nginx.org/en/docs/http/ngx_http_fastcgi_module.html';
const APACHE_ERRORS = 'https://httpd.apache.org/docs/2.4/logs.html#errorlog';

export const DIAGNOSTIC_RULES: readonly DiagnosticRule[] = [
  // PHP
  {
    id: 'php.memory-exhausted',
    pattern: /Allowed memory size of (\d+) bytes exhausted/,
    params: (m) => ({ limitBytes: Number(m[1]) }),
    references: [`${PHP_INI}#ini.memory-limit`],
  },
  {
    id: 'php.max-execution-time',
    pattern: /Maximum execution time of (\d+) seconds? exceeded/,
    params: (m) => ({ seconds: Number(m[1]) }),
    references: ['https://www.php.net/manual/en/info.configuration.php#ini.max-execution-time'],
  },
  {
    id: 'php.undefined-function',
    pattern: /Call to undefined function ([\w\\]+)\(/,
    params: (m) => ({ name: m[1]! }),
  },
  {
    id: 'php.class-not-found',
    pattern: /(?:Class|Interface|Trait|Enum) "?([\w\\]+)"? not found/,
    params: (m) => ({ name: m[1]! }),
    references: ['https://getcomposer.org/doc/01-basic-usage.md#autoloading'],
  },
  { id: 'php.parse-error', pattern: /syntax error, unexpected|^Parse error|PHP Parse error/ },
  {
    id: 'php.type-error',
    pattern: /Uncaught TypeError|Uncaught ArgumentCountError|must be of type \S+, \S+ given/,
  },
  { id: 'php.headers-sent', pattern: /Cannot modify header information - headers already sent/ },
  {
    id: 'php.session',
    pattern:
      /session_start\(\): (?:Failed|open\(.*\) failed)|Session cannot be started|session_write_close\(\): Failed/,
  },
  {
    id: 'php.open-permission',
    pattern: /(?:failed to open stream|Failed to open stream): Permission denied/,
  },
  {
    id: 'php.open-missing',
    pattern:
      /(?:failed to open stream|Failed to open stream): No such file or directory|Failed opening required/,
  },
  {
    id: 'php.undefined-value',
    pattern: /^Undefined (?:array key|index|offset|variable|property)\b/,
  },
  {
    id: 'php-fpm.max-children',
    pattern: /\[pool ([\w.-]+)\] server reached (?:pm\.)?max_children setting \((\d+)\)/,
    sources: ['php-fpm'],
    params: (m) => ({ pool: m[1]!, maxChildren: Number(m[2]) }),
    references: [FPM_CONFIG],
  },
  { id: 'php-fpm.segfault', pattern: /exited on signal 11 \(SIGSEGV/ },
  {
    id: 'php-fpm.request-timeout',
    pattern: /execution timed out \([\d.]+ sec\), terminating/,
    references: [FPM_CONFIG],
  },
  { id: 'php-fpm.slow', pattern: /executing too slow/, references: [FPM_CONFIG] },

  // Databases
  {
    id: 'db.access-denied',
    pattern:
      /SQLSTATE\[HY000\] \[1045\]|Access denied for user '|password authentication failed for user/,
  },
  {
    id: 'db.too-many-connections',
    pattern:
      /\[1040\]|Too many connections|remaining connection slots are reserved|too many clients already/i,
  },
  {
    id: 'db.connection-refused',
    pattern:
      /SQLSTATE\[HY000\] \[2002\]|SQLSTATE\[08006\]|Can't connect to (?:local )?MySQL server|could not connect to server|connect ECONNREFUSED \S+:(?:3306|5432)\b/,
  },
  {
    id: 'db.gone-away',
    pattern:
      /MySQL server has gone away|\[2006\]|Lost connection to MySQL server|\[2013\]|server closed the connection unexpectedly/,
  },
  {
    id: 'db.deadlock',
    pattern: /Deadlock found|\[1213\]|deadlock detected|SQLSTATE\[40001\]|SQLSTATE\[40P01\]/,
  },
  { id: 'db.lock-timeout', pattern: /Lock wait timeout exceeded|\[1205\]/ },
  {
    id: 'db.missing-table',
    pattern: /Base table or view not found|\[1146\]|relation "[^"]+" does not exist|no such table/,
  },
  {
    id: 'db.missing-column',
    pattern: /Unknown column '[^']+'|\[1054\]|column "[^"]+" does not exist|no such column/,
  },

  // nginx
  {
    id: 'nginx.upstream-timeout',
    pattern: /upstream timed out \(110: /,
    sources: ['nginx', 'php'],
    references: [NGINX_FASTCGI],
  },
  {
    id: 'nginx.upstream-unavailable',
    pattern: /connect\(\) to unix:\S+ failed \(11: Resource temporarily unavailable\)/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.upstream-socket-missing',
    pattern: /connect\(\) to unix:\S+ failed \(2: No such file or directory\)/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.upstream-refused',
    pattern: /connect\(\) failed \(111: Connection refused\) while connecting to upstream/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.upstream-closed',
    pattern: /upstream prematurely closed (?:FastCGI stdout|connection)/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.upstream-reset',
    pattern: /\(104: Connection reset by peer\) while reading response header from upstream/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.no-live-upstreams',
    pattern: /no live upstreams while connecting to upstream/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.body-too-large',
    pattern: /client intended to send too large body: (\d+) bytes/,
    sources: ['nginx'],
    params: (m) => ({ bytes: Number(m[1]) }),
    references: [`${NGINX_CORE}#client_max_body_size`],
  },
  {
    id: 'nginx.header-too-big',
    pattern: /upstream sent too big header/,
    sources: ['nginx'],
    references: [`${NGINX_FASTCGI}#fastcgi_buffer_size`],
  },
  { id: 'nginx.primary-script-unknown', pattern: /Primary script unknown/, sources: ['nginx'] },
  {
    id: 'nginx.rate-limited',
    pattern: /limiting (?:requests, excess:|connections by zone)/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.worker-connections',
    pattern: /worker_connections are not enough/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.directory-forbidden',
    pattern: /directory index of "[^"]+" is forbidden/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.file-missing',
    pattern: /open\(\) "[^"]+" failed \(2: No such file or directory\)/,
    sources: ['nginx'],
  },
  {
    id: 'nginx.ssl-handshake',
    pattern:
      /SSL_do_handshake\(\) failed|peer closed connection in SSL handshake|SSL_read\(\) failed/,
    sources: ['nginx'],
  },

  // Apache
  {
    id: 'apache.redirect-loop',
    pattern: /AH00124|Request exceeded the limit of \d+ internal redirects/,
    references: [APACHE_ERRORS],
  },
  {
    id: 'apache.max-request-workers',
    pattern: /AH00161|server reached MaxRequestWorkers/,
    references: ['https://httpd.apache.org/docs/2.4/mod/mpm_common.html#maxrequestworkers'],
  },
  { id: 'apache.denied', pattern: /AH01630|AH01797|client denied by server configuration/ },
  { id: 'apache.script-headers', pattern: /End of script output before headers|AH01215/ },
  {
    id: 'apache.htaccess',
    pattern: /\.htaccess: Invalid command|Invalid command '[^']+', perhaps misspelled/,
  },
  { id: 'apache.modsecurity', pattern: /ModSecurity: Access denied/ },
  {
    id: 'apache.proxy-connect',
    pattern:
      /AH01079|AH00957|AH01114|failed to make connection to backend|attempt to connect to \S+ failed/,
  },
  { id: 'apache.timeout', pattern: /AH01075|The timeout specified has expired/ },
  {
    id: 'apache.file-missing',
    pattern: /AH00128|File does not exist:|script '[^']+' not found or unable to stat/,
  },

  // Frameworks and services
  {
    id: 'laravel.storage-permission',
    pattern: /The stream or file "[^"]*storage[^"]*" could not be opened/,
  },
  { id: 'laravel.app-key', pattern: /No application encryption key has been specified/ },
  {
    id: 'app.csrf',
    pattern: /TokenMismatchException|CSRF token mismatch|CSRF verification failed/,
  },
  { id: 'wordpress.db', pattern: /WordPress database error/ },
  {
    id: 'mail.smtp',
    pattern:
      /Expected response code "?(?:250|220|354)"?|Failed to authenticate on SMTP|Connection could not be established with host .*smtp|SMTP (?:connect|Error)/i,
  },
  {
    id: 'redis.connection',
    pattern:
      /(?:Redis|redis).{0,40}(?:Connection refused|connection timed out|went away)|NOAUTH Authentication required|ECONNREFUSED \S+:6379\b/,
  },

  // System
  { id: 'system.disk-full', pattern: /No space left on device|\bENOSPC\b|\(28: No space/ },
  {
    id: 'system.out-of-memory',
    pattern:
      /Out of memory|Cannot allocate memory|\bENOMEM\b|JavaScript heap out of memory|OutOfMemoryError/,
  },
  {
    id: 'system.open-files',
    pattern: /Too many open files|\bEMFILE\b|\(24: Too many open files\)/,
  },
  {
    id: 'net.dns',
    pattern:
      /getaddrinfo (?:ENOTFOUND|EAI_AGAIN)|Could not resolve host|Name or service not known|Temporary failure in name resolution|php_network_getaddresses/,
  },
  {
    id: 'tls.certificate',
    pattern:
      /certificate (?:has )?expired|CERT_HAS_EXPIRED|unable to get local issuer certificate|self[- ]signed certificate|SSL certificate problem/i,
  },
  { id: 'net.connection-refused', pattern: /\bECONNREFUSED\b|Connection refused/ },
  {
    id: 'net.timeout',
    pattern: /\bETIMEDOUT\b|Connection timed out|Read timed out|Operation timed out|cURL error 28/,
  },
];

export interface RuleMatch {
  id: string;
  params: Record<string, string | number>;
}

/** Returns the first rule whose pattern matches the entry. Log text is only ever matched, never run. */
export function matchRule(
  record: EventRecord,
  rules: readonly DiagnosticRule[] = DIAGNOSTIC_RULES,
): RuleMatch | undefined {
  const haystack = [record.code, record.exception, record.message].filter(Boolean).join(' ');
  const source = record.source ?? '';
  for (const rule of rules) {
    if (rule.sources && !rule.sources.some((s) => source.startsWith(s))) continue;
    const m = rule.pattern.exec(haystack);
    if (m) return { id: rule.id, params: rule.params?.(m) ?? {} };
  }
  return undefined;
}

export function ruleById(id: string): DiagnosticRule | undefined {
  return DIAGNOSTIC_RULES.find((r) => r.id === id);
}
