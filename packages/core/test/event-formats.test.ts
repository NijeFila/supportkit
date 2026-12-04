import { describe, expect, it } from 'vitest';
import { eventFormat, parsePhpMessage, RecordAssembler } from '../src/index.js';

function assemble(formatId: string, text: string) {
  const assembler = new RecordAssembler(eventFormat(formatId), { maxRecordLines: 50 });
  const records = [];
  for (const line of text.split('\n')) {
    const done = assembler.push(line);
    if (done) records.push(done);
  }
  const last = assembler.flush();
  if (last) records.push(last);
  return { records, stats: assembler.stats };
}

describe('nginx error log', () => {
  it('splits the message from its request context', () => {
    const record = eventFormat('nginx-error').parse(
      '2024/03/05 10:11:12 [error] 1234#1234: *5678 upstream timed out (110: Connection timed out) while reading response header from upstream, client: 203.0.113.9, server: example.com, request: "GET /api/report HTTP/1.1", upstream: "fastcgi://unix:/run/php/php8.3-fpm.sock:", host: "example.com", referrer: "https://example.com/"',
    );
    expect(record).toEqual({
      time: { ms: Date.UTC(2024, 2, 5, 10, 11, 12), zone: 'floating' },
      rawTime: '2024/03/05 10:11:12',
      level: 'error',
      levelLabel: 'error',
      source: 'nginx',
      message:
        'upstream timed out (110: Connection timed out) while reading response header from upstream',
      client: '203.0.113.9',
      request: 'GET /api/report HTTP/1.1',
      upstream: 'fastcgi://unix:/run/php/php8.3-fpm.sock:',
      host: 'example.com',
    });
  });

  it('maps nginx severities and lifts PHP messages passed through FastCGI', () => {
    expect(
      eventFormat('nginx-error').parse('2024/03/05 10:11:12 [crit] 1#1: open() "/x" failed')?.level,
    ).toBe('fatal');
    const php = eventFormat('nginx-error').parse(
      '2024/03/05 10:11:12 [error] 99#99: *1 FastCGI sent in stderr: "PHP message: PHP Fatal error:  Uncaught Error: Call to undefined function mysql_connect() in /var/www/html/db.php:3" while reading response header from upstream, client: 203.0.113.9, server: _, request: "GET / HTTP/1.1"',
    );
    expect(php).toMatchObject({
      level: 'fatal',
      levelLabel: 'PHP Fatal error',
      source: 'php',
      exception: 'Error',
      file: '/var/www/html/db.php',
      line: 3,
      message: 'Uncaught Error: Call to undefined function mysql_connect()',
    });
  });
});

describe('Apache error log', () => {
  it('parses Apache 2.4 entries with module, pid, client and error code', () => {
    const record = eventFormat('apache-error').parse(
      '[Tue Mar 05 10:11:12.123456 2024] [core:error] [pid 1234:tid 140234] [client 203.0.113.9:51234] AH00124: Request exceeded the limit of 10 internal redirects due to probable configuration error., referer: https://example.com/',
    );
    expect(record).toMatchObject({
      time: { ms: Date.UTC(2024, 2, 5, 10, 11, 12, 123), zone: 'floating' },
      level: 'error',
      source: 'apache:core',
      code: 'AH00124',
      client: '203.0.113.9',
      message:
        'Request exceeded the limit of 10 internal redirects due to probable configuration error.',
    });
  });

  it('parses Apache 2.2 entries', () => {
    expect(
      eventFormat('apache-error').parse(
        '[Tue Mar 05 10:11:12 2024] [error] [client 203.0.113.9] File does not exist: /var/www/html/favicon.ico',
      ),
    ).toMatchObject({
      level: 'error',
      client: '203.0.113.9',
      message: 'File does not exist: /var/www/html/favicon.ico',
    });
  });
});

