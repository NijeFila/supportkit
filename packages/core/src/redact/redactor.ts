import { isTokenLike } from '../access/normalize.js';
import { parseIp } from '../crawlers/ip.js';
import { hmacSha256Hex } from './sha256.js';

export interface RedactionOptions {
  /**
   * `pseudonymize` (default) replaces each address with a keyed hash that is stable within one
   * report but cannot be reversed by its readers; `truncate` keeps the /24 (IPv4) or /48 (IPv6)
   * network; `remove` drops it; `keep` leaves it (the report then contains personal data).
   */
  ip: 'pseudonymize' | 'truncate' | 'remove' | 'keep';
  email: 'remove' | 'mask' | 'keep';
  /** Query parameter values are removed unless the parameter name is allowlisted. */
  queryAllowlist: string[];
  /** Replace user names in /home/<user>/, /Users/<user>/ and C:\Users\<user>\ paths. */
  userPaths: boolean;
  /** Header names whose values may be shared unchanged (case-insensitive). */
  headerAllowlist: string[];
  /** Values of headers that are neither allowlisted nor known to be sensitive. */
  unknownHeaders: 'remove' | 'sanitize';
}

/** Headers whose values describe content, caching or the protocol, not the person. */
export const SAFE_HEADERS = [
  'accept',
  'accept-encoding',
  'accept-language',
  'accept-ranges',
  'age',
  'alt-svc',
  'cache-control',
  'cf-cache-status',
  'cf-ray',
  'connection',
  'content-encoding',
  'content-language',
  'content-length',
  'content-type',
  'date',
  'etag',
  'expires',
  'host',
  'keep-alive',
  'last-modified',
  'pragma',
  'priority',
  'retry-after',
  'server',
  'server-timing',
  'strict-transport-security',
  'timing-allow-origin',
  'transfer-encoding',
  'upgrade-insecure-requests',
  'user-agent',
  'vary',
  'via',
  'x-cache',
  'x-cache-status',
  'x-content-type-options',
  'x-frame-options',
  'x-powered-by',
  'x-request-id',
  'x-xss-protection',
  'access-control-allow-origin',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-allow-credentials',
  'access-control-expose-headers',
  'access-control-max-age',
  'access-control-request-method',
  'access-control-request-headers',
  'origin',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-user',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'content-security-policy',
  'referrer-policy',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
  'permissions-policy',
  'link',
  'location',
  'referer',
  'content-disposition',
];

/** Headers that carry credentials or identify the client; values are always removed or masked. */
const SECRET_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'x-auth-token',
  'x-access-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-amz-security-token',
  'x-goog-api-key',
  'authentication',
  'x-session-id',
  'x-refresh-token',
  'x-id-token',
]);
const IP_HEADERS = new Set([
  'x-forwarded-for',
  'x-real-ip',
  'cf-connecting-ip',
  'true-client-ip',
  'x-client-ip',
  'forwarded',
  'x-cluster-client-ip',
]);
const URL_HEADERS = new Set(['location', 'referer', 'link', 'content-location']);

export const DEFAULT_REDACTION: Readonly<RedactionOptions> = Object.freeze({
  ip: 'pseudonymize',
  email: 'remove',
  queryAllowlist: [],
  userPaths: true,
  headerAllowlist: SAFE_HEADERS,
  unknownHeaders: 'remove',
});

export type RedactionCategory =
  | 'secret'
  | 'ip'
  | 'email'
  | 'query'
  | 'path-token'
  | 'url-credentials'
  | 'card'
  | 'user-path'
  | 'cookie'
  | 'header'
  | 'body'
  | 'fragment'
  | 'user';

const SENSITIVE_KEY_EXACT =
  /^(auth|sid|sig|pin|pwd|pass|session|jwt|otp|code_verifier|wordpress_logged_in.*|wordpress_sec.*|wp-postpass.*)$/;
const SENSITIVE_KEY_SUFFIX =
  /(passwd|password|passphrase|secret|token|api[-_]?key|apikey|access[-_]?key|private[-_]?key|credential|credentials|session[-_]?id|sessid|signature|csrf|xsrf|_session|\.sid)$/;

export function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase();
  return SENSITIVE_KEY_EXACT.test(k) || SENSITIVE_KEY_SUFFIX.test(k);
}

