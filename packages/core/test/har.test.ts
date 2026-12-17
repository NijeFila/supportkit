import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { analyzeHar, InputError, looksLikeHar } from '../src/index.js';

type Header = { name: string; value: string };

interface EntrySpec {
  url: string;
  method?: string;
  status?: number;
  at?: number;
  time?: number;
  type?: string;
  mime?: string;
  size?: number;
  transfer?: number;
  reqHeaders?: Header[];
  resHeaders?: Header[];
  timings?: Partial<
    Record<'blocked' | 'dns' | 'connect' | 'ssl' | 'send' | 'wait' | 'receive', number>
  >;
  redirectURL?: string;
  error?: string;
  httpVersion?: string;
  fromCache?: string;
}

const T0 = Date.UTC(2024, 2, 5, 10, 0, 0);

function entry(spec: EntrySpec) {
  const timings = {
    blocked: 1,
    dns: -1,
    connect: -1,
    ssl: -1,
    send: 1,
    wait: 20,
    receive: 4,
    ...spec.timings,
  };
  const time =
    spec.time ??
    Object.values(timings)
      .filter((v) => v > 0)
      .reduce((a, b) => a + b, 0);
  return {
    pageref: 'page_1',
    startedDateTime: new Date(T0 + (spec.at ?? 0)).toISOString(),
    time,
    request: {
      method: spec.method ?? 'GET',
      url: spec.url,
      httpVersion: spec.httpVersion ?? 'h2',
      headers: spec.reqHeaders ?? [],
      queryString: [],
      cookies: [],
      headersSize: -1,
      bodySize: 0,
    },
    response: {
      status: spec.status ?? 200,
      statusText: '',
      httpVersion: spec.httpVersion ?? 'h2',
      headers: spec.resHeaders ?? [],
      cookies: [],
      content: {
        size: spec.size ?? 1000,
        mimeType: spec.mime ?? 'text/html',
        text: 'BODY-SHOULD-NOT-SURVIVE',
      },
      redirectURL: spec.redirectURL ?? '',
      headersSize: -1,
      bodySize: spec.transfer ?? spec.size ?? 1000,
      ...(spec.error ? { _error: spec.error } : {}),
    },
    cache: {},
    timings,
    ...(spec.type ? { _resourceType: spec.type } : {}),
    ...(spec.transfer !== undefined ? { _transferSize: spec.transfer } : {}),
    ...(spec.fromCache ? { _fromCache: spec.fromCache } : {}),
  };
}

function har(entries: ReturnType<typeof entry>[]) {
  return {
    log: {
      version: '1.2',
      creator: { name: 'WebInspector', version: '537.36' },
      pages: [
        {
          id: 'page_1',
          startedDateTime: new Date(T0).toISOString(),
          title: 'https://shop.example/',
          pageTimings: { onContentLoad: 900, onLoad: 2100 },
        },
      ],
      entries,
    },
  };
}

const sample = har([
  entry({
    url: 'http://shop.example/',
    status: 301,
    redirectURL: 'https://shop.example/',
    mime: 'text/html',
    type: 'document',
    size: 0,
  }),
  entry({
    url: 'https://shop.example/',
    at: 30,
    status: 302,
    resHeaders: [{ name: 'Location', value: '/home' }],
    type: 'document',
    size: 0,
  }),
  entry({
    url: 'https://shop.example/home',
    at: 60,
    type: 'document',
    timings: { wait: 1800 },
    size: 40_000,
    transfer: 40_000,
  }),
  entry({
    url: 'https://shop.example/app.js',
    at: 2000,
    type: 'script',
    mime: 'application/javascript',
    size: 300_000,
    transfer: 300_200,
  }),
  entry({
    url: 'https://shop.example/style.css',
    at: 2000,
    type: 'stylesheet',
    mime: 'text/css',
    size: 50_000,
    transfer: 12_000,
    resHeaders: [
      { name: 'content-encoding', value: 'br' },
      { name: 'cache-control', value: 'max-age=31536000' },
    ],
  }),
  entry({
    url: 'https://api.other.example/cart',
    method: 'OPTIONS',
    at: 2100,
    type: 'preflight',
    status: 403,
    size: 0,
    reqHeaders: [{ name: 'Origin', value: 'https://shop.example' }],
  }),
  entry({
    url: 'https://api.other.example/cart',
    at: 2150,
    type: 'fetch',
    status: 0,
    size: 0,
    error: 'net::ERR_FAILED',
    reqHeaders: [{ name: 'Origin', value: 'https://shop.example' }],
  }),
  entry({
    url: 'https://api.other.example/price',
    at: 2200,
    type: 'fetch',
    mime: 'application/json',
    reqHeaders: [{ name: 'Origin', value: 'https://shop.example' }],
    resHeaders: [{ name: 'access-control-allow-origin', value: 'https://evil.example' }],
  }),
  entry({
    url: 'https://shop.example/api/poll?ts=1',
    at: 3000,
    type: 'xhr',
    mime: 'application/json',
  }),
  entry({
    url: 'https://shop.example/api/poll?ts=1',
    at: 4000,
    type: 'xhr',
    mime: 'application/json',
  }),
  entry({
    url: 'https://shop.example/api/poll?ts=1',
    at: 5000,
    type: 'xhr',
    mime: 'application/json',
  }),
  entry({
    url: 'https://ads.example/pixel.gif',
    at: 2300,
    type: 'image',
    status: 0,
    error: 'net::ERR_BLOCKED_BY_CLIENT',
    size: 0,
  }),
  entry({
    url: 'https://shop.example/broken.png',
    at: 2400,
    type: 'image',
    mime: 'text/html',
    status: 404,
    size: 500,
  }),
  entry({
    url: 'http://cdn.example/logo.png',
    at: 2500,
    type: 'image',
    mime: 'image/png',
    size: 900_000,
    transfer: 900_000,
  }),
  entry({
    url: 'https://shop.example/data.json',
    at: 2600,
    type: 'fetch',
    mime: 'application/json',
    size: 80_000,
    transfer: 80_300,
    timings: { dns: -1, connect: -1, wait: -1, receive: -1, send: -1, blocked: -1 },
    time: 0,
  }),
]);