describe('PHP error log', () => {
  it('joins an uncaught exception and its stack trace into one entry', () => {
    const { records } = assemble(
      'php',
      [
        '[05-Mar-2024 10:11:12 UTC] PHP Fatal error:  Uncaught Exception: boom in /var/www/app/src/Job.php:42',
        'Stack trace:',
        '#0 /var/www/app/run.php(10): Job->run()',
        '#1 {main}',
        '  thrown in /var/www/app/src/Job.php on line 42',
        '[05-Mar-2024 10:11:13 Europe/Belgrade] PHP Warning:  Undefined array key "id" in /var/www/app/index.php on line 12',
      ].join('\n'),
    );
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      level: 'fatal',
      exception: 'Exception',
      file: '/var/www/app/src/Job.php',
      line: 42,
      message: 'Uncaught Exception: boom',
      detail: [
        'Stack trace:',
        '#0 /var/www/app/run.php(10): Job->run()',
        '#1 {main}',
        '  thrown in /var/www/app/src/Job.php on line 42',
      ],
      time: { zone: 'named', offset: 0 },
      zoneName: 'UTC',
    });
    expect(records[1]).toMatchObject({
      level: 'warning',
      levelLabel: 'PHP Warning',
      message: 'Undefined array key "id"',
      line: 12,
      time: { ms: Date.UTC(2024, 2, 5, 9, 11, 13), zone: 'named', offset: 60 },
    });
  });

  it('parses PHP-FPM master log entries', () => {
    expect(
      eventFormat('php').parse(
        '[05-Mar-2024 10:11:12] WARNING: [pool www] server reached pm.max_children setting (5), consider raising it',
      ),
    ).toMatchObject({
      level: 'warning',
      source: 'php-fpm',
      message: '[pool www] server reached pm.max_children setting (5), consider raising it',
      time: { zone: 'floating' },
    });
  });

  it('classifies PHP message severities', () => {
    expect(
      parsePhpMessage(
        'PHP Deprecated:  Creation of dynamic property A::$b is deprecated in /a.php on line 3',
      ),
    ).toMatchObject({
      level: 'notice',
      levelLabel: 'PHP Deprecated',
      line: 3,
    });
    expect(
      parsePhpMessage('PHP Parse error:  syntax error, unexpected token "}" in /a.php on line 9')
        ?.level,
    ).toBe('fatal');
    expect(parsePhpMessage('not php')).toBeUndefined();
  });

  it('limits stack traces to maxRecordLines and counts what it dropped', () => {
    const lines = [
      '[05-Mar-2024 10:11:12 UTC] PHP Fatal error:  Uncaught Exception: deep in /a.php:1',
      'Stack trace:',
    ];
    for (let i = 0; i < 120; i++) lines.push(`#${i} /a.php(${i}): f()`);
    const { records } = assemble('php', lines.join('\n'));
    expect(records[0]?.detail).toHaveLength(50);
    expect(records[0]?.droppedLines).toBe(71);
  });

  it('counts orphan continuation lines before the first entry as invalid', () => {
    const { records, stats } = assemble(
      'php',
      '#3 {main}\n[05-Mar-2024 10:11:12 UTC] PHP Notice:  x in /a.php on line 1',
    );
    expect(records).toHaveLength(1);
    expect(stats.invalid).toBe(1);
  });
});

describe('plain-text application logs', () => {
  it('parses Laravel/Monolog entries with their stack traces', () => {
    const { records } = assemble(
      'app-text',
      [
        '[2024-03-05 10:11:12] production.ERROR: SQLSTATE[HY000] [2002] Connection refused (SQL: select * from users) {"exception":"[object] (Illuminate\\\\Database\\\\QueryException(code: 2002))"}',
        '[stacktrace]',
        '#0 /var/www/vendor/laravel/framework/src/Illuminate/Database/Connection.php(760): run()',
        '[2024-03-05 10:11:15] production.INFO: Retried',
      ].join('\n'),
    );
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      level: 'error',
      source: 'production',
      time: { zone: 'floating' },
    });
    expect(records[0]?.detail).toHaveLength(2);
    expect(records[1]?.level).toBe('info');
  });

  it('parses logback, Python, Rails and Go style lines', () => {
    const format = eventFormat('app-text');
    expect(
      format.parse(
        '2024-03-05 10:11:12,345 ERROR [main] com.example.Billing - Payment failed: timeout',
      ),
    ).toMatchObject({
      level: 'error',
      message: '[main] com.example.Billing - Payment failed: timeout',
      time: { ms: Date.UTC(2024, 2, 5, 10, 11, 12, 345), zone: 'floating' },
    });
    expect(
      format.parse('2024-03-05 10:11:12,345 - app.worker - WARNING - Retrying job 42')?.level,
    ).toBe('warning');
    expect(
      format.parse(
        'E, [2024-03-05T10:11:12.123456 #4242] ERROR -- : ActionView::Template::Error (undefined method)',
      ),
    ).toMatchObject({
      level: 'error',
      message: 'ActionView::Template::Error (undefined method)',
    });
    expect(
      format.parse('2024/03/05 10:11:12 http: panic serving 10.0.0.1:1234: runtime error'),
    ).toMatchObject({
      level: 'unknown',
      message: 'http: panic serving 10.0.0.1:1234: runtime error',
    });
    expect(format.parse('2024-03-05T10:11:12.000+01:00 [warn] disk 91% full')?.time).toEqual({
      ms: Date.UTC(2024, 2, 5, 9, 11, 12),
      zone: 'offset',
      offset: 60,
    });
    expect(format.parse('no timestamp here')).toBeUndefined();
  });

  it('treats Java stack frames as continuation lines', () => {
    const { records } = assemble(
      'app-text',
      '2024-03-05 10:11:12,345 ERROR boom\njava.net.SocketTimeoutException: Read timed out\n\tat java.base/java.net.Socket.read(Socket.java:1)',
    );
    expect(records).toHaveLength(1);
    expect(records[0]?.detail).toHaveLength(2);
  });
});
