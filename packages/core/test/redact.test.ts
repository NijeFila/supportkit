import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  hmacSha256,
  hmacSha256Hex,
  Redactor,
  sanitizeHar,
  sha256,
  sha256Hex,
} from '../src/index.js';

// Every secret below is synthetic and shaped like the real format; none is valid anywhere.
// Two are assembled at runtime so that secret scanners do not mistake the source for a leak.
const SECRETS = {
  jwt: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
  aws: 'AKIAIOSFODNN7EXAMPLE',
  github: 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123',
  stripe: ['sk', 'live', '51HcmVDJp2KQ0NoTREALabcdef'].join('_'),
  google: 'AIzaSyD-EXAMPLE-not-a-real-key-123456789',
  slack: ['xoxb', '123456789012', '1234567890123', 'EXAMPLEexample'].join('-'),
  anthropic: 'sk-ant-api03-EXAMPLEexampleEXAMPLEexample0000',
  openai: 'sk-proj-EXAMPLEexampleEXAMPLE0000000000',
};

describe('sha256', () => {
  it('matches the standard test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('a'.repeat(1000))).toBe(
      '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3',
    );
    // RFC 4231 test case 2
    expect(hmacSha256Hex(new TextEncoder().encode('Jefe'), 'what do ya want for nothing?')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );
  });

  const bytes = (length: number, seed: number) =>
    Uint8Array.from({ length }, (_, i) => (i * 167 + seed * 31 + 11) & 255);
  const hex = (data: Uint8Array) => Buffer.from(data).toString('hex');

  it('agrees with node:crypto for every length across several blocks', () => {
    for (let length = 0; length <= 320; length++) {
      const data = bytes(length, length);
      expect(hex(sha256(data)), `length ${length}`).toBe(
        createHash('sha256').update(data).digest('hex'),
      );
    }
    expect(sha256Hex('čćžšđ 🙂')).toBe(createHash('sha256').update('čćžšđ 🙂').digest('hex'));
  });

  it('computes HMAC like node:crypto and Web Crypto for short, block-sized and long keys', async () => {
    for (const keyLength of [1, 20, 32, 63, 64, 65, 131]) {
      const key = bytes(keyLength, 1);
      const webKey = await crypto.subtle.importKey(
        'raw',
        key,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
        const message = bytes(length, 2);
        const label = `key ${keyLength}, message ${length}`;
        const expected = createHmac('sha256', key).update(message).digest('hex');
        expect(hex(hmacSha256(key, message)), label).toBe(expected);
        expect(hex(new Uint8Array(await crypto.subtle.sign('HMAC', webKey, message))), label).toBe(
          expected,
        );
      }
    }
  });
});

