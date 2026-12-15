import { describe, expect, it } from 'vitest';
import {
  analyzeAccessLog,
  buildReport,
  detectFormat,
  openLog,
  w3cAccessFormat,
} from '../src/index.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0';

const iis = [
  '#Software: Microsoft Internet Information Services 10.0',
  '#Version: 1.0',
  '#Date: 2026-03-10 00:00:00',
  '#Fields: date time s-ip cs-method cs-uri-stem cs-uri-query s-port cs-username c-ip cs(User-Agent) cs(Referer) sc-status sc-substatus sc-win32-status time-taken',
  `2026-03-10 00:00:01 192.0.2.10 GET /shop/item id=7&ref=mail 443 - 203.0.113.9 ${UA.replace(/ /g, '+')} https://www.example.com/ 200 0 0 46`,
  '2026-03-10 00:00:02 192.0.2.10 POST /api/orders - 443 alice 198.51.100.4 - - 500 0 64 1204',
];

const cloudfront = [
  '#Version: 1.0',
  '#Fields: date time x-edge-location sc-bytes c-ip cs-method cs(Host) cs-uri-stem sc-status cs(Referer) cs(User-Agent) cs-uri-query cs(Cookie) x-edge-result-type x-edge-request-id x-host-header cs-protocol cs-bytes time-taken x-forwarded-for ssl-protocol ssl-cipher x-edge-response-result-type cs-protocol-version',
  [
    '2026-03-10',
    '10:00:00',
    'FRA56-P1',
    '2390',
    '203.0.113.20',
    'GET',
    'd111111abcdef8.cloudfront.net',
    '/index.html',
    '200',
    '-',
    encodeURIComponent(UA),
    'utm_source=x',
    '-',
    'Hit',
    'SOX4xwn4XV6Q4rgb7XiVGOHms_BGlTAC4KyHmureZmBNrjGdRLiNIQ==',
    'www.example.com',
    'https',
    '120',
    '0.002',
    '-',
    'TLSv1.3',
    'TLS_AES_128_GCM_SHA256',
    'Hit',
    'HTTP/2.0',
  ].join('\t'),
];

describe('W3C extended logs', () => {
  it('detects IIS logs from their #Fields directive and reads milliseconds', () => {
    const detection = detectFormat(iis);
    expect(detection.format.id).toBe('w3c:iis');
    const record = detection.format.kind === 'access' ? detection.format.parse(iis[4]!) : undefined;
    expect(record).toEqual({
      time: { ms: Date.UTC(2026, 2, 10, 0, 0, 1), zone: 'offset', offset: 0 },
      rawTime: '2026-03-10 00:00:01',
      method: 'GET',
      target: '/shop/item?id=7&ref=mail',
      client: '203.0.113.9',
      userAgent: UA,
      referer: 'https://www.example.com/',
      status: 200,
      durationMs: 46,
    });
    expect(w3cAccessFormat(iis)!.parse(iis[5]!)).toMatchObject({
      user: 'alice',
      target: '/api/orders',
      status: 500,
      durationMs: 1204,
    });
  });

  it('reads CloudFront logs: tab separated, encoded agents, seconds', () => {
    const format = w3cAccessFormat(cloudfront)!;
    expect(format.id).toBe('w3c:cloudfront');
    expect(format.parse(cloudfront[2]!)).toMatchObject({
      time: { ms: Date.UTC(2026, 2, 10, 10, 0, 0), zone: 'offset', offset: 0 },
      client: '203.0.113.20',
      method: 'GET',
      host: 'www.example.com',
      target: '/index.html?utm_source=x',
      status: 200,
      bytes: 2390,
      userAgent: UA,
      durationMs: 2,
      protocol: 'HTTP/2.0',
    });
  });

  it('reads status 000 as a request without a status', () => {
    const format = w3cAccessFormat(cloudfront)!;
    const record = format.parse(cloudfront[2]!.replace('\t200\t', '\t000\t'));
    expect(record).toBeDefined();
    expect(record!.status).toBeUndefined();
  });

  it('reads time-taken as seconds when the log is neither IIS nor CloudFront', () => {
    const format = w3cAccessFormat([
      '#Version: 1.0',
      '#Fields: date time c-ip cs-method cs-uri sc-status time-taken',
    ])!;
    expect(format.id).toBe('w3c:generic');
    expect(format.parse('2026-03-10 10:00:00 192.0.2.1 GET /a?b=1 200 0.25')).toMatchObject({
      target: '/a?b=1',
      durationMs: 250,
    });
  });

  it('refuses lines whose field count does not match the directive', () => {
    const format = w3cAccessFormat(iis)!;
    expect(format.parse('2026-03-10 00:00:01 192.0.2.10 GET /')).toBeUndefined();
  });

  it('is not offered for logs without a #Fields directive', () => {
    expect(w3cAccessFormat(['2026-03-10 00:00:01 GET / 200'])).toBeUndefined();
  });

  it('skips directive lines and says the byte counts include headers', async () => {
    const input = await openLog([...iis, '#Date: 2026-03-10 06:00:00', iis[4]!].join('\n'));
    for await (const batch of input.records()) void batch;
    expect(input.coverage()).toMatchObject({ records: 3, invalidLines: 0, skippedLines: 5 });

    const analysis = await analyzeAccessLog(cloudfront.join('\n'));
    const report = buildReport([{ analysis }]);
    expect(report.limitations.join('\n')).toMatch(/include the response headers/);
  });

  it('can be chosen explicitly', async () => {
    const analysis = await analyzeAccessLog(iis.join('\n'), { format: 'w3c' });
    expect(analysis.coverage).toMatchObject({ formatId: 'w3c:iis', detected: false, records: 2 });
  });
});
