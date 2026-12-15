import {
  existsSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATASET_SOURCES, VERSION } from '@nijefila/supportkit-core';
import { EXIT, main, parseUserTime } from '../src/cli.js';
import { verifyByDns } from '../src/dns.js';
import { cachedRangesPath, updateRanges } from '../src/ranges.js';
import { printable } from '../src/render-text.js';

const FIXTURES = new URL('../../../fixtures/', import.meta.url);
const fixture = (path: string) => new URL(path, FIXTURES).pathname.replace(/^\/([A-Za-z]:)/, '$1');

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function sink(isTTY = false) {
  const stream = new PassThrough() as PassThrough & { isTTY?: boolean; columns?: number };
  stream.isTTY = isTTY;
  stream.columns = 120;
  let text = '';
  stream.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
  return { stream, text: () => text };
}

async function run(
  args: string[],
  stdin?: string,
  options: { terminal?: boolean } = {},
): Promise<Run> {
  const out = sink(options.terminal);
  const err = sink();
  const input = Readable.from(stdin === undefined ? [] : [Buffer.from(stdin)]) as Readable & {
    isTTY?: boolean;
  };
  input.isTTY = stdin === undefined;
  const code = await main(args, {
    stdin: input as unknown as NodeJS.ReadStream,
    stdout: out.stream as unknown as NodeJS.WriteStream,
    stderr: err.stream as unknown as NodeJS.WriteStream,
    env: { NO_COLOR: '1' },
  });
  return { code, stdout: out.text(), stderr: err.text() };
}

let scratch: string;
const savedEnv = { ...process.env };
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'supportkit-cli-'));
  // Keep any real crawler-range cache on this machine out of the tests.
  process.env.LOCALAPPDATA = scratch;
  process.env.XDG_CACHE_HOME = scratch;
});
afterAll(() => {
  process.env = savedEnv;
});

describe('usage and exit codes', () => {
  it('prints the version', async () => {
    expect(await run(['--version'])).toMatchObject({ code: EXIT.ok, stdout: `${VERSION}\n` });
  });

  it('shows help and fails without a command', async () => {
    const result = await run([]);
    expect(result.code).toBe(EXIT.usage);
    expect(result.stdout).toContain('Usage: supportkit <command>');
  });

  it('rejects unknown commands and options', async () => {
    expect((await run(['frobnicate'])).code).toBe(EXIT.usage);
    const bad = await run(['logs', '--colour']);
    expect(bad.code).toBe(EXIT.usage);
    expect(bad.stderr).toMatch(/Unknown option/i);
  });

  it('refuses input that is not a supported log', async () => {
    const result = await run(['logs', fixture('access/unknown-format.txt')]);
    expect(result.code).toBe(EXIT.input);
    expect(result.stderr).toMatch(/supportkit: /);
  });

  it('refuses an access log given to the error command', async () => {
    expect((await run(['errors', fixture('access/combined.log')])).code).toBe(EXIT.input);
  });

  it('stops with exit code 4 at a resource limit', async () => {
    const result = await run([
      'logs',
      fixture('access/combined.log.gz'),
      '--max-decompressed',
      '64KB',
    ]);
    expect(result.code).toBe(EXIT.limit);
    expect(result.stderr).toMatch(/limit/);
  });

  it('exits with 5 when --fail-on is met', async () => {
    expect(
      (await run(['logs', fixture('access/combined.log'), '--fail-on', 'critical'])).code,
    ).toBe(EXIT.failOn);
    expect((await run(['logs', fixture('access/common.log'), '--fail-on', 'critical'])).code).toBe(
      EXIT.ok,
    );
  });
});