describe('Redactor.text', () => {
  const r = new Redactor({ ip: 'remove' });

  it('removes well-known secret formats', () => {
    for (const [name, secret] of Object.entries(SECRETS)) {
      const out = r.text(`token in message: ${secret} end`);
      expect(out, name).not.toContain(secret);
      expect(out).toContain('end');
    }
  });

  it('removes values of credential-bearing keys in key=value and JSON forms', () => {
    expect(r.text('login failed password=hunter2 user=bob')).toBe(
      'login failed password=[redacted] user=bob',
    );
    expect(r.text('{"api_key": "abc123", "page": 2}')).toBe('{"api_key": "[redacted]", "page": 2}');
    expect(r.text('Authorization: Bearer abc.def.ghi')).toBe('Authorization: Bearer [redacted]');
    expect(r.text('PHPSESSID=8f3k2l1m0n9b8v7c6x5z; theme=dark')).toBe(
      'PHPSESSID=[redacted]; theme=dark',
    );
  });

  it('looks inside the value of an ordinary key for a credential-bearing pair', () => {
    expect(r.text('- secret in .env: DB_PASSWORD=Example-not-real-1')).toBe(
      '- secret in .env: DB_PASSWORD=[redacted]',
    );
    expect(r.text('config: api_key=abc123, page: 2')).toBe('config: api_key=[redacted], page: 2');
    expect(r.text('step: build=ok')).toBe('step: build=ok');
  });

  it('redacts private keys, card numbers and emails', () => {
    expect(r.text('-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----')).toBe(
      '[private-key]',
    );
    expect(r.text('card 4111 1111 1111 1111 ok')).toBe('card [card] ok');
    expect(r.text('order 4111111111111112 ok')).toBe('order 4111111111111112 ok');
    expect(r.text('mail jane.doe@example.com now')).toBe('mail [email] now');
    expect(new Redactor({ email: 'mask' }).text('jane.doe@example.com')).toBe('j***@example.com');
  });

  it('sanitizes URLs and request targets inside text', () => {
    expect(
      r.text(
        'fetch https://bob:pw@api.example.com/v1/reset/9f86d081884c7d659a2feaa0c55ad015?token=abc&lang=en#access_token=xyz failed',
      ),
    ).toBe(
      'fetch https://api.example.com/v1/reset/[token]?token=[redacted]&lang=[redacted]#[redacted] failed',
    );
    expect(r.text('request: "GET /download?file=report.pdf&sig=abcdef HTTP/1.1"')).toBe(
      'request: "GET /download?file=[redacted]&sig=[redacted] HTTP/1.1"',
    );
  });

  it('keeps allowlisted query values', () => {
    const allow = new Redactor({ queryAllowlist: ['page', 'lang'] });
    expect(allow.url('https://x.example/s?q=secret&page=2&lang=sr')).toBe(
      'https://x.example/s?q=[redacted]&page=2&lang=sr',
    );
  });

  it('redacts user names in filesystem paths', () => {
    expect(r.text('in /home/jdoe/domains/example.com/public_html/index.php')).toBe(
      'in /home/[user]/domains/example.com/public_html/index.php',
    );
    expect(r.text('C:\\Users\\Jane\\AppData\\x.log')).toBe('C:\\Users\\[user]\\AppData\\x.log');
    expect(r.text('/Users/jane/Projects/app/src/x.ts')).toBe('/Users/[user]/Projects/app/src/x.ts');
    expect(r.text('cd /home/jdoe: permission denied')).toBe('cd /home/[user]: permission denied');
    expect(r.text('owner C:\\Users\\Jane')).toBe('owner C:\\Users\\[user]');
    expect(r.text('file:///home/jdoe/notes.txt')).toBe('file:///home/[user]/notes.txt');
  });

  it('leaves web paths that only contain "home" or "Users" alone', () => {
    // A segment inside a longer path, a URL path and a request target name pages, not people.
    expect(r.text('open() "/var/www/site/home/index.php" failed')).toBe(
      'open() "/var/www/site/home/index.php" failed',
    );
    expect(r.text('request: "GET /home/about HTTP/1.1"')).toBe(
      'request: "GET /home/about HTTP/1.1"',
    );
    expect(r.text('upstream /api/Users/42 timed out')).toBe('upstream /api/Users/42 timed out');
    expect(r.text('referrer: "https://www.example.com/home/sale"')).toBe(
      'referrer: "https://www.example.com/home/sale"',
    );
  });

  it('treats long hexadecimal tokens as secrets', () => {
    const hex = '3f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a';
    expect(r.text(`token ${hex} expired`)).toBe('token [secret] expired');
    // Short hexadecimal values such as error codes and commit abbreviations stay readable.
    expect(r.text('error 0x8007000e in build 3f9a8b7c')).toBe('error 0x8007000e in build 3f9a8b7c');
  });

  it('counts what it removed', () => {
    const counting = new Redactor({ ip: 'remove' });
    counting.text('a@b.example 203.0.113.9 password=x');
    expect(counting.counts()).toMatchObject({ email: 1, ip: 1, secret: 1 });
  });
});

