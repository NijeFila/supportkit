import { describe, expect, it } from 'vitest';
import { CRAWLERS, ClientClassifier, isPrivateIp, parseIp, RangeIndex } from '../src/index.js';
import { DATASETS } from '../src/crawlers/data/datasets.js';

/** An address inside the first IPv4 prefix of a bundled dataset, so tests follow dataset updates. */
function addressIn(datasetId: string): string {
  const dataset = DATASETS.find((d) => d.id === datasetId)!;
  const prefix = dataset.prefixes.find((p) => p.includes('.'))!;
  const [base] = prefix.split('/');
  return base!;
}

const UA = {
  googlebot:
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.69 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  googlebotImage: 'Googlebot-Image/1.0',
  adidx: 'Mozilla/5.0 (compatible; adidxbot/2.0; +http://www.bing.com/bingbot.htm)',
  bingbot:
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36',
  claudebot:
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  yandex: 'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
  chrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
};

describe('IP parsing', () => {
  it('parses IPv4, IPv6 and IPv4-mapped IPv6', () => {
    expect(parseIp('192.0.2.10')).toEqual({ version: 4, value: 0xc000020a });
    expect(parseIp('::ffff:192.0.2.10')).toEqual({ version: 4, value: 0xc000020a });
    expect(parseIp('2001:db8::1')).toEqual({
      version: 6,
      value: 0x20010db8000000000000000000000001n,
    });
    expect(parseIp('[2001:db8::1]')).toMatchObject({ version: 6 });
    expect(parseIp('fe80::1%eth0')).toMatchObject({ version: 6 });
    expect(parseIp('192.0.2.10:443')).toEqual({ version: 4, value: 0xc000020a });
  });

  it('rejects malformed and masked addresses', () => {
    for (const bad of [
      '256.1.1.1',
      '1.2.3',
      'example.com',
      '2001:db8:::1',
      '192.0.2.x',
      'ip-3f2a91c0d84e7b15',
      '',
    ]) {
      expect(parseIp(bad), bad).toBeUndefined();
    }
  });

  it('recognises private and local ranges', () => {
    expect(isPrivateIp(parseIp('10.1.2.3')!)).toBe(true);
    expect(isPrivateIp(parseIp('172.31.0.1')!)).toBe(true);
    expect(isPrivateIp(parseIp('100.64.0.1')!)).toBe(true);
    expect(isPrivateIp(parseIp('fd00::1')!)).toBe(true);
    expect(isPrivateIp(parseIp('8.8.8.8')!)).toBe(false);
  });
});

describe('RangeIndex', () => {
  it('matches addresses against CIDR prefixes of both families', () => {
    const index = RangeIndex.fromDatasets([
      {
        id: 'test',
        operator: 'Test',
        url: 'https://example.test/ranges.json',
        docs: 'https://example.test',
        fetchedAt: '2026-01-01T00:00:00Z',
        sha256: '',
        prefixes: ['198.51.100.0/24', '2001:db8:10::/48', '192.0.2.7'],
      },
    ]);
    expect(index.contains('test', parseIp('198.51.100.200')!)).toBe(true);
    expect(index.contains('test', parseIp('198.51.101.1')!)).toBe(false);
    expect(index.contains('test', parseIp('192.0.2.7')!)).toBe(true);
    expect(index.contains('test', parseIp('192.0.2.8')!)).toBe(false);
    expect(index.contains('test', parseIp('2001:db8:10:ffff::1')!)).toBe(true);
    expect(index.contains('test', parseIp('2001:db8:11::1')!)).toBe(false);
    expect(index.has('missing')).toBe(false);
  });
});

