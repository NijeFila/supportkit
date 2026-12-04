/**
 * Where each official crawler IP-range dataset is published, and how to read it. Core never fetches
 * anything; the CLI (`supportkit ranges --update`) and the maintainer script use this list.
 */
import type { RangeDatasetSnapshot } from './ranges.js';

export interface DatasetSource {
  id: string;
  operator: string;
  url: string;
  docs: string;
  /** `json` (default): {prefixes:[…]}; `sail`: TOML; `html-json`: JSON embedded in an HTML page. */
  format?: 'json' | 'sail' | 'html-json';
}

const GOOGLE_DOCS =
  'https://developers.google.com/search/docs/crawling-indexing/verifying-googlebot';

/** Every dataset an operator documents for verifying its crawlers. */
export const DATASET_SOURCES: readonly DatasetSource[] = [
  {
    id: 'google-common-crawlers',
    operator: 'Google',
    url: 'https://developers.google.com/static/crawling/ipranges/common-crawlers.json',
    docs: GOOGLE_DOCS,
  },
  {
    id: 'google-special-crawlers',
    operator: 'Google',
    url: 'https://developers.google.com/static/crawling/ipranges/special-crawlers.json',
    docs: GOOGLE_DOCS,
  },
  {
    id: 'google-user-triggered-fetchers',
    operator: 'Google',
    url: 'https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers.json',
    docs: GOOGLE_DOCS,
  },
  {
    id: 'google-user-triggered-fetchers-google',
    operator: 'Google',
    url: 'https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers-google.json',
    docs: GOOGLE_DOCS,
  },
  {
    id: 'google-user-triggered-agents',
    operator: 'Google',
    url: 'https://developers.google.com/static/crawling/ipranges/user-triggered-agents.json',
    docs: 'https://developers.google.com/search/docs/crawling-indexing/google-user-triggered-fetchers',
  },
  {
    id: 'bing-bingbot',
    operator: 'Microsoft',
    url: 'https://www.bing.com/toolbox/bingbot.json',
    docs: 'https://www.bing.com/webmasters/help/how-to-verify-bingbot-3905dc26',
  },
  {
    id: 'openai-gptbot',
    operator: 'OpenAI',
    url: 'https://openai.com/gptbot.json',
    docs: 'https://developers.openai.com/api/docs/bots',
  },
  {
    id: 'openai-searchbot',
    operator: 'OpenAI',
    url: 'https://openai.com/searchbot.json',
    docs: 'https://developers.openai.com/api/docs/bots',
  },
  {
    id: 'openai-chatgpt-user',
    operator: 'OpenAI',
    url: 'https://openai.com/chatgpt-user.json',
    docs: 'https://developers.openai.com/api/docs/bots',
  },
  {
    id: 'openai-adsbot',
    operator: 'OpenAI',
    url: 'https://openai.com/adsbot.json',
    docs: 'https://developers.openai.com/api/docs/bots',
  },
  {
    id: 'anthropic-bots',
    operator: 'Anthropic',
    url: 'https://claude.com/crawling/bots.json',
    docs: 'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler',
  },
  {
    id: 'anthropic-sail',
    operator: 'Anthropic',
    url: 'https://claude.com/.well-known/sail',
    docs: 'https://support.claude.com/en/articles/18234133-how-do-anthropic-hosted-browsers-identify-themselves-when-they-browse-the-web-on-a-user-s-behalf',
    format: 'sail',
  },
  {
    id: 'apple-applebot',
    operator: 'Apple',
    url: 'https://search.developer.apple.com/applebot.json',
    docs: 'https://support.apple.com/en-us/119829',
  },
  {
    id: 'perplexity-perplexitybot',
    operator: 'Perplexity',
    url: 'https://www.perplexity.ai/perplexitybot.json',
    docs: 'https://docs.perplexity.ai/docs/resources/perplexity-crawlers',
  },
  {
    id: 'perplexity-user',
    operator: 'Perplexity',
    url: 'https://www.perplexity.ai/perplexity-user.json',
    docs: 'https://docs.perplexity.ai/docs/resources/perplexity-crawlers',
  },
  {
    id: 'duckduckgo-duckduckbot',
    operator: 'DuckDuckGo',
    url: 'https://duckduckgo.com/duckduckbot.json',
    docs: 'https://duckduckgo.com/duckduckgo-help-pages/results/duckduckbot/',
  },
  {
    id: 'duckduckgo-duckassistbot',
    operator: 'DuckDuckGo',
    url: 'https://duckduckgo.com/duckassistbot.json',
    docs: 'https://duckduckgo.com/duckduckgo-help-pages/results/duckassistbot/',
  },
  {
    id: 'amazon-amazonbot',
    operator: 'Amazon',
    url: 'https://developer.amazon.com/amazonbot/ip-addresses/',
    docs: 'https://developer.amazon.com/docs/amazonbot/amazonbot',
    format: 'html-json',
  },
  {
    id: 'amazon-searchbot',
    operator: 'Amazon',
    url: 'https://developer.amazon.com/amazonbot/searchbot-ip-addresses/',
    docs: 'https://developer.amazon.com/docs/amazonbot/amazonbot',
    format: 'html-json',
  },
  {
    id: 'amazon-user',
    operator: 'Amazon',
    url: 'https://developer.amazon.com/amazonbot/live-ip-addresses/',
    docs: 'https://developer.amazon.com/docs/amazonbot/amazonbot',
    format: 'html-json',
  },
  {
    id: 'commoncrawl-ccbot',
    operator: 'Common Crawl',
    url: 'https://index.commoncrawl.org/ccbot.json',
    docs: 'https://commoncrawl.org/ccbot',
  },
  {
    id: 'mistral-user',
    operator: 'Mistral AI',
    url: 'https://mistral.ai/mistralai-user-ips.json',
    docs: 'https://docs.mistral.ai/robots/',
  },
  {
    id: 'mistral-index',
    operator: 'Mistral AI',
    url: 'https://mistral.ai/mistralai-index-ips.json',
    docs: 'https://docs.mistral.ai/robots/',
  },
  {
    id: 'ahrefs-crawler',
    operator: 'Ahrefs',
    url: 'https://api.ahrefs.com/v3/public/crawler-ip-ranges',
    docs: 'https://ahrefs.com/robot',
  },
  {
    id: 'uptimerobot',
    operator: 'UptimeRobot',
    url: 'https://api.uptimerobot.com/meta/ips',
    docs: 'https://uptimerobot.com/help/locations/',
  },
];

