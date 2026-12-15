import { describe, expect, it } from 'vitest';
import {
  analyzeErrorLog,
  fingerprint,
  matchRule,
  DIAGNOSTIC_RULES,
  type EventRecord,
} from '../src/index.js';

const rec = (message: string, extra: Partial<EventRecord> = {}): EventRecord => ({
  level: 'error',
  message,
  ...extra,
});

describe('fingerprint', () => {
  it('groups messages that differ only in variable values', () => {
    const a = fingerprint(
      rec(
        'PHP Fatal error: Allowed memory size of 134217728 bytes exhausted (tried to allocate 20480 bytes)',
      ),
    );
    const b = fingerprint(
      rec(
        'PHP Fatal error: Allowed memory size of 134217728 bytes exhausted (tried to allocate 4096 bytes)',
      ),
    );
    expect(a.key).toBe(b.key);
    expect(
      fingerprint(rec('Session 550e8400-e29b-41d4-a716-446655440000 expired for 203.0.113.9'))
        .template,
    ).toBe('Session <uuid> expired for <ip>');
    expect(fingerprint(rec('Order 9876543 failed at 0x7ffe3a2b')).template).toBe(
      'Order <n> failed at <hex>',
    );
  });

  it('keeps distinctions that matter: error codes, file and line, level and exception class', () => {
    expect(fingerprint(rec('SQLSTATE[HY000] [2002] Connection refused')).key).not.toBe(
      fingerprint(rec('SQLSTATE[HY000] [1045] Access denied for user')).key,
    );
    expect(fingerprint(rec('Undefined variable $x', { file: '/a.php', line: 3 })).key).not.toBe(
      fingerprint(rec('Undefined variable $x', { file: '/a.php', line: 9 })).key,
    );
    expect(fingerprint(rec('boom', { level: 'warning' })).key).not.toBe(
      fingerprint(rec('boom', { level: 'fatal' })).key,
    );
    expect(fingerprint(rec('Uncaught: x', { exception: 'TypeError' })).key).not.toBe(
      fingerprint(rec('Uncaught: x', { exception: 'ValueError' })).key,
    );
  });

  it('drops trailing Monolog context so request-specific JSON does not split groups', () => {
    expect(fingerprint(rec('Payment failed {"order":123,"user":"a@b.c"} []')).template).toBe(
      'Payment failed',
    );
  });
});

