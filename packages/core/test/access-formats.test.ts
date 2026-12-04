import { describe, expect, it } from 'vitest';
import { ACCESS_FORMATS, accessFormat, compileAccessPattern, InputError } from '../src/index.js';

const combinedLine =
  '203.0.113.9 - alice [10/Oct/2024:13:55:36 +0200] "GET /shop/item?id=7&ref=mail HTTP/1.1" 200 2326 "https://example.com/start" "Mozilla/5.0 (X11; Linux x86_64) Firefox/131.0"';

describe('built-in access formats', () => {
  it('parses Apache/nginx combined lines', () => {
    const record = accessFormat('combined').parse(combinedLine);
    expect(record).toEqual({
      time: { ms: Date.UTC(2024, 9, 10, 11, 55, 36), zone: 'offset', offset: 120 },
      rawTime: '10/Oct/2024:13:55:36 +0200',
      client: '203.0.113.9',
      user: 'alice',
      method: 'GET',
      target: '/shop/item?id=7&ref=mail',
      protocol: 'HTTP/1.1',
      status: 200,
      bytes: 2326,
      referer: 'https://example.com/start',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/131.0',
    });
  });

  it('parses Common Log Format and treats "-" bytes as zero, as Apache documents', () => {
    const record = accessFormat('common').parse(
      '2001:db8::1 - - [10/Oct/2024:13:55:36 -0700] "HEAD / HTTP/1.0" 304 -',
    );
    expect(record).toMatchObject({ client: '2001:db8::1', method: 'HEAD', status: 304, bytes: 0 });
    expect(record?.user).toBeUndefined();
    // Combined lines start with a CLF line; the rest is reported as unmapped, not dropped silently.
    expect(accessFormat('common').parse(combinedLine)?.extra).toContain('Firefox');
  });

  it('parses the nginx "main" format with X-Forwarded-For', () => {
    const record = accessFormat('nginx-main').parse(
      '10.0.0.5 - - [10/Oct/2024:13:55:36 +0000] "POST /api/login HTTP/2.0" 401 52 "-" "curl/8.5.0" "198.51.100.7, 10.0.0.1"',
    );
    expect(record).toMatchObject({
      status: 401,
      forwardedFor: '198.51.100.7, 10.0.0.1',
      userAgent: 'curl/8.5.0',
    });
    expect(record?.referer).toBeUndefined();
  });

  it('parses Debian vhost_combined lines', () => {
    const record = accessFormat('vhost-combined').parse(`shop.example.com:443 ${combinedLine}`);
    expect(record).toMatchObject({ host: 'shop.example.com', status: 200, client: '203.0.113.9' });
  });

  it('reads labelled timing fields appended to combined lines', () => {
    const record = accessFormat('combined').parse(
      `${combinedLine} rt=0.245 uct="0.001" uht="0.240" urt="0.240"`,
    );
    expect(record?.durationMs).toBe(245);
    expect(record?.upstreamMs).toBe(240);
    expect(record?.extra).toBeUndefined();
  });

  it('keeps unlabelled trailing fields as unmapped instead of guessing their meaning', () => {
    const record = accessFormat('combined').parse(`${combinedLine} 0.245`);
    expect(record?.durationMs).toBeUndefined();
    expect(record?.extra).toBe('0.245');
  });

  it('unescapes quoted fields written by Apache and nginx', () => {
    const record = accessFormat('combined').parse(
      '198.51.100.2 - - [10/Oct/2024:13:55:36 +0000] "GET /a HTTP/1.1" 200 1 "-" "say \\"hi\\" \\x22there\\x22"',
    );
    expect(record?.userAgent).toBe('say "hi" "there"');
  });

  it('marks request lines that are not HTTP requests', () => {
    const record = accessFormat('combined').parse(
      '198.51.100.2 - - [10/Oct/2024:13:55:36 +0000] "\\x16\\x03\\x01\\x02\\x00\\x01" 400 157 "-" "-"',
    );
    expect(record).toMatchObject({ status: 400, malformedRequest: true });
    expect(record?.method).toBeUndefined();
  });

  it('rejects lines with impossible timestamps or statuses', () => {
    expect(
      accessFormat('combined').parse(combinedLine.replace('10/Oct', '32/Oct')),
    ).toBeUndefined();
    expect(
      accessFormat('combined').parse(combinedLine.replace('" 200 ', '" 2000 ')),
    ).toBeUndefined();
  });

  it('lists every built-in format with a stable id', () => {
    expect(ACCESS_FORMATS.map((f) => f.id)).toEqual([
      'combined',
      'nginx-main',
      'vhost-combined',
      'common',
    ]);
  });
});

describe('custom access patterns', () => {
  it('compiles an Apache LogFormat with durations in microseconds', () => {
    const format = compileAccessPattern('%h %l %u %t "%r" %>s %b %D "%{Host}i"');
    const record = format.parse(
      '192.0.2.4 - - [01/Feb/2025:00:00:01 +0100] "GET /x HTTP/1.1" 500 10 1530000 "api.example.com"',
    );
    expect(record).toMatchObject({ status: 500, durationMs: 1530, host: 'api.example.com' });
    expect(format.fields).toContain('durationMs');
  });

  it('compiles an nginx log_format directive copied from a config file', () => {
    const format =
      compileAccessPattern(`log_format timed '$remote_addr - $remote_user [$time_local] '
        '"$request" $status $body_bytes_sent "$http_referer" '
        '"$http_user_agent" $request_time $upstream_response_time $host';`);
    const record = format.parse(
      '192.0.2.4 - - [01/Feb/2025:00:00:01 +0100] "GET /slow HTTP/1.1" 200 99 "-" "Go-http-client/2.0" 2.500 2.498 www.example.org',
    );
    expect(record).toMatchObject({
      durationMs: 2500,
      upstreamMs: 2498,
      host: 'www.example.org',
      userAgent: 'Go-http-client/2.0',
    });
    expect(format.dialect).toBe('nginx');
  });

  it('supports nginx ISO timestamps, split request fields and multiple upstream timings', () => {
    const format = compileAccessPattern(
      '$time_iso8601 $remote_addr $request_method $request_uri $status $bytes_sent $upstream_response_time',
    );
    const record = format.parse(
      '2025-02-01T00:00:01+01:00 192.0.2.4 GET /a?b=1 502 157 0.100, 30.001',
    );
    expect(record).toMatchObject({
      time: { ms: Date.UTC(2025, 0, 31, 23, 0, 1), zone: 'offset', offset: 60 },
      method: 'GET',
      target: '/a?b=1',
      status: 502,
      upstreamMs: 30101,
    });
  });

  it('supports Apache %{ms}T and an Apache LogFormat directive line', () => {
    const format = compileAccessPattern('LogFormat "%a %t \\"%r\\" %>s %{ms}T" timing');
    expect(
      format.parse('192.0.2.4 [01/Feb/2025:00:00:01 +0000] "GET / HTTP/1.1" 200 12'),
    ).toMatchObject({
      durationMs: 12,
    });
  });

  it('refuses patterns without any recognised field', () => {
    expect(() => compileAccessPattern('hello world')).toThrow(InputError);
  });
});