type Json = Record<string, unknown>;

const PREFIX_KEYS = ['ipv4Prefix', 'ipv6Prefix', 'ip_prefix', 'ipv6_prefix', 'ip', 'prefix'];

function prefixesFromJson(data: unknown): string[] {
  const record = (data ?? {}) as Json;
  const list = Array.isArray(data)
    ? data
    : ((record.prefixes ?? record.ips ?? record.ip_ranges ?? []) as unknown[]);
  const out: string[] = [];
  for (const item of list) {
    const value =
      typeof item === 'string'
        ? item
        : PREFIX_KEYS.map((k) => (item as Json | null)?.[k]).find((v) => typeof v === 'string');
    if (typeof value === 'string') out.push(value.trim());
  }
  return out;
}

function timestampOf(data: unknown): string | undefined {
  const record = (data ?? {}) as Json;
  const value = record.creationTime ?? record.createDate ?? record.synctoken ?? record.syncToken;
  return value === undefined ? undefined : String(value);
}

/** The SAIL format (draft-kelley-webbotauth-sail) is TOML; only the prefix arrays are needed. */
function parseSail(text: string): { prefixes: string[]; sourceTimestamp?: string } {
  const prefixes: string[] = [];
  for (const m of text.matchAll(/ipv[46]_prefixes\s*=\s*\[([^\]]*)\]/g)) {
    for (const p of m[1]!.matchAll(/"([^"]+)"/g)) prefixes.push(p[1]!);
  }
  const modified = /^modified\s*=\s*(\S+)/m.exec(text)?.[1];
  return modified ? { prefixes, sourceTimestamp: modified } : { prefixes };
}

/** Amazon serves its JSON inside an HTML page; take the first balanced object that starts with creationTime. */
function parseHtmlJson(html: string): unknown {
  const start = html.search(/\{\s*"creationTime"/);
  if (start === -1) throw new Error('embedded JSON not found');
  let depth = 0;
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}' && --depth === 0) {
      return JSON.parse(
        html
          .slice(start, i + 1)
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, '&'),
      );
    }
  }
  throw new Error('embedded JSON not terminated');
}

export function isValidPrefix(value: string): boolean {
  const [addr = '', bits] = value.split('/');
  if (bits !== undefined && !/^\d{1,3}$/.test(bits)) return false;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(addr) || /^[0-9a-f:]+$/i.test(addr);
}

/**
 * Turns a downloaded dataset body into a snapshot entry. Throws when the body does not contain
 * well-formed prefixes, so a changed upstream format is noticed instead of silently emptying data.
 */
export function parseDatasetBody(
  source: DatasetSource,
  body: string,
  sha256: string,
  fetchedAt: string,
): RangeDatasetSnapshot {
  let prefixes: string[];
  let sourceTimestamp: string | undefined;
  if (source.format === 'sail') ({ prefixes, sourceTimestamp } = parseSail(body));
  else {
    const data = source.format === 'html-json' ? parseHtmlJson(body) : JSON.parse(body);
    prefixes = prefixesFromJson(data);
    sourceTimestamp = timestampOf(data);
  }
  const invalid = prefixes.filter((p) => !isValidPrefix(p));
  if (invalid.length)
    throw new Error(`${source.id}: unexpected entries ${invalid.slice(0, 3).join(', ')}`);
  if (!prefixes.length) throw new Error(`${source.id}: no prefixes`);
  return {
    id: source.id,
    operator: source.operator,
    url: source.url,
    docs: source.docs,
    fetchedAt,
    ...(sourceTimestamp ? { sourceTimestamp: String(sourceTimestamp) } : {}),
    sha256,
    prefixes: [...new Set(prefixes)].sort(),
  };
}