/** Formats with a recognisable shape. Generic high-entropy detection backs these up. */
const SECRET_PATTERNS: RegExp[] = [
  /\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]{5,}/g, // JWT
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key id
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, // Slack
  /\b(?:sk|rk|pk)_(?:live|test)_[0-9A-Za-z]{10,}\b/g, // Stripe
  /\bAIza[0-9A-Za-z_-]{30,}/g, // Google API key
  /\bsk-ant-[A-Za-z0-9_-]{20,}/g, // Anthropic
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, // OpenAI-style
  /\bnpm_[A-Za-z0-9]{30,}\b/g,
  /\bSG\.[\w-]{16,}\.[\w-]{20,}/g, // SendGrid
  /\bkey-[0-9a-z]{32}\b/g, // Mailgun
  /\bglpat-[A-Za-z0-9_-]{20,}/g, // GitLab
];

const PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>\\`]+/gi;
const REQUEST_TARGET =
  /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CONNECT|TRACE|PROPFIND|PROPPATCH|MKCOL|COPY|MOVE|LOCK|UNLOCK)\s(\/[^\s"]*)/g;
const AUTH_SCHEME =
  /\b(authorization|proxy-authorization)(["']?\s*[:=]\s*(?:\[\s*)?["']?)(?:(bearer|basic|digest|token|negotiate|ntlm)(\s+))?(\[[a-z-]+\]|[^\s,;"'[\]]+)/gi;
/** A Cookie or Set-Cookie value: a header line to its end, a quoted string or a JSON array. */
const COOKIE_HEADER =
  /(["']?)\b(set-cookie|cookie)\1(\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'[^']*'|\[(?:[^\]"]|"(?:[^"\\]|\\.)*")*\]|[^\r\n"]+)/gi;
/** `key=value`, `key: value`, `'key' => value` (PHP, Ruby, Perl) and `key%3Dvalue`. */
const KEY_VALUE =
  /(["']?)([A-Za-z_][\w.-]{0,63})\1(\s*(?:=>|[:=]|%3[dD])\s*)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;&}\][][^\s,;&}\]]*)/g;
/** An element of PHP's print_r output; the value runs to the next element or the line end. */
const PRINT_R = /\[(["']?)([A-Za-z_][\w.-]{0,63})\1\](\s*=>[ \t]*)(\S+(?:[ \t]+(?![[)])\S+)*)/g;
const XML_ELEMENT = /<([A-Za-z_][\w.:-]{0,63})(\s[^<>]*)?>([^<]+)<\/\1>/g;
const EMAIL = /\b[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;
/** A dot after the address ends a sentence; a dot and a digit continue a version number. */
const IPV4 = /(?<![\w./])(?:\d{1,3}\.){3}\d{1,3}(?!\w|\.\d)/g;
/**
 * A home directory at the start of an absolute path. "/var/www/home/x", "/api/Users/42" and URL
 * paths continue a longer path, and a request target ("GET /home/about") names a page; neither
 * holds a user name.
 */
const HOME_PATH =
  /(?<![\w.~%-])(?<!\b(?:GET|HEAD|POST|PUT|DELETE|PATCH|OPTIONS|CONNECT|TRACE|PROPFIND) )(\/home\/|\/Users\/)([^/\s"'():;,]+)/g;
/**
 * IPv6, including forms that end in an IPv4 address (`::ffff:203.0.113.7`). A colon right after
 * a name (`client_ip:2001:db8::7`) separates a key from the address rather than belonging to it.
 */
const IPV6_CANDIDATE =
  /(?:(?<![\w:.])|(?<=[A-Za-z_]:))(?:[0-9a-fA-F:]*:(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]{6,})(?:%\w+)?(?![\w:]|\.\d)/g;
const VERSION_BEFORE = /\b(?:version|ver)\s*[:=]?\s*$/i;
const CARD = /\b(?:\d[ -]?){12,18}\d\b/g;
// '/' is left out so long file paths are not mistaken for tokens.
const HIGH_ENTROPY = /(?<![\w/+-])[A-Za-z0-9+_-]{32,}={0,2}(?![\w+=-])/g;
/** Markers that an earlier pass wrote, such as `[redacted]`. */
const MARKER = /^["']?\[[a-z-]+\]["']?$/;

function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / text.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

function randomKey(): Uint8Array {
  const key = new Uint8Array(32);
  crypto.getRandomValues(key);
  return key;
}

/**
 * Removes sensitive values from text, URLs, headers and addresses.
 *
 * It works structurally where it can (parsing URLs and headers, recognising credential-bearing
 * keys) and falls back to patterns for known secret formats and long random-looking tokens.
 * No automated redaction is complete: callers must show a preview and say so.
 */
export class Redactor {
  readonly options: RedactionOptions;
  private readonly key: Uint8Array;
  private readonly tally = new Map<RedactionCategory, number>();
  private readonly ipCache = new Map<string, string>();
  private readonly allowedQuery: Set<string>;
  private readonly allowedHeaders: Set<string>;

  constructor(options: Partial<RedactionOptions> = {}, key: Uint8Array = randomKey()) {
    this.options = { ...DEFAULT_REDACTION, ...options };
    this.key = key;
    this.allowedQuery = new Set(this.options.queryAllowlist.map((k) => k.toLowerCase()));
    this.allowedHeaders = new Set(this.options.headerAllowlist.map((h) => h.toLowerCase()));
  }

  private count(category: RedactionCategory, n = 1): void {
    this.tally.set(category, (this.tally.get(category) ?? 0) + n);
  }

  counts(): Partial<Record<RedactionCategory, number>> {
    return Object.fromEntries(this.tally);
  }

  /** Records a removal made by a caller (bodies, cookies) so the summary stays complete. */
  note(category: RedactionCategory, n = 1): void {
    this.count(category, n);
  }

  ip(address: string): string {
    const mode = this.options.ip;
    if (mode === 'keep') return address;
    const cached = this.ipCache.get(address);
    if (cached) {
      this.count('ip');
      return cached;
    }
    const parsed = parseIp(address);
    let out: string;
    if (!parsed) out = mode === 'remove' ? '[ip]' : address;
    else if (mode === 'remove') out = '[ip]';
    else if (mode === 'pseudonymize')
      out = `ip-${hmacSha256Hex(this.key, parsed.version === 4 ? `4:${parsed.value}` : `6:${parsed.value}`).slice(0, 16)}`;
    else if (parsed.version === 4) {
      const v = parsed.value;
      out = `${(v >>> 24) & 255}.${(v >>> 16) & 255}.${(v >>> 8) & 255}.0/24`;
    } else {
      const groups = [];
      for (let shift = 112n; shift >= 80n; shift -= 16n)
        groups.push(((parsed.value >> shift) & 0xffffn).toString(16));
      out = `${groups.join(':')}::/48`;
    }
    if (this.ipCache.size > 50_000) this.ipCache.clear();
    this.ipCache.set(address, out);
    this.count('ip');
    return out;
  }

  email(address: string): string {
    if (this.options.email === 'keep') return address;
    this.count('email');
    if (this.options.email === 'remove') return '[email]';
    const at = address.search(/@|%40/);
    return `${address[0]}***${address.slice(at)}`;
  }

  /** Query string (without `?`): names kept, values removed unless allowlisted or empty. */
  private query(query: string): string {
    return query
      .split('&')
      .map((pair) => {
        const eq = pair.indexOf('=');
        if (eq === -1) return pair;
        const name = pair.slice(0, eq);
        const value = pair.slice(eq + 1);
        if (!value) return pair;
        let decoded = name;
        try {
          decoded = decodeURIComponent(name);
        } catch {
          // Keep the raw name.
        }
        if (this.allowedQuery.has(decoded.toLowerCase()) && !isSensitiveKey(decoded)) return pair;
        this.count('query');
        return `${name}=[redacted]`;
      })
      .join('&');
  }

  private pathSegments(path: string): string {
    return path
      .split('/')
      .map((segment) => {
        if (!segment) return segment;
        let decoded = segment;
        try {
          decoded = decodeURIComponent(segment);
        } catch {
          // Malformed escapes are left as they are.
        }
        if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(decoded)) return this.email(decoded);
        if (
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) ||
          (/^[0-9a-f]{24,}$/i.test(segment) && /\d/.test(segment)) ||
          isTokenLike(segment)
        ) {
          this.count('path-token');
          return '[token]';
        }
        return segment;
      })
      .join('/');
  }

  /** A path with optional query, as written in request lines: `/a/b?x=1`. */
  target(target: string): string {
    const hash = target.indexOf('#');
    let rest = hash === -1 ? target : target.slice(0, hash);
    const fragment = hash === -1 ? '' : '#[redacted]';
    if (fragment) this.count('fragment');
    const q = rest.indexOf('?');
    const path = q === -1 ? rest : rest.slice(0, q);
    rest = this.pathSegments(path) + (q === -1 ? '' : `?${this.query(rest.slice(q + 1))}`);
    return rest + fragment;
  }

  url(url: string): string {
    const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)(.*)$/i.exec(url);
    if (!m) return url.startsWith('/') ? this.target(url) : this.text(url);
    let authority = m[2]!;
    const at = authority.lastIndexOf('@');
    if (at !== -1) {
      authority = authority.slice(at + 1);
      this.count('url-credentials');
    }
    const host = authority.replace(/:\d+$/, '');
    if (parseIp(host.replace(/^\[|\]$/g, '')))
      authority = authority.replace(host, this.ip(host.replace(/^\[|\]$/g, '')));
    return `${m[1]!.toLowerCase()}${authority}${m[3] ? this.target(m[3]) : ''}`;
  }

  /** User-Agent strings are kept except for embedded secrets and addresses. */
  userAgent(ua: string): string {
    return this.ipsIn(this.secretsIn(ua));
  }

  header(name: string, value: string): string {
    const lower = name.toLowerCase();
    if (SECRET_HEADERS.has(lower)) {
      this.count(lower.includes('cookie') ? 'header' : 'secret');
      return '[redacted]';
    }
    if (IP_HEADERS.has(lower)) return this.ipsIn(value);
    if (URL_HEADERS.has(lower))
      return lower === 'link'
        ? value.replace(/<([^>]+)>/g, (_, u: string) => `<${this.url(u)}>`)
        : this.url(value);
    if (this.allowedHeaders.has(lower)) return value;
    this.count('header');
    return this.options.unknownHeaders === 'remove' ? '[redacted]' : this.text(value);
  }

  private secretsIn(text: string): string {
    let out = text.replace(PRIVATE_KEY, () => {
      this.count('secret');
      return '[private-key]';
    });
    for (const pattern of SECRET_PATTERNS) {
      out = out.replace(pattern, () => {
        this.count('secret');
        return '[secret]';
      });
    }
    return out;
  }

  /**
   * Values of credential-bearing keys. An ordinary key's value can hold a pair of its own
   * (`env: DB_PASSWORD=…`), so such a value is read again, a few levels deep at most.
   */
  private keyValuesIn(text: string, depth: number): string {
    return text.replace(
      KEY_VALUE,
      (match, quote: string, key: string, sep: string, value: string) => {
        if (MARKER.test(value)) return match;
        if (!isSensitiveKey(key)) {
          return depth < 3 && /[:=]|%3[dD]/.test(value)
            ? `${quote}${key}${quote}${sep}${this.keyValuesIn(value, depth + 1)}`
            : match;
        }
        this.count('secret');
        const q = value[0] === '"' || value[0] === "'" ? value[0] : '';
        return `${quote}${key}${quote}${sep}${q}[redacted]${q}`;
      },
    );
  }

  /** Cookie headers name arbitrary cookies, so the whole value goes. */
  private cookiesIn(text: string): string {
    return text.replace(
      COOKIE_HEADER,
      (match, quote: string, name: string, sep: string, value: string) => {
        // A quoted name is a JSON key; a bare value there (null, a number) carries nothing.
        if (MARKER.test(value.trim()) || (quote && !/^["'[]/.test(value))) return match;
        this.count('cookie');
        const replacement = value.startsWith('[')
          ? '["[redacted]"]'
          : /^["']/.test(value)
            ? `${value[0]}[redacted]${value[0]}`
            : '[redacted]';
        return `${quote}${name}${quote}${sep}${replacement}`;
      },
    );
  }

  private printRIn(text: string): string {
    return text.replace(
      PRINT_R,
      (match, quote: string, key: string, sep: string, value: string) => {
        if (!value || MARKER.test(value) || !isSensitiveKey(key)) return match;
        this.count('secret');
        return `[${quote}${key}${quote}]${sep}[redacted]`;
      },
    );
  }

  private xmlIn(text: string): string {
    return text.replace(
      XML_ELEMENT,
      (match, name: string, attributes: string | undefined, content: string) => {
        const local = name.slice(name.lastIndexOf(':') + 1);
        if (MARKER.test(content) || !isSensitiveKey(local)) return match;
        this.count('secret');
        return `<${name}${attributes ?? ''}>[redacted]</${name}>`;
      },
    );
  }

  /** The replacement for an IPv6-shaped candidate, or undefined when it is not an address. */
  private ipv6(candidate: string): string | undefined {
    if (!/\d/.test(candidate) || candidate.split(':').length < 3) return undefined;
    if (parseIp(candidate)) return this.ip(candidate);
    // Apache 2.4 writes IPv6 clients with the port appended: [client 2001:db8::1:51234].
    const port = /:(\d{1,5})$/.exec(candidate);
    const address = port ? candidate.slice(0, port.index) : '';
    return port && parseIp(address)?.version === 6 ? `${this.ip(address)}:${port[1]!}` : undefined;
  }

  private ipsIn(text: string): string {
    if (this.options.ip === 'keep') return text;
    // Both passes read the original text: an IPv4-mapped address is replaced whole, and its IPv4
    // tail, or the network a replacement wrote ("203.0.113.0/24"), is never matched again.
    const edits: { start: number; end: number; value: string }[] = [];
    for (const m of text.matchAll(IPV6_CANDIDATE)) {
      const value = this.ipv6(m[0]);
      if (value !== undefined) edits.push({ start: m.index, end: m.index + m[0].length, value });
    }
    const replaced = edits.length;
    for (const m of text.matchAll(IPV4)) {
      const start = m.index;
      const end = start + m[0].length;
      if (edits.some((e, i) => i < replaced && start < e.end && end > e.start)) continue;
      // "version 3.2.1.0" and "ver: 3.2.1.0" are versions, not addresses; "server 3.2.1.0" is one.
      const before = text.slice(Math.max(0, start - 12), start);
      if (VERSION_BEFORE.test(before) || !parseIp(m[0])) continue;
      edits.push({ start, end, value: this.ip(m[0]) });
    }
    if (edits.length === 0) return text;
    edits.sort((a, b) => a.start - b.start);
    let out = '';
    let at = 0;
    for (const e of edits) {
      out += text.slice(at, e.start) + e.value;
      at = e.end;
    }
    return out + text.slice(at);
  }

  /** Free text: log messages, sample lines, stack traces. */
  text(input: string): string {
    let out = this.secretsIn(input);
    out = out.replace(URL_IN_TEXT, (url) => {
      const trailing = /[).,;:!?]+$/.exec(url)?.[0] ?? '';
      return this.url(url.slice(0, url.length - trailing.length)) + trailing;
    });
    out = out.replace(
      REQUEST_TARGET,
      (_, method: string, target: string) => `${method} ${this.target(target)}`,
    );
    out = out.replace(
      AUTH_SCHEME,
      (_, name: string, sep: string, scheme = '', space = '', value: string) => {
        if (MARKER.test(value)) return `${name}${sep}${scheme}${space}${value}`;
        this.count('secret');
        return `${name}${sep}${scheme}${space}[redacted]`;
      },
    );
    out = this.cookiesIn(out);
    out = this.printRIn(out);
    out = this.xmlIn(out);
    out = this.keyValuesIn(out, 0);
    if (this.options.userPaths) {
      const user = (_: string, prefix: string) => {
        this.count('user-path');
        return `${prefix}[user]`;
      };
      out = out.replace(HOME_PATH, user);
      // One backslash as written, or two as JSON escapes it.
      out = out.replace(/([A-Za-z]:\\{1,2}Users\\{1,2})([^\\\s"'():;,]+)/g, user);
    }
    out = out.replace(CARD, (candidate) => {
      const digits = candidate.replace(/\D/g, '');
      // Card numbers start with 3–6; this keeps epoch timestamps and order ids out.
      if (digits.length < 13 || digits.length > 19 || !/^[3-6]/.test(digits) || !luhn(digits))
        return candidate;
      this.count('card');
      return '[card]';
    });
    out = out.replace(EMAIL, (email) => this.email(email));
    out = this.ipsIn(out);
    out = out.replace(HIGH_ENTROPY, (candidate) => {
      const classes = [/[a-z]/, /[A-Z]/, /\d/].filter((re) => re.test(candidate)).length;
      // Hexadecimal keys and ids carry at most 4 bits per character, so entropy cannot tell them
      // from words; mixing digits and letters over 32+ characters is enough, as in paths.
      const hex = /^[0-9a-f]+$/i.test(candidate);
      if (classes < 2 || (!hex && entropy(candidate) < 4)) return candidate;
      this.count('secret');
      return '[secret]';
    });
    return out;
  }
}