describe('looksLikeHar', () => {
  it('recognises HAR files by their first bytes, whatever their name', () => {
    expect(looksLikeHar('{\n  "log": {\n    "version": "1.2",')).toBe(true);
    expect(looksLikeHar('\uFEFF{"log":{"version":"1.2","creator":{')).toBe(true);
    // Docker's json-file driver also starts with "log", but its value is a string.
    expect(
      looksLikeHar('{"log":"GET / 200\\n","stream":"stdout","time":"2024-03-05T10:00:00Z"}'),
    ).toBe(false);
    expect(looksLikeHar('{"level":30,"time":1709632800000,"msg":"request completed"}')).toBe(false);
    // Elastic Common Schema nests log.level and log.logger in a "log" object.
    expect(looksLikeHar('{"log":{"level":"error","logger":"app"},"message":"x"}')).toBe(false);
    expect(looksLikeHar('{ "log": { "creator": { "name": "Firefox" }, "version": "1.2"')).toBe(
      true,
    );
    expect(looksLikeHar('192.0.2.1 - - [05/Mar/2024:10:00:00 +0000] "GET / HTTP/1.1" 200 1')).toBe(
      false,
    );
  });
});

describe('analyzeHar', () => {
  it('reads entries into waterfall rows with relative start times and timings', async () => {
    const result = await analyzeHar(JSON.stringify(sample));
    expect(result.input).toMatchObject({ creator: 'WebInspector 537.36', entries: 15, pages: 1 });
    const home = result.entries[2]!;
    expect(home).toMatchObject({
      startMs: 60,
      status: 200,
      resourceType: 'document',
      host: 'shop.example',
    });
    expect(home.timings.wait).toBe(1800);
    expect(home.timings.dns).toBeUndefined();
    expect(result.entries.find((e) => e.url.endsWith('data.json'))!.timingComplete).toBe(false);
    expect(result.coverage.timingsMissing).toBe(1);
    expect(JSON.stringify(result)).not.toContain('BODY-SHOULD-NOT-SURVIVE');
  });

  it('leaves a HAR object it is given unchanged and keeps bodies out of every result', async () => {
    const input = structuredClone(sample);
    const before = JSON.stringify(input);
    const fromObject = await analyzeHar(input);
    expect(JSON.stringify(input)).toBe(before);
    const fromText = await analyzeHar(JSON.stringify(sample));
    expect(fromText.entries).toEqual(fromObject.entries);
    expect(JSON.stringify(fromText)).not.toContain('BODY-SHOULD-NOT-SURVIVE');
  });

  it('follows redirect chains, including relative Location headers', async () => {
    const { redirectChains } = await analyzeHar(sample);
    expect(redirectChains).toEqual([
      {
        indexes: [0, 1, 2],
        urls: ['http://shop.example/', 'https://shop.example/', 'https://shop.example/home'],
        statuses: [301, 302, 200],
        totalMs: expect.any(Number),
      },
    ]);
  });

  it('finds duplicates, failures, slow responses and transfer issues', async () => {
    const result = await analyzeHar(sample);
    expect(result.duplicates).toEqual([
      { key: 'GET https://shop.example/api/poll?ts=1', count: 3, indexes: [8, 9, 10] },
    ]);
    const ids = result.findings.map((f) => f.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'har.failed-requests',
        'har.slow-server-response',
        'har.redirect-chain',
        'har.duplicate-requests',
        'har.uncompressed-text',
        'har.large-assets',
        'har.mixed-content',
        'har.cors-preflight-failed',
        'har.cors-origin-mismatch',
        'har.blocked-by-client',
      ]),
    );
  });

  it('does not call a failure a CORS error without CORS evidence', async () => {
    const result = await analyzeHar(sample);
    const failed = result.findings.find((f) => f.id === 'har.failed-requests')!;
    const unknownCause = failed.evidence.find(
      (e) => e.kind === 'request' && e.url === 'https://api.other.example/cart' && e.status === 0,
    );
    expect(unknownCause).toMatchObject({ detail: { error: 'net::ERR_FAILED' } });
    const lonelyFailure = har([
      entry({ url: 'https://x.example/a', type: 'fetch', status: 0, error: 'net::ERR_FAILED' }),
    ]);
    const ids = (await analyzeHar(lonelyFailure)).findings.map((f) => f.id);
    expect(ids.some((id) => id.startsWith('har.cors'))).toBe(false);
  });

  it('reads gzip-compressed HAR files and rejects malformed ones clearly', async () => {
    const result = await analyzeHar(gzipSync(JSON.stringify(sample)));
    expect(result.entries).toHaveLength(15);
    await expect(analyzeHar('{"log": {"entries": "nope"}}')).rejects.toMatchObject({
      code: 'invalid-har',
    });
    await expect(analyzeHar('{"log": ')).rejects.toBeInstanceOf(InputError);
    await expect(
      analyzeHar('x'.repeat(2000), { limits: { maxHarBytes: 1000 } }),
    ).rejects.toMatchObject({ limit: 'maxHarBytes' });
  });

  it('keeps at most maxHarEntries rows and says so', async () => {
    const many = har(
      Array.from({ length: 50 }, (_, i) => entry({ url: `https://x.example/${i}`, at: i })),
    );
    const result = await analyzeHar(many, { limits: { maxHarEntries: 20 } });
    expect(result.entries).toHaveLength(20);
    expect(result.coverage).toMatchObject({ entries: 50, entriesKept: 20 });
  });

  it('reads recordings with hundreds of thousands of entries', async () => {
    const base = Date.UTC(2024, 2, 5, 10);
    const entries = Array.from({ length: 200_000 }, (_, i) => ({
      startedDateTime: new Date(base + 200_000 - i).toISOString(),
      time: 1,
      request: { method: 'GET', url: `https://x.example/${i}` },
      response: { status: 200, content: { size: 0 } },
    }));
    const result = await analyzeHar({ log: { version: '1.2', entries } });
    expect(result.summary.requests).toBe(200_000);
    expect(result.entries[0]!.startMs).toBe(0);
  });

  it('follows tens of thousands of redirects in linear time', async () => {
    const base = Date.UTC(2024, 2, 5, 10);
    const entries = Array.from({ length: 100_000 }, (_, i) => {
      const hop = i % 2 === 0;
      return {
        startedDateTime: new Date(base + i).toISOString(),
        time: 1,
        request: { method: 'GET', url: `https://x.example/${hop ? 'old' : 'new'}/${i >> 1}` },
        response: hop
          ? { status: 301, redirectURL: `https://x.example/new/${i >> 1}`, content: { size: 0 } }
          : { status: 200, content: { size: 0 } },
      };
    });
    const result = await analyzeHar({ log: { version: '1.2', entries } });
    expect(result.redirectChains).toHaveLength(50_000);
    expect(result.redirectChains[49_999]!.urls).toEqual([
      'https://x.example/old/49999',
      'https://x.example/new/49999',
    ]);

    const toOnePage = entries.map((e, i) =>
      i % 2 === 0
        ? {
            ...e,
            request: { method: 'GET', url: `https://x.example/login?n=${i}` },
            response: { status: 302, redirectURL: '/home', content: { size: 0 } },
          }
        : { ...e, request: { method: 'GET', url: 'https://x.example/home' } },
    );
    const chains = (await analyzeHar({ log: { version: '1.2', entries: toOnePage } }))
      .redirectChains;
    expect(chains).toHaveLength(50_000);
    expect(chains.every((c) => c.indexes[1] === c.indexes[0]! + 1)).toBe(true);
  });

  it('separates failed, blocked and slow requests in linear time', async () => {
    const base = Date.UTC(2024, 2, 5, 10);
    const entries = Array.from({ length: 100_000 }, (_, i) => ({
      startedDateTime: new Date(base + i).toISOString(),
      time: 1500,
      _resourceType: 'fetch',
      timings: { send: 0, wait: i % 2 === 0 ? 1400 : 100, receive: 0 },
      request: { method: 'GET', url: `https://x.example/${i}` },
      response:
        i % 2 === 0
          ? { status: 200, content: { size: 0 } }
          : { status: 0, _error: 'net::ERR_BLOCKED_BY_CLIENT', content: { size: 0 } },
    }));
    const { findings } = await analyzeHar({ log: { version: '1.2', entries } });
    const count = (id: string) => findings.find((f) => f.id === id)?.params.count;
    expect(count('har.blocked-by-client')).toBe(50_000);
    expect(count('har.failed-requests')).toBeUndefined();
    expect(count('har.slow-server-response')).toBe(50_000);
    expect(count('har.slow-requests')).toBe(50_000);
  });
});