describe('diagnostic rules', () => {
  it('match documented patterns and extract parameters', () => {
    expect(
      matchRule(
        rec('Allowed memory size of 134217728 bytes exhausted (tried to allocate 20480 bytes)', {
          source: 'php',
        }),
      ),
    ).toEqual({
      id: 'php.memory-exhausted',
      params: { limitBytes: 134217728 },
    });
    expect(
      matchRule(
        rec(
          'upstream timed out (110: Connection timed out) while reading response header from upstream',
          { source: 'nginx' },
        ),
      )?.id,
    ).toBe('nginx.upstream-timeout');
    expect(
      matchRule(
        rec('[pool www] server reached pm.max_children setting (5), consider raising it', {
          source: 'php-fpm',
          level: 'warning',
        }),
      ),
    ).toEqual({
      id: 'php-fpm.max-children',
      params: { maxChildren: 5, pool: 'www' },
    });
    expect(matchRule(rec('SQLSTATE[HY000] [2002] Connection refused (SQL: select 1)'))?.id).toBe(
      'db.connection-refused',
    );
    expect(matchRule(rec('write() failed (28: No space left on device)'))?.id).toBe(
      'system.disk-full',
    );
    expect(
      matchRule(
        rec(
          'Request exceeded the limit of 10 internal redirects due to probable configuration error.',
          { code: 'AH00124' },
        ),
      )?.id,
    ).toBe('apache.redirect-loop');
    expect(matchRule(rec('something unremarkable happened'))).toBeUndefined();
  });

  it('never executes or evaluates log content', () => {
    // A message that looks like shell or code is just text to the rules.
    expect(matchRule(rec('$(rm -rf /) `reboot` <script>alert(1)</script>'))).toBeUndefined();
  });

  it('have unique ids', () => {
    const ids = DIAGNOSTIC_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('analyzeErrorLog', () => {
  const lines: string[] = [];
  for (let minute = 0; minute < 120; minute++) {
    const t = `2024/03/05 ${String(10 + Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00`;
    lines.push(
      `${t} [warn] 10#10: *${minute} an upstream response is buffered to a temporary file /var/cache/nginx/fastcgi_temp/1/0${minute}, client: 198.51.100.${minute % 9}, server: example.com, request: "GET /report?id=${minute} HTTP/1.1", host: "example.com"`,
    );
    if (minute >= 60 && minute < 66) {
      for (let i = 0; i < 12; i++) {
        lines.push(
          `${t} [error] 10#10: *9${i} upstream timed out (110: Connection timed out) while reading response header from upstream, client: 203.0.113.${i}, server: example.com, request: "POST /checkout HTTP/1.1", upstream: "fastcgi://unix:/run/php/php8.3-fpm.sock:", host: "example.com"`,
        );
      }
    }
  }
  const text = lines.join('\n');

  it('groups entries, counts levels and keeps bounded samples', async () => {
    const result = await analyzeErrorLog(text);
    expect(result.summary.entries).toBe(120 + 72);
    expect(result.summary.levels).toMatchObject({ warning: 120, error: 72 });
    const timeout = result.groups.find((g) => g.rule?.id === 'nginx.upstream-timeout')!;
    expect(timeout).toMatchObject({ count: 72, level: 'error', source: 'nginx' });
    expect(timeout.samples.length).toBeLessThanOrEqual(3);
    expect(timeout.requests[0]).toEqual({ key: 'POST /checkout', count: 72 });
    expect(timeout.firstSeen).toEqual({ ms: Date.UTC(2024, 2, 5, 11, 0), zone: 'floating' });
    const buffered = result.groups.find((g) =>
      g.template.startsWith('an upstream response is buffered'),
    )!;
    expect(buffered.count).toBe(120);
  });

  it('finds error bursts and the groups behind them', async () => {
    const result = await analyzeErrorLog(text);
    expect(result.incidents).toHaveLength(1);
    expect(result.incidents[0]).toMatchObject({ from: Date.UTC(2024, 2, 5, 11, 0), count: 72 });
    expect(result.incidents[0]!.groups[0]).toMatchObject({ count: 72 });
    const ids = result.findings.map((f) => f.id);
    expect(ids).toContain('errors.rule.nginx.upstream-timeout');
    expect(ids).toContain('errors.spike');
  });

  it('keeps bursts hours apart separate in a sparse month-long log', async () => {
    const at = (day: number, time: string) =>
      `[${String(day).padStart(2, '0')}-Mar-2026 ${time} UTC]`;
    const lines: string[] = [];
    for (let day = 1; day <= 30; day++)
      lines.push(`${at(day, '03:00:00')} PHP Fatal error:  Job failed in /a.php on line 1`);
    for (const time of ['14:00:00', '22:00:00'])
      for (let i = 0; i < 30; i++)
        lines.push(`${at(10, time)} PHP Fatal error:  Disk full in /b.php on line 2`);
    lines.sort();
    const result = await analyzeErrorLog(lines.join('\n'));
    expect(result.incidents.map((i) => [new Date(i.from).toISOString(), i.count])).toEqual([
      [expect.stringMatching(/^2026-03-10T1[34]:/), 30],
      [expect.stringMatching(/^2026-03-10T2[12]:/), 30],
    ]);
  });

  it('lists groups that only appear in the later of two windows', async () => {
    const result = await analyzeErrorLog(text, {
      windows: [
        { label: 'before', to: Date.UTC(2024, 2, 5, 11, 0) },
        { label: 'after', from: Date.UTC(2024, 2, 5, 11, 0) },
      ],
    });
    expect(result.comparison?.newGroups.map((g) => g.id)).toEqual([
      result.groups.find((g) => g.rule?.id === 'nginx.upstream-timeout')!.id,
    ]);
  });

  it('filters by level and time', async () => {
    const result = await analyzeErrorLog(text, { filter: { levels: ['error', 'fatal'] } });
    expect(result.summary.entries).toBe(72);
    expect(result.filteredOut).toBe(120);
  });

  it('refuses access logs', async () => {
    await expect(
      analyzeErrorLog('192.0.2.1 - - [05/Mar/2024:10:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "x"'),
    ).rejects.toMatchObject({
      code: 'unsupported-format',
    });
  });
});