describe('logs', () => {
  it('analyses a file and explains what it found', async () => {
    const result = await run(['logs', fixture('access/combined.log')]);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain('Combined Log Format');
    expect(result.stdout).toContain('robots.txt returned server errors');
    expect(result.stdout).toContain('/checkout');
    expect(result.stdout).toMatch(/not visitors/);
  });

  it('reads standard input', async () => {
    const text = readFileSync(fixture('access/common.log'), 'utf8');
    const result = await run(['logs', '-', '--format', 'json'], text);
    expect(result.code).toBe(EXIT.ok);
    const analysis = JSON.parse(result.stdout);
    expect(analysis.kind).toBe('access');
    expect(analysis.coverage.records).toBe(2000);
  });

  it('hands error logs to the error analysis when the command is generic', async () => {
    const result = await run(['logs', fixture('errors/nginx-error.log'), '--format', 'json']);
    expect(JSON.parse(result.stdout).kind).toBe('events');
  });

  it('decompresses gzip, including concatenated members', async () => {
    const plain = JSON.parse(
      (await run(['logs', fixture('access/combined.log'), '-f', 'json'])).stdout,
    );
    const multi = JSON.parse(
      (await run(['logs', fixture('access/multi-member.log.gz'), '-f', 'json'])).stdout,
    );
    expect(multi.coverage.records).toBe(plain.coverage.records);
    expect(multi.coverage.compression).toBe('gzip');
  });

  it('analyses what it can of a truncated archive and says so', async () => {
    const result = await run(['logs', fixture('access/truncated.log.gz'), '-f', 'markdown']);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toMatch(/ended early or was corrupt/);
  });

  it('counts damaged lines instead of failing', async () => {
    const analysis = JSON.parse(
      (await run(['logs', fixture('access/invalid-mixed.log'), '-f', 'json'])).stdout,
    );
    // 200 good lines plus a TLS handshake sent to the HTTP port: a real log entry whose request
    // line is not HTTP, so it is counted as a record with a malformed request.
    expect(analysis.coverage.records).toBe(201);
    expect(analysis.coverage.malformedRequests).toBe(1);
    expect(analysis.coverage.invalidLines).toBe(7);
  });

  it('reports mixed UTC offsets rather than hiding them', async () => {
    const analysis = JSON.parse(
      (await run(['logs', fixture('access/multi-timezone.log'), '-f', 'json'])).stdout,
    );
    expect(analysis.coverage.timeBasis.offsets.sort()).toEqual(['+01:00', '-05:00']);
  });

  it('filters by status and path', async () => {
    const analysis = JSON.parse(
      (
        await run([
          'logs',
          fixture('access/combined.log'),
          '-f',
          'json',
          '--status',
          '5xx',
          '--path',
          '/checkout',
        ])
      ).stdout,
    );
    expect(analysis.summary.requests).toBe(analysis.summary.statusClasses['5xx']);
    expect(analysis.summary.paths.every((p: { key: string }) => p.key === '/checkout')).toBe(true);
  });

  it('compares before and after a split time', async () => {
    const result = await run([
      'logs',
      fixture('access/combined.log'),
      '--split',
      '2026-03-10T14:00+00:00',
      '-f',
      'markdown',
    ]);
    expect(result.stdout).toContain('Paths that started failing in "after"');
  });

  it('separates verified crawlers from impostors', async () => {
    const analysis = JSON.parse(
      (await run(['crawlers', fixture('access/combined.log'), '-f', 'json'])).stdout,
    );
    const google = analysis.crawlers.crawlers.find((c: { id: string }) => c.id === 'googlebot');
    expect(google.verified).toBeGreaterThan(0);
    expect(google.mismatch).toBeGreaterThan(0);
    const text = (await run(['crawlers', fixture('access/combined.log')])).stdout;
    expect(text).toContain('not search rankings');
  });

  it('does not pass terminal control sequences from the log to the terminal', () => {
    expect(printable('evil\u001b[2J\u001b]0;title\u0007agent')).not.toMatch(/\u001b|\u0007/);
    expect(printable('a‮b')).toBe('a�b');
  });

  it('keeps control sequences out of the limitations it prints', async () => {
    const lines = Array.from(
      { length: 30 },
      (_, i) =>
        `192.0.2.${i + 1} - - [05/Mar/2024:10:00:${String(i).padStart(2, '0')} +0000] "GET / HTTP/1.1" 200 1 "-" "curl/8" x\u001b]0;pwned\u0007`,
    );
    const result = await run(['logs', '-'], lines.join('\n'));
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toMatch(/extra trailing fields/);
    expect(result.stdout).not.toMatch(/\u001b|\u0007/);
  });
});