describe('Redactor.text in the layouts logs use', () => {
  const r = new Redactor({ ip: 'remove' });

  it('reads arrow pairs from PHP, Ruby and Perl', () => {
    expect(r.text("context: ['user' => 'bob', 'password' => 'hunter2']")).toBe(
      "context: ['user' => 'bob', 'password' => '[redacted]']",
    );
    expect(r.text('{"password" => "hunter 2", :token => "abc"}')).toBe(
      '{"password" => "[redacted]", :token => "[redacted]"}',
    );
    expect(r.text('Array ( [user] => bob [password] => correct horse [remember] => 1 )')).toBe(
      'Array ( [user] => bob [password] => [redacted] [remember] => 1 )',
    );
    expect(r.text('    [api_key] => Zq7Kp2Lm9Xw')).toBe('    [api_key] => [redacted]');
  });

  it('reads XML elements and percent-encoded pairs', () => {
    expect(r.text('<auth><user>bob</user><password>hunter2</password></auth>')).toBe(
      '<auth><user>bob</user><password>[redacted]</password></auth>',
    );
    expect(r.text('<ns:Token type="x">abc</ns:Token>')).toBe(
      '<ns:Token type="x">[redacted]</ns:Token>',
    );
    expect(r.text('body: user%3Dbob%26password%3Dhunter2')).toBe(
      'body: user%3Dbob%26password%3D[redacted]',
    );
  });

  it('removes Authorization values and cookies written as JSON or header lines', () => {
    expect(r.text('{"Authorization":"Basic Zq7Kp2Lm9Xw","Accept":"*/*"}')).toBe(
      '{"Authorization":"Basic [redacted]","Accept":"*/*"}',
    );
    expect(r.text('"authorization": "Zq7Kp2"')).toBe('"authorization": "[redacted]"');
    expect(r.text(`Authorization: Bearer ${SECRETS.jwt} end`)).toBe(
      'Authorization: Bearer [secret] end',
    );
    expect(r.text('{"Authorization":["Bearer Zq7Kp2Lm9Xw"],"Accept":["*/*"]}')).toBe(
      '{"Authorization":["Bearer [redacted]"],"Accept":["*/*"]}',
    );
    expect(r.text('Cookie: theme=dark; prefs=Zq7Kp2Lm9Xw')).toBe('Cookie: [redacted]');
    expect(r.text('Set-Cookie: prefs=Zq7Kp2Lm9Xw; Path=/; HttpOnly')).toBe(
      'Set-Cookie: [redacted]',
    );
    expect(r.text('{"cookie":"prefs=Zq7Kp2Lm9Xw","host":"shop.example"}')).toBe(
      '{"cookie":"[redacted]","host":"shop.example"}',
    );
    expect(r.text('{"set-cookie":["a=1; Path=/","b=2"],"vary":"Accept"}')).toBe(
      '{"set-cookie":["[redacted]"],"vary":"Accept"}',
    );
    expect(r.text('the cookie banner was closed')).toBe('the cookie banner was closed');
  });

  it('finds addresses at the end of a sentence and e-mail addresses in encoded text', () => {
    expect(r.text('Connection closed by 203.0.113.7.')).toBe('Connection closed by [ip].');
    expect(r.text('release 1.2.3.4.5 and 203.0.113.7.example.net')).toBe(
      'release 1.2.3.4.5 and [ip].example.net',
    );
    expect(r.text('"email":"jane.doe%40example.com"')).toBe('"email":"[email]"');
    expect(new Redactor({ email: 'mask' }).text('to=jane%40example.com')).toBe(
      'to=j***%40example.com',
    );
  });

  it('finds user names in JSON-escaped Windows paths and random tokens after "="', () => {
    expect(r.text('"path":"C:\\\\Users\\\\bob\\\\AppData\\\\x.log"')).toBe(
      '"path":"C:\\\\Users\\\\[user]\\\\AppData\\\\x.log"',
    );
    expect(r.text('cache=ApToiR3d-AMx_Xqf4slTwd1rMMKyj8K6cvKhtYuC hit')).toBe('cache=[secret] hit');
  });
});

