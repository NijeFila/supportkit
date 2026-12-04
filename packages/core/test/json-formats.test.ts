import { describe, expect, it } from 'vitest';
import { jsonAccessFormat, jsonEventFormat, parseFieldMapping, InputError } from '../src/index.js';

const caddy = JSON.stringify({
  level: 'info',
  ts: 1709633472.123,
  logger: 'http.log.access.log0',
  msg: 'handled request',
  request: {
    remote_ip: '203.0.113.9',
    client_ip: '203.0.113.9',
    proto: 'HTTP/2.0',
    method: 'GET',
    host: 'example.com',
    uri: '/a?b=1',
    headers: { 'User-Agent': ['Mozilla/5.0'], Referer: ['https://ref.example/'] },
  },
  duration: 0.0123,
  size: 512,
  status: 200,
});

describe('JSON access logs', () => {
  it('reads Caddy access logs with their documented units', () => {
    const format = jsonAccessFormat([caddy])!;
    expect(format.id).toBe('json-access:caddy');
    expect(format.parse(caddy)).toEqual({
      time: { ms: 1709633472123, zone: 'offset', offset: 0 },
      rawTime: '1709633472.123',
      client: '203.0.113.9',
      method: 'GET',
      target: '/a?b=1',
      protocol: 'HTTP/2.0',
      status: 200,
      bytes: 512,
      referer: 'https://ref.example/',
      userAgent: 'Mozilla/5.0',
      host: 'example.com',
      durationMs: 12.3,
    });
  });

  it('reads nginx escape=json logs where every value is a string', () => {
    const line = JSON.stringify({
      time_local: '05/Mar/2024:10:11:12 +0100',
      remote_addr: '203.0.113.9',
      request: 'GET /x HTTP/1.1',
      status: '404',
      body_bytes_sent: '0',
      request_time: '0.004',
      http_referer: '',
      http_user_agent: 'curl/8.5.0',
    });
    const record = jsonAccessFormat([line])!.parse(line);
    expect(record).toMatchObject({
      status: 404,
      bytes: 0,
      durationMs: 4,
      method: 'GET',
      target: '/x',
      userAgent: 'curl/8.5.0',
    });
    expect(record?.time).toEqual({
      ms: Date.UTC(2024, 2, 5, 9, 11, 12),
      zone: 'offset',
      offset: 60,
    });
    expect(record?.referer).toBeUndefined();
  });

  it('reads Traefik access logs with nanosecond durations', () => {
    const line = JSON.stringify({
      ClientHost: '203.0.113.9',
      DownstreamStatus: 502,
      Duration: 30_000_000_000,
      RequestMethod: 'GET',
      RequestPath: '/api',
      RequestHost: 'example.com',
      RequestProtocol: 'HTTP/1.1',
      DownstreamContentSize: 11,
      StartUTC: '2024-03-05T10:11:12.123Z',
      'request_User-Agent': 'curl/8',
    });
    const format = jsonAccessFormat([line])!;
    expect(format.id).toBe('json-access:traefik');
    expect(format.parse(line)).toMatchObject({
      status: 502,
      durationMs: 30000,
      host: 'example.com',
      userAgent: 'curl/8',
    });
  });

  it('does not guess the unit of an undocumented duration field', () => {
    const line = JSON.stringify({
      time: '2024-03-05T10:11:12Z',
      status: 200,
      path: '/',
      duration: 12,
    });
    const format = jsonAccessFormat([line])!;
    expect(format.parse(line)?.durationMs).toBeUndefined();
    expect(format.notes).toContain('ambiguous-duration:duration');
    const mapped = jsonAccessFormat([line], parseFieldMapping(['duration=duration:ms']))!;
    expect(mapped.parse(line)?.durationMs).toBe(12);
  });

  it('declines samples that are not access-shaped', () => {
    expect(jsonAccessFormat([JSON.stringify({ level: 'error', msg: 'x' })])).toBeUndefined();
    expect(jsonAccessFormat(['not json'])).toBeUndefined();
  });
});

describe('JSON application logs', () => {
  it('reads pino/bunyan numeric levels and error stacks', () => {
    const line = JSON.stringify({
      level: 50,
      time: 1709633472000,
      name: 'api',
      msg: 'db down',
      err: {
        type: 'Error',
        message: 'connect ECONNREFUSED 127.0.0.1:5432',
        stack: 'Error: connect ECONNREFUSED\n    at TCPConnectWrap.afterConnect',
      },
    });
    expect(jsonEventFormat([line])!.parse(line)).toEqual({
      time: { ms: 1709633472000, zone: 'offset', offset: 0 },
      rawTime: '1709633472000',
      level: 'error',
      levelLabel: '50',
      source: 'api',
      message: 'db down',
      exception: 'Error',
      detail: ['Error: connect ECONNREFUSED', '    at TCPConnectWrap.afterConnect'],
    });
  });

  it('reads flattened Elastic Common Schema keys', () => {
    const line = JSON.stringify({
      '@timestamp': '2024-03-05T10:11:12.000Z',
      'log.level': 'error',
      message: 'Request failed',
      'error.type': 'TimeoutError',
      'service.name': 'checkout',
    });
    expect(jsonEventFormat([line])!.parse(line)).toMatchObject({
      level: 'error',
      exception: 'TimeoutError',
      source: 'checkout',
    });
  });

  it('reads journald exports', () => {
    const line = JSON.stringify({
      __REALTIME_TIMESTAMP: '1709633472123456',
      PRIORITY: '3',
      SYSLOG_IDENTIFIER: 'php-fpm',
      MESSAGE: 'child 12 exited on signal 11 (SIGSEGV)',
    });
    expect(jsonEventFormat([line])!.parse(line)).toMatchObject({
      time: { ms: 1709633472123 },
      level: 'error',
      source: 'php-fpm',
      message: 'child 12 exited on signal 11 (SIGSEGV)',
    });
  });

  it('uses the error message when an entry has no message of its own', () => {
    const line = JSON.stringify({
      timestamp: '2024-03-05 10:11:12',
      level: 'ERROR',
      error: { message: 'boom' },
    });
    const record = jsonEventFormat([line])!.parse(line);
    expect(record).toMatchObject({ message: 'boom', time: { zone: 'floating' } });
  });
});

describe('field mappings', () => {
  it('accepts friendly names and validates units', () => {
    expect(parseFieldMapping(['ua=agent', 'duration=t:us', 'status=resp.code'])).toEqual({
      userAgent: { path: 'agent' },
      durationMs: { path: 't', unit: 'us' },
      status: { path: 'resp.code' },
    });
    expect(() => parseFieldMapping(['duration=t:hours'])).toThrow(InputError);
    expect(() => parseFieldMapping(['colour=x'])).toThrow(InputError);
  });
});