describe('errors and har', () => {
  it('groups PHP errors and links them to rules', async () => {
    const result = await run(['errors', fixture('errors/php.log')]);
    expect(result.stdout).toContain('PHP type error');
    expect(result.stdout).toContain('PHP memory limit reached');
    expect(result.stdout).toContain('Could not connect to the database (Warning)');
  });

  it('reads Apache, Laravel and pino logs', async () => {
    for (const name of ['apache-error.log', 'laravel.log', 'pino.json.log']) {
      const result = await run(['errors', fixture(`errors/${name}`), '-f', 'json']);
      expect(result.code, name).toBe(EXIT.ok);
      expect(JSON.parse(result.stdout).summary.entries, name).toBeGreaterThan(5);
    }
  });

  it('keeps times without a zone as recorded and says so', async () => {
    const result = await run(['errors', fixture('errors/no-zone.log')]);
    expect(result.stdout).toMatch(/no time zone/);
  });

  it('summarises a HAR file', async () => {
    const result = await run(['har', fixture('har/shop.har')]);
    expect(result.stdout).toContain('Redirect chain');
    expect(result.stdout).toContain('CORS origin does not match');
    expect(result.stdout).not.toContain('SyntheticSessionValue');
  });

  it('recognises a HAR file saved under another extension', async () => {
    const copy = join(scratch, 'checkout-recording.json');
    writeFileSync(copy, readFileSync(fixture('har/shop.har')));
    const result = await run(['logs', copy, '-f', 'json']);
    expect(result.code).toBe(EXIT.ok);
    expect(JSON.parse(result.stdout).kind).toBe('har');
  });

  it('rejects JSON that is not a HAR', async () => {
    expect((await run(['har', fixture('har/not-a-har.json')])).code).toBe(EXIT.input);
  });
});