describe('Redactor.text on hostile input', () => {
  it('takes time in proportion to the line, whatever the line holds', () => {
    const r = new Redactor({ ip: 'remove' });
    const pad = ' '.repeat(200_000);
    const lines = [
      `[password] =>${pad}x`,
      `authorization:${pad},`,
      `Cookie:${pad}`,
      `<password${pad}`,
      `password=${pad}`,
      `${'a'.repeat(200_000)}@`,
      ':'.repeat(200_000),
      '1 '.repeat(100_000),
      `/home/${'x'.repeat(200_000)}`,
    ];
    const start = performance.now();
    for (const line of lines) r.text(line);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('Redactor.text on generated lines', () => {
  let seed = 20261217;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const pick = <T>(items: ArrayLike<T>): T => items[Math.floor(random() * items.length)]!;
  const chars = (alphabet: string, n: number) =>
    Array.from({ length: n }, () => pick(alphabet)).join('');
  const AN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const B64 = `${AN}_-`;
  const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const card = () => {
    const digits = [4, ...Array.from({ length: 14 }, () => Math.floor(random() * 10))];
    let sum = 0;
    digits.forEach((d, i) => {
      const x = i % 2 === 0 ? d * 2 : d;
      sum += x > 9 ? x - 9 : x;
    });
    return [...digits, (10 - (sum % 10)) % 10].join('');
  };

  // Values that are recognised wherever they appear.
  const recognisable: Record<string, () => string> = {
    jwt: () => `eyJ${chars(B64, 20)}.eyJ${chars(B64, 30)}.${chars(B64, 43)}`,
    aws: () => `AKIA${chars(UPPER, 16)}`,
    github: () => `ghp_${chars(AN, 36)}`,
    stripe: () => `${['sk', 'live', ''].join('_')}${chars(AN, 24)}`,
    slack: () => `${['xoxb', ''].join('-')}${chars('0123456789', 12)}-${chars(AN, 24)}`,
    google: () => `AIza${chars(B64, 35)}`,
    openai: () => `sk-proj-${chars(B64, 40)}`,
    gitlab: () => `glpat-${chars(B64, 20)}`,
    random: () => chars(B64, 32 + Math.floor(random() * 32)),
    hex: () => chars('0123456789abcdef', 40),
    email: () => `${chars('abcdefgh', 5)}.${chars('ijklmn', 4)}@mail.example.com`,
    ipv4: () => `${pick(['192.0.2', '198.51.100', '203.0.113'])}.${1 + Math.floor(random() * 250)}`,
    ipv6: () => `2001:db8:${chars('123456789abcdef', 4)}::${chars('123456789abcdef', 2)}`,
    card,
  };
  const anywhere: ((v: string) => string)[] = [
    (v) => `message ${v} end`,
    (v) => `(${v})`,
    (v) => `[${v}]`,
    (v) => `<${v}>`,
    (v) => `"${v}",`,
    (v) => `'${v}';`,
    (v) => `seen ${v}.`,
    (v) => `id=${v}&`,
    (v) => `ünïcödé ${v} 🙂`,
    (v) => `\t${v}\t`,
    (v) => `{"data":{"value":"${v}"}}`,
    (v) => `https://api.example.com/v1/items?id=7&q=${v}&page=2`,
    (v) => `"GET /search?q=${v} HTTP/1.1" 200`,
    (v) => `"POST /cb?next=${encodeURIComponent(`https://x.example/?q=${v}`)} HTTP/1.1"`,
    (v) => `PHP Fatal error: Uncaught Exception: bad value ${v} in /var/www/app.php:12`,
    (v) => `Error: failed for ${v}\n    at handler (/srv/app/index.js:10:5)`,
  ];
  // Values that only their key gives away.
  const keys = [
    'password',
    'pwd',
    'passwd',
    'client_secret',
    'access_token',
    'api_key',
    'x-api-key',
    'session_id',
    'auth',
    'private_key',
    'DB_PASSWORD',
    'AWS_SECRET_ACCESS_KEY',
    'signature',
    'csrf',
  ];
  const plain = () => pick(['hunter2', chars('abcdefghijklmnop', 8), chars(AN, 12), 'P@ss-w0rd!']);
  const keyed: ((k: string, v: string) => string)[] = [
    (k, v) => `${k}=${v}`,
    (k, v) => `${k}: ${v}`,
    (k, v) => `"${k}": "${v}"`,
    (k, v) => `{"user":{"${k}":"${v}"}}`,
    (k, v) => `${k} = '${v}'`,
    (k, v) => `?${k}=${v}&x=1`,
    (k, v) => `--${k}=${v}`,
    (k, v) => `export ${k}=${v}`,
    (k, v) => `'${k}' => '${v}',`,
    (k, v) => `[${k}] => ${v}`,
    (k, v) => `<${k}>${v}</${k}>`,
    (k, v) => `${k}%3D${v}`,
  ];
  const credentialLines: ((v: string) => string)[] = [
    (v) => `Authorization: Bearer ${v}`,
    (v) => `"Authorization": "Bearer ${v}"`,
    (v) => `authorization=Basic ${v}`,
    (v) => `Cookie: theme=dark; prefs=${v}`,
    (v) => `Set-Cookie: prefs=${v}; Path=/`,
    (v) => `{"headers":{"cookie":"prefs=${v}"}}`,
  ];
  const homes: ((user: string) => string)[] = [
    (u) => `open /home/${u}/app/x.php`,
    (u) => `at Object.<anonymous> (/Users/${u}/proj/a.js:1:1)`,
    (u) => `C:\\Users\\${u}\\AppData\\x.log`,
    (u) => `"file":"C:\\\\Users\\\\${u}\\\\x.log"`,
    (u) => `cwd=/home/${u}`,
  ];

  it('lets no generated secret, address or user name through', () => {
    const r = new Redactor({ ip: 'pseudonymize' }, new Uint8Array(32).fill(5));
    const leaks: string[] = [];
    const check = (value: string, line: string) => {
      if (r.text(line).includes(value)) leaks.push(line);
    };
    for (let round = 0; round < 25; round++) {
      for (const make of Object.values(recognisable))
        for (const layout of anywhere) {
          const value = make();
          check(value, layout(value));
        }
      for (const key of keys)
        for (const layout of keyed) {
          const value = plain();
          check(value, layout(key, value));
        }
      for (const layout of credentialLines) {
        const value = chars(AN, 10);
        check(value, layout(value));
      }
      for (const layout of homes) {
        const user = `user${chars('abcdefgh', 4)}`;
        check(user, layout(user));
      }
    }
    expect(leaks).toEqual([]);
  });
});

describe('IP handling', () => {
  it('pseudonymizes consistently within one redactor and differently across keys', () => {
    const a = new Redactor({ ip: 'pseudonymize' }, new Uint8Array(32).fill(1));
    const b = new Redactor({ ip: 'pseudonymize' }, new Uint8Array(32).fill(2));
    expect(a.ip('203.0.113.9')).toBe(a.ip('203.0.113.9'));
    expect(a.ip('203.0.113.9')).toMatch(/^ip-[0-9a-f]{16}$/);
    expect(a.ip('203.0.113.9')).not.toBe(a.ip('203.0.113.10'));
    expect(a.ip('203.0.113.9')).not.toBe(b.ip('203.0.113.9'));
  });

  it('keeps pseudonyms of different addresses apart in logs with many clients', () => {
    const r = new Redactor({ ip: 'pseudonymize' }, new Uint8Array(32).fill(3));
    const seen = new Set<string>();
    for (let i = 0; i < 200_000; i++) seen.add(r.ip(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`));
    expect(seen.size).toBe(200_000);
  });

  it('truncates to the network', () => {
    const t = new Redactor({ ip: 'truncate' });
    expect(t.ip('203.0.113.9')).toBe('203.0.113.0/24');
    expect(t.ip('2001:db8:1234:5678::1')).toBe('2001:db8:1234::/48');
    expect(t.text('client 198.51.100.77 and 2001:db8:abcd:12::9')).toBe(
      'client 198.51.100.0/24 and 2001:db8:abcd::/48',
    );
    // A mapped address is truncated once, as its IPv4 network, and counted once.
    const mapped = new Redactor({ ip: 'truncate' });
    expect(mapped.text('client ::ffff:203.0.113.7')).toBe('client 203.0.113.0/24');
    expect(mapped.counts()).toMatchObject({ ip: 1 });
  });

  it('removes an address after a word that only ends in "ver"', () => {
    expect(
      new Redactor({ ip: 'remove' }).text('server 203.0.113.7, driver 203.0.113.8, ver 3.2.1.0'),
    ).toBe('server [ip], driver [ip], ver 3.2.1.0');
  });

  it('replaces IPv4-mapped IPv6 addresses whole, with the pseudonym of the IPv4 address', () => {
    const a = new Redactor({ ip: 'pseudonymize' }, new Uint8Array(32).fill(1));
    const pseudonym = a.ip('203.0.113.7');
    expect(a.text('remote ::ffff:203.0.113.7 connected')).toBe(`remote ${pseudonym} connected`);
    expect(a.text('"remoteAddress":"::ffff:203.0.113.7"')).toBe(`"remoteAddress":"${pseudonym}"`);
  });

  it('finds addresses directly after a colon', () => {
    expect(new Redactor({ ip: 'remove' }).text('ip:203.0.113.7 client_ip:2001:db8::7')).toBe(
      'ip:[ip] client_ip:[ip]',
    );
  });

  it('keeps the port of an IPv6 client written as Apache 2.4 writes it', () => {
    expect(new Redactor({ ip: 'remove' }).text('[client 2001:db8::1:51234] AH01630: denied')).toBe(
      '[client [ip]:51234] AH01630: denied',
    );
  });

  it('leaves version numbers and times alone', () => {
    expect(new Redactor({ ip: 'remove' }).text('version: 3.2.1.0, ver=4.3.2.1')).toBe(
      'version: 3.2.1.0, ver=4.3.2.1',
    );
    expect(new Redactor({ ip: 'remove' }).text('MAC 00:1a:2b:3c:4d:5e at 10:11:12:13')).toBe(
      'MAC 00:1a:2b:3c:4d:5e at 10:11:12:13',
    );
    expect(new Redactor({ ip: 'remove' }).text('nginx/1.25.3 at 10:11:12 version 3.2.1.0')).toBe(
      'nginx/1.25.3 at 10:11:12 version 3.2.1.0',
    );
  });
});

describe('sanitizeHar', () => {
  const har = {
    log: {
      version: '1.2',
      creator: { name: 'test', version: '1' },
      comment: 'free text with jane@example.com',
      pages: [
        {
          id: 'p1',
          title: 'https://shop.example/account?session=abc',
          startedDateTime: '2024-03-05T10:00:00.000Z',
          pageTimings: { onLoad: 10 },
        },
      ],
      entries: [
        {
          pageref: 'p1',
          startedDateTime: '2024-03-05T10:00:00.000Z',
          time: 50,
          serverIPAddress: '203.0.113.9',
          _initiator: {
            type: 'script',
            stack: { callFrames: [{ url: 'https://shop.example/app.js?v=1' }] },
          },
          _webSocketMessages: [{ data: 'secret frame' }],
          request: {
            method: 'POST',
            url: 'https://shop.example/api/login?redirect=/account',
            httpVersion: 'HTTP/1.1',
            headers: [
              { name: 'Authorization', value: 'Bearer abc.def' },
              { name: 'Cookie', value: 'sid=123; theme=dark' },
              { name: 'Accept', value: 'application/json' },
              { name: 'X-Custom-Thing', value: 'opaque' },
            ],
            queryString: [{ name: 'redirect', value: '/account' }],
            cookies: [{ name: 'sid', value: '123' }],
            postData: { mimeType: 'application/json', text: '{"password":"hunter2"}' },
            headersSize: 300,
            bodySize: 22,
          },
          response: {
            status: 200,
            statusText: 'OK',
            httpVersion: 'HTTP/1.1',
            headers: [
              { name: 'Set-Cookie', value: 'sid=456; HttpOnly' },
              { name: 'Content-Type', value: 'application/json' },
              { name: 'Location', value: 'https://shop.example/next?code=xyz' },
            ],
            cookies: [{ name: 'sid', value: '456', httpOnly: true }],
            content: {
              size: 30,
              mimeType: 'application/json',
              text: '{"token":"t-123"}',
              encoding: 'base64',
            },
            redirectURL: '',
            headersSize: 200,
            bodySize: 30,
          },
          cache: {},
          timings: { send: 1, wait: 40, receive: 9 },
        },
      ],
    },
  };

  it('removes bodies, credentials and unknown fields by default', () => {
    const redactor = new Redactor({ ip: 'remove' });
    const out = sanitizeHar(har, redactor);
    const text = JSON.stringify(out);
    for (const leak of [
      'hunter2',
      't-123',
      'abc.def',
      'sid=123',
      '456',
      'secret frame',
      'jane@example.com',
      'session=abc',
      'code=xyz',
      '203.0.113.9',
      'opaque',
    ]) {
      expect(text, leak).not.toContain(leak);
    }
    const entry = out.log.entries[0]!;
    expect(entry.request.headers).toContainEqual({ name: 'Authorization', value: '[redacted]' });
    expect(entry.request.headers).toContainEqual({ name: 'Accept', value: 'application/json' });
    expect(entry.request.cookies).toEqual([{ name: 'sid', value: '[redacted]' }]);
    expect(entry.request.postData).toEqual({ mimeType: 'application/json', text: '' });
    expect(entry.response.content).toEqual({ size: 30, mimeType: 'application/json' });
    expect(entry.timings).toEqual({ send: 1, wait: 40, receive: 9 });
    expect((out.log as Record<string, unknown>).comment).toBeUndefined();
    expect(redactor.counts()).toMatchObject({ body: 2, cookie: 2 });
  });

  it('keeps allowlisted query values except for credential-bearing names', () => {
    const entry = har.log.entries[0]!;
    const withToken = {
      log: {
        ...har.log,
        entries: [
          {
            ...entry,
            request: {
              ...entry.request,
              queryString: [
                { name: 'redirect', value: '/account' },
                { name: 'access_token', value: 'tok-9' },
              ],
            },
          },
        ],
      },
    };
    const out = sanitizeHar(
      withToken,
      new Redactor({ queryAllowlist: ['redirect', 'access_token'] }),
    );
    expect(out.log.entries[0]!.request.queryString).toEqual([
      { name: 'redirect', value: '/account' },
      { name: 'access_token', value: '[redacted]' },
    ]);
  });

  it('keeps the HAR shape valid for tools that read it', () => {
    const out = sanitizeHar(har, new Redactor());
    expect(out.log.version).toBe('1.2');
    expect(Array.isArray(out.log.entries)).toBe(true);
    expect(out.log.entries[0]!.request.method).toBe('POST');
    expect(out.log.entries[0]!.response.status).toBe(200);
  });
});