describe('registry', () => {
  it('only references bundled datasets and uses unique ids and tokens', () => {
    const datasetIds = new Set(DATASETS.map((d) => d.id));
    const ids = new Set<string>();
    const tokens = new Set<string>();
    for (const crawler of CRAWLERS) {
      expect(ids.has(crawler.id), crawler.id).toBe(false);
      ids.add(crawler.id);
      for (const d of crawler.datasets ?? [])
        expect(datasetIds.has(d), `${crawler.id} → ${d}`).toBe(true);
      for (const t of crawler.tokens) {
        expect(tokens.has(t.toLowerCase()), t).toBe(false);
        tokens.add(t.toLowerCase());
      }
      if (crawler.docsConfirmed !== false) expect(crawler.docs, crawler.id).toMatch(/^https:\/\//);
    }
  });
});

describe('ClientClassifier', () => {
  const classifier = new ClientClassifier({ ranges: RangeIndex.fromDatasets(DATASETS) });

  it('verifies a crawler whose address is in the operator’s published ranges', () => {
    expect(classifier.classify(UA.googlebot, addressIn('google-common-crawlers'))).toMatchObject({
      type: 'crawler',
      crawlerId: 'googlebot',
      category: 'search',
      identity: 'verified',
    });
    expect(classifier.classify(UA.claudebot, addressIn('anthropic-bots'))).toMatchObject({
      crawlerId: 'claudebot',
      identity: 'verified',
    });
  });

  it('flags a crawler User-Agent coming from outside the published ranges', () => {
    expect(classifier.classify(UA.googlebot, '203.0.113.5')).toMatchObject({
      crawlerId: 'googlebot',
      identity: 'mismatch',
    });
  });

  it('leaves identity unverified when the log cannot support a check', () => {
    expect(classifier.classify(UA.googlebot, '10.0.0.4')).toMatchObject({
      identity: 'unverified',
      reason: 'private-ip',
    });
    expect(classifier.classify(UA.googlebot, undefined)).toMatchObject({
      identity: 'unverified',
      reason: 'no-ip',
    });
    expect(classifier.classify(UA.googlebot, 'ip-3f2a91c0d84e7b15')).toMatchObject({
      identity: 'unverified',
      reason: 'no-ip',
    });
    expect(classifier.classify(UA.yandex, '203.0.113.5')).toMatchObject({
      crawlerId: 'yandexbot',
      identity: 'unverified',
      reason: 'no-dataset',
    });
    const offline = new ClientClassifier({});
    expect(offline.classify(UA.googlebot, '203.0.113.5')).toMatchObject({
      identity: 'unverified',
      reason: 'ranges-not-loaded',
    });
  });

  it('resolves overlapping tokens most-specific first', () => {
    expect(classifier.classify(UA.googlebotImage, undefined)).toMatchObject({
      crawlerId: 'googlebot-image',
    });
    expect(classifier.classify(UA.adidx, undefined)).toMatchObject({ crawlerId: 'adidxbot' });
    expect(classifier.classify(UA.bingbot, undefined)).toMatchObject({ crawlerId: 'bingbot' });
  });

  it('classifies browsers, tools, scanners and unknown automation', () => {
    expect(classifier.classify(UA.chrome, '203.0.113.5')).toEqual({
      type: 'browser',
      family: 'Chrome',
      mobile: false,
    });
    expect(classifier.classify(UA.iphone, '203.0.113.5')).toEqual({
      type: 'browser',
      family: 'Safari',
      mobile: true,
    });
    expect(classifier.classify('curl/8.5.0', undefined)).toEqual({ type: 'tool', family: 'curl' });
    expect(classifier.classify('python-requests/2.32.3', undefined)).toEqual({
      type: 'tool',
      family: 'python-requests',
    });
    expect(classifier.classify('Mozilla/5.0 zgrab/0.x', undefined)).toEqual({
      type: 'scanner',
      family: 'zgrab',
    });
    expect(
      classifier.classify(
        'Mozilla/5.0 (compatible; ExampleSpider/2.1; +https://example.test)',
        undefined,
      ),
    ).toEqual({
      type: 'unknown-bot',
      family: 'ExampleSpider',
    });
    expect(classifier.classify(undefined, undefined)).toEqual({ type: 'empty' });
    expect(classifier.classify('-', undefined)).toEqual({ type: 'empty' });
    expect(
      classifier.classify(
        'Mozilla/5.0 (compatible; Pingdom.com_bot_version_1.4; http://www.pingdom.com/)',
        undefined,
      ),
    ).toMatchObject({
      type: 'monitoring',
    });
  });

  it('caches by User-Agent without letting the cache grow unbounded', () => {
    const small = new ClientClassifier({ cacheSize: 10 });
    for (let i = 0; i < 1000; i++) small.classify(`Agent${i}/1.0`, undefined);
    expect(small.cachedAgents).toBeLessThanOrEqual(10);
  });
});