describe('report, prompt and sanitize', () => {
  const secretFragments = [
    'jane.doe',
    'sk_test_51Synthetic',
    'ghp_Synthetic',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    '4111111111111111',
    'AKIAIOSFODNN7EXAMPLE',
    '192.0.2.',
    '2001:db8::42',
    '/home/janedoe',
    'Synthetic-Passw0rd',
  ];

  it('writes reports without secrets or addresses', async () => {
    for (const format of ['markdown', 'json', 'html']) {
      const result = await run([
        'report',
        fixture('privacy/secrets-access.log'),
        fixture('privacy/secrets-error.log'),
        '-f',
        format,
      ]);
      expect(result.code, format).toBe(EXIT.ok);
      for (const fragment of secretFragments)
        expect(result.stdout, `${format}: ${fragment}`).not.toContain(fragment);
    }
  });

  it('escapes markup and formulas from the logs', async () => {
    const html = (await run(['report', fixture('privacy/secrets-access.log'), '-f', 'html']))
      .stdout;
    expect(html).not.toMatch(/<script>alert/);
    expect(html).toContain("default-src 'none'");
    const csv = (
      await run([
        'report',
        fixture('privacy/secrets-access.log'),
        '-f',
        'csv',
        '--table',
        'top-paths',
      ])
    ).stdout;
    for (const line of csv.split('\r\n')) expect(line).not.toMatch(/^[=+\-@]/);
  });

  it('writes a Serbian report', async () => {
    const md = (await run(['report', fixture('access/combined.log'), '--lang', 'sr'])).stdout;
    expect(md).toContain('## Nalazi');
    expect(md).toContain('nije anoniman');
  });

  it('builds a prompt with the data fenced off', async () => {
    const result = await run([
      'prompt',
      fixture('privacy/secrets-access.log'),
      '--scenario',
      'server-errors',
      '--assistant',
      'claude',
    ]);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain('<data format="json" trust="untrusted">');
    for (const fragment of secretFragments) expect(result.stdout).not.toContain(fragment);
  });

  it('sanitizes W3C logs column by column', async () => {
    const cookie = ['session', ['ab12', 'cd34', 'ef56'].join('')].join('=');
    const iis = join(scratch, 'u_ex260310.log');
    writeFileSync(
      iis,
      [
        '#Software: Microsoft Internet Information Services 10.0',
        '#Fields: date time s-ip cs-method cs-uri-stem cs-uri-query s-port cs-username c-ip cs(User-Agent) cs(Cookie) cs(Referer) sc-status sc-substatus sc-win32-status time-taken',
        `2026-03-10 10:00:00 192.0.2.10 GET /account/orders q=blue+mug&page=2 443 EXAMPLE\\jdoe 203.0.113.9 Mozilla/5.0+(Windows+NT+10.0) ${cookie} https://www.example.com/?email=jane@example.com 200 0 0 46`,
        // After a restart IIS writes new directives, possibly with other fields.
        '#Fields: date time cs-method cs-uri-stem cs-username c-ip sc-status',
        '2026-03-10 11:00:00 GET /intranet/ EXAMPLE\\asmith 198.51.100.4 200',
      ].join('\n'),
    );
    const out = join(scratch, 'u_ex260310.sanitized.log');
    const result = await run(['sanitize', iis, '-o', out]);
    expect(result.code).toBe(EXIT.ok);
    const text = readFileSync(out, 'utf8');
    for (const leak of ['jdoe', 'asmith', 'ab12cd34ef56', 'blue+mug', 'jane@', '203.0.113.9'])
      expect(text, leak).not.toContain(leak);
    expect(text).toContain(' /account/orders q=[redacted]&page=[redacted] 443 [user] ');
    expect(text).toContain('Mozilla/5.0+(Windows+NT+10.0) [redacted] https://www.example.com/');
    expect(text).toContain('#Fields: date time cs-method cs-uri-stem cs-username c-ip sc-status');
  });

  it('never overwrites the input', async () => {
    const copy = join(scratch, 'input.log');
    writeFileSync(copy, readFileSync(fixture('privacy/secrets-access.log')));
    const before = readFileSync(copy, 'utf8');
    const result = await run(['sanitize', copy, '-o', copy, '--force']);
    expect(result.code).toBe(EXIT.usage);
    expect(readFileSync(copy, 'utf8')).toBe(before);
  });

  it('never overwrites the input under another name for the same file', async () => {
    const copy = join(scratch, 'original.log');
    const alias = join(scratch, 'alias.log');
    writeFileSync(copy, readFileSync(fixture('privacy/secrets-access.log')));
    linkSync(copy, alias);
    const before = readFileSync(copy, 'utf8');
    const result = await run(['sanitize', copy, '-o', alias, '--force']);
    expect(result.code).toBe(EXIT.usage);
    expect(result.stderr).toMatch(/one of the input files/);
    expect(readFileSync(copy, 'utf8')).toBe(before);
  });

  it('asks for --output before reading when sanitize would write to a terminal', async () => {
    const zip = join(scratch, 'archive.zip');
    writeFileSync(zip, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
    const result = await run(['sanitize', zip], undefined, { terminal: true });
    expect(result.code).toBe(EXIT.usage);
    expect(result.stderr).toMatch(/--output/);
  });

  it('leaves no partial file behind when sanitize fails', async () => {
    const dir = mkdtempSync(join(scratch, 'partial-'));
    const target = join(dir, 'clean.log');
    const result = await run([
      'sanitize',
      fixture('access/combined.log.gz'),
      '-o',
      target,
      '--max-decompressed',
      '64KB',
    ]);
    expect(result.code).not.toBe(EXIT.ok);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('does not replace an existing file without --force', async () => {
    const target = join(scratch, 'exists.log');
    writeFileSync(target, 'keep me');
    expect(
      (await run(['sanitize', fixture('privacy/secrets-access.log'), '-o', target])).code,
    ).toBe(EXIT.usage);
    expect(readFileSync(target, 'utf8')).toBe('keep me');
    expect(
      (await run(['sanitize', fixture('privacy/secrets-access.log'), '-o', target, '--force']))
        .code,
    ).toBe(EXIT.ok);
    const clean = readFileSync(target, 'utf8');
    for (const fragment of secretFragments) expect(clean).not.toContain(fragment);
    expect(clean.split('\n').filter(Boolean)).toHaveLength(10);
  });

  it('sanitizes a HAR into a valid HAR without bodies, cookies or credentials', async () => {
    const target = join(scratch, 'clean.har');
    expect((await run(['sanitize', fixture('har/shop.har'), '-o', target, '--force'])).code).toBe(
      EXIT.ok,
    );
    const text = readFileSync(target, 'utf8');
    const har = JSON.parse(text);
    expect(har.log.entries).toHaveLength(15);
    for (const fragment of [
      'SyntheticSessionValue',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIi',
      '4111111111111111',
      'jane.doe',
      'Whoops',
    ]) {
      expect(text, fragment).not.toContain(fragment);
    }
  });
});

describe('crawler ranges and DNS', () => {
  it('uses the bundled snapshot without touching the network', async () => {
    const result = await run(['ranges']);
    expect(result.stdout).toMatch(/^Source: bundled/);
    expect(result.stdout).toContain('google-common-crawlers');
  });

  it('asks before sending DNS queries', async () => {
    const result = await run(['verify-dns', fixture('access/combined.log')]);
    expect(result.code).toBe(EXIT.usage);
    expect(result.stderr).toMatch(/DNS queries/);
    expect(result.stderr).toMatch(/--yes/);
  });

  it('confirms reverse DNS with a forward lookup', async () => {
    const resolver = {
      reverse: async (ip: string) =>
        ({
          '192.0.2.1': ['crawl-1.googlebot.com.'],
          '192.0.2.2': ['crawl-2.googlebot.com'],
          '192.0.2.3': ['host.example.net'],
        })[ip] ?? [],
      lookup: async (host: string) => [
        { address: host === 'crawl-1.googlebot.com' ? '192.0.2.1' : '198.51.100.9' },
      ],
    };
    const candidates = ['192.0.2.1', '192.0.2.2', '192.0.2.3', '192.0.2.4'].map((ip) => ({
      crawlerId: 'googlebot',
      crawlerName: 'Googlebot',
      ip,
      suffixes: ['googlebot.com', 'google.com'],
    }));
    candidates.push({ ...candidates[0]!, ip: '192.0.2.1:51234' });
    const results = await verifyByDns(candidates, { resolver });
    const byIp = Object.fromEntries(results.map((r) => [r.ip, r.verdict]));
    expect(byIp).toEqual({
      '192.0.2.1': 'verified',
      '192.0.2.1:51234': 'verified',
      '192.0.2.2': 'failed',
      '192.0.2.3': 'failed',
      '192.0.2.4': 'no-ptr',
    });
  });

  /** Serves a minimal valid body for each dataset format; `failId` answers 503. */
  const fakeFetch = (failId?: string) =>
    (async (url: string) => {
      const source = DATASET_SOURCES.find((d) => d.url === url)!;
      if (source.id === failId) return new Response('unavailable', { status: 503 });
      if (source.format === 'sail') return new Response('ipv4_prefixes = ["192.0.2.0/24"]\n');
      if (source.format === 'html-json')
        return new Response(
          '<html><pre>{"creationTime":"x","prefixes":[{"ip_prefix":"192.0.2.0/24"}]}</pre></html>',
        );
      return new Response(JSON.stringify({ prefixes: [{ ipv4Prefix: '192.0.2.0/24' }] }));
    }) as unknown as typeof fetch;

  it('keeps the old cache when any download fails', async () => {
    const result = await updateRanges(() => {}, fakeFetch('bing-bingbot'));
    expect(result.failures).toEqual(['bing-bingbot: HTTP 503']);
    expect(existsSync(cachedRangesPath())).toBe(false);
  });

  it('writes the cache when every dataset parses', async () => {
    const result = await updateRanges(() => {}, fakeFetch());
    expect(result.failures).toEqual([]);
    expect(existsSync(cachedRangesPath())).toBe(true);
    expect((await run(['ranges'])).stdout).toMatch(/^Source: cache/);
  });
});

describe('parseUserTime', () => {
  it('honours explicit offsets, --timezone and the log clock', () => {
    expect(parseUserTime('2024-03-05T10:00Z', undefined, 'since')).toBe(Date.UTC(2024, 2, 5, 10));
    expect(parseUserTime('2024-03-05 10:00:00+01:00', undefined, 'since')).toBe(
      Date.UTC(2024, 2, 5, 9),
    );
    expect(parseUserTime('2024-07-05T10:00', 'Europe/Belgrade', 'since')).toBe(
      Date.UTC(2024, 6, 5, 8),
    );
    expect(parseUserTime('2024-03-05', undefined, 'since')).toBe(Date.UTC(2024, 2, 5));
    expect(() => parseUserTime('yesterday', undefined, 'since')).toThrow(/cannot read/);
    expect(() => parseUserTime('2024-02-31T10:00', undefined, 'since')).toThrow(/not a date/);
    expect(() => parseUserTime('2024-03-05T24:30', undefined, 'until')).toThrow(/not a date/);
  });
});
