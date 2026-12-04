export interface NormalizeOptions {
  /**
   * `keys` (default) keeps parameter names and drops values, so `/search?q=…&page=…` groups as
   * `/search?page&q`; `drop` removes the query; `full` keeps it verbatim (values may be private).
   */
  query?: 'keys' | 'drop' | 'full';
  /** Collapse purely numeric path segments to `:id`. */
  groupIds?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX = /^[0-9a-f]{16,}$/i;
const EMAIL = /^[^@/\s]+@[^@/\s]+\.[a-z]{2,}$/i;
const NUMERIC = /^\d+$/;

/**
 * Long, mixed-character segments are almost always tokens (password resets, signed downloads,
 * session ids). Replacing them keeps tables readable and keeps secrets out of reports.
 */
export function isTokenLike(segment: string): boolean {
  if (segment.length < 20) return false;
  if (!/^[A-Za-z0-9._~+=-]+$/.test(segment)) return false;
  const classes = [/[a-z]/, /[A-Z]/, /\d/].filter((re) => re.test(segment)).length;
  if (classes < 2) return false;
  // Readable slugs ("how-to-configure-nginx-reverse-proxy") are long too; tokens have few separators.
  const separators = (segment.match(/[-_.]/g) ?? []).length;
  return separators <= segment.length / 12 || /^eyJ/.test(segment);
}

function normalizeSegment(segment: string, groupIds: boolean): string {
  if (!segment) return segment;
  if (UUID.test(segment)) return ':uuid';
  if (HEX.test(segment) && /[a-f]/i.test(segment) && /\d/.test(segment)) return ':hex';
  if (EMAIL.test(decodeSafe(segment))) return ':email';
  if (groupIds && NUMERIC.test(segment)) return ':id';
  if (isTokenLike(segment)) return ':token';
  return segment.length > 200 ? `${segment.slice(0, 200)}…` : segment;
}

function decodeSafe(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function normalizeQuery(query: string, mode: NormalizeOptions['query']): string {
  if (!query || mode === 'drop') return '';
  if (mode === 'full') return `?${query}`;
  const keys = new Set<string>();
  for (const part of query.split('&')) {
    const key = part.split('=')[0];
    if (key) keys.add(key.length > 64 ? `${key.slice(0, 64)}…` : key);
    if (keys.size >= 20) break;
  }
  return keys.size ? `?${[...keys].sort().join('&')}` : '';
}

/**
 * Turns a logged request target into a grouping key: query values removed, token-like and
 * identifier segments replaced, credentials stripped from absolute-form targets.
 */
export function normalizeTarget(target: string, options: NormalizeOptions = {}): string {
  let origin = '';
  let rest = target;
  const absolute = /^([a-z][a-z0-9+.-]*:\/\/)(?:[^@/]*@)?([^/?#]*)(.*)$/i.exec(target);
  if (absolute) {
    origin = `${absolute[1]!.toLowerCase()}${absolute[2]!.toLowerCase()}`;
    rest = absolute[3] || '/';
  }
  const hash = rest.indexOf('#');
  if (hash !== -1) rest = rest.slice(0, hash);
  const q = rest.indexOf('?');
  const path = q === -1 ? rest : rest.slice(0, q);
  const query = q === -1 ? '' : rest.slice(q + 1);
  const groupIds = options.groupIds ?? false;
  const normalizedPath = path
    .split('/')
    .map((segment) => normalizeSegment(segment, groupIds))
    .join('/');
  return origin + normalizedPath.slice(0, 1024) + normalizeQuery(query, options.query ?? 'keys');
}

/** Path without query or origin, for rule matching. */
export function pathOf(target: string): string {
  const absolute = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(.*)$/i.exec(target);
  const rest = absolute ? absolute[1] || '/' : target;
  const end = rest.search(/[?#]/);
  return end === -1 ? rest : rest.slice(0, end);
}

export type SpecialFile = 'robots' | 'sitemaps' | 'feeds' | 'llms';

/** Files crawlers fetch to discover a site. Only the URL is classified; content is never read. */
export function specialFile(path: string): SpecialFile | undefined {
  const p = path.toLowerCase();
  if (p === '/robots.txt') return 'robots';
  if (
    /(^|\/)[^/]*sitemap[^/]*\.(xml|xml\.gz|txt)$/.test(p) ||
    p === '/sitemap' ||
    p === '/sitemap/'
  )
    return 'sitemaps';
  if (p === '/llms.txt' || p === '/llms-full.txt') return 'llms';
  if (
    /(^|\/)(feed|rss|atom)(\/|\.xml)?$/.test(p) ||
    /\.(rss|atom)$/.test(p) ||
    /(^|\/)[^/]*(product|merchant|catalog|shopping)[^/]*feed[^/]*\.(xml|csv|tsv|txt|json)$/.test(
      p,
    ) ||
    p === '/products.json'
  ) {
    return 'feeds';
  }
  return undefined;
}

/**
 * Paths automated scanners request to find leaked secrets or vulnerable software. A 404 is the
 * expected answer; a 200 deserves a look.
 */
const PROBES: [RegExp, 'secret' | 'software'][] = [
  [
    /^\/(\.env(\.[\w-]+)?|\.git\/(config|HEAD|index)|\.svn\/entries|\.hg\/|\.DS_Store|\.htpasswd|\.aws\/credentials|config\.json|credentials\.json|wp-config\.php\.(bak|old|save|swp|txt)|[\w-]*\.(sql|sql\.gz|bak|old|tar\.gz|tgz|zip|7z|rar))$/i,
    'secret',
  ],
  [
    /^\/(phpinfo\.php|info\.php|server-status|actuator(\/.*)?|\.well-known\/security\.txt\/\.\.)$/i,
    'secret',
  ],
  [
    /^\/(wp-login\.php|xmlrpc\.php|wp-admin\/(setup-config|install)\.php|phpmyadmin\/?.*|pma\/?|adminer\.php|vendor\/phpunit\/.*|cgi-bin\/.*|boaform\/.*|hnap1\/?|owa\/.*|solr\/.*|console\/?|\.vscode\/.*|telescope\/.*|_ignition\/.*)$/i,
    'software',
  ],
];

export function probeKind(path: string): 'secret' | 'software' | undefined {
  for (const [re, kind] of PROBES) if (re.test(path)) return kind;
  return undefined;
}
