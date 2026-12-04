#!/usr/bin/env node
// Refreshes the bundled crawler IP-range snapshot from the operators' official URLs.
//
//   node scripts/update-crawler-datasets.mjs
//
// This is a maintainer operation and the only place SupportKit fetches these files at build time.
// The CLI has its own explicit `supportkit crawlers update` command; the browser app never fetches.
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../packages/core/src/crawlers/data/datasets.ts', import.meta.url));
const USER_AGENT = 'SupportKit-dataset-update (+https://github.com/NijeFila/supportkit)';

const GOOGLE_DOCS = 'https://developers.google.com/search/docs/crawling-indexing/verifying-googlebot';

/** Every dataset an operator documents for verifying its crawlers. */
export const DATASETS = [
  { id: 'google-common-crawlers', operator: 'Google', url: 'https://developers.google.com/static/crawling/ipranges/common-crawlers.json', docs: GOOGLE_DOCS },
  { id: 'google-special-crawlers', operator: 'Google', url: 'https://developers.google.com/static/crawling/ipranges/special-crawlers.json', docs: GOOGLE_DOCS },
  { id: 'google-user-triggered-fetchers', operator: 'Google', url: 'https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers.json', docs: GOOGLE_DOCS },
  { id: 'google-user-triggered-fetchers-google', operator: 'Google', url: 'https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers-google.json', docs: GOOGLE_DOCS },
  { id: 'google-user-triggered-agents', operator: 'Google', url: 'https://developers.google.com/static/crawling/ipranges/user-triggered-agents.json', docs: 'https://developers.google.com/search/docs/crawling-indexing/google-user-triggered-fetchers' },
  { id: 'bing-bingbot', operator: 'Microsoft', url: 'https://www.bing.com/toolbox/bingbot.json', docs: 'https://www.bing.com/webmasters/help/how-to-verify-bingbot-3905dc26' },
  { id: 'openai-gptbot', operator: 'OpenAI', url: 'https://openai.com/gptbot.json', docs: 'https://developers.openai.com/api/docs/bots' },
  { id: 'openai-searchbot', operator: 'OpenAI', url: 'https://openai.com/searchbot.json', docs: 'https://developers.openai.com/api/docs/bots' },
  { id: 'openai-chatgpt-user', operator: 'OpenAI', url: 'https://openai.com/chatgpt-user.json', docs: 'https://developers.openai.com/api/docs/bots' },
  { id: 'openai-adsbot', operator: 'OpenAI', url: 'https://openai.com/adsbot.json', docs: 'https://developers.openai.com/api/docs/bots' },
  { id: 'anthropic-bots', operator: 'Anthropic', url: 'https://claude.com/crawling/bots.json', docs: 'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler' },
  { id: 'anthropic-sail', operator: 'Anthropic', url: 'https://claude.com/.well-known/sail', docs: 'https://support.claude.com/en/articles/18234133-how-do-anthropic-hosted-browsers-identify-themselves-when-they-browse-the-web-on-a-user-s-behalf', format: 'sail' },
  { id: 'apple-applebot', operator: 'Apple', url: 'https://search.developer.apple.com/applebot.json', docs: 'https://support.apple.com/en-us/119829' },
  { id: 'perplexity-perplexitybot', operator: 'Perplexity', url: 'https://www.perplexity.ai/perplexitybot.json', docs: 'https://docs.perplexity.ai/docs/resources/perplexity-crawlers' },
  { id: 'perplexity-user', operator: 'Perplexity', url: 'https://www.perplexity.ai/perplexity-user.json', docs: 'https://docs.perplexity.ai/docs/resources/perplexity-crawlers' },
  { id: 'duckduckgo-duckduckbot', operator: 'DuckDuckGo', url: 'https://duckduckgo.com/duckduckbot.json', docs: 'https://duckduckgo.com/duckduckgo-help-pages/results/duckduckbot/' },
  { id: 'duckduckgo-duckassistbot', operator: 'DuckDuckGo', url: 'https://duckduckgo.com/duckassistbot.json', docs: 'https://duckduckgo.com/duckduckgo-help-pages/results/duckassistbot/' },
  { id: 'amazon-amazonbot', operator: 'Amazon', url: 'https://developer.amazon.com/amazonbot/ip-addresses/', docs: 'https://developer.amazon.com/docs/amazonbot/amazonbot', format: 'html-json' },
  { id: 'amazon-searchbot', operator: 'Amazon', url: 'https://developer.amazon.com/amazonbot/searchbot-ip-addresses/', docs: 'https://developer.amazon.com/docs/amazonbot/amazonbot', format: 'html-json' },
  { id: 'amazon-user', operator: 'Amazon', url: 'https://developer.amazon.com/amazonbot/live-ip-addresses/', docs: 'https://developer.amazon.com/docs/amazonbot/amazonbot', format: 'html-json' },
  { id: 'commoncrawl-ccbot', operator: 'Common Crawl', url: 'https://index.commoncrawl.org/ccbot.json', docs: 'https://commoncrawl.org/ccbot' },
  { id: 'mistral-user', operator: 'Mistral AI', url: 'https://mistral.ai/mistralai-user-ips.json', docs: 'https://docs.mistral.ai/robots/' },
  { id: 'mistral-index', operator: 'Mistral AI', url: 'https://mistral.ai/mistralai-index-ips.json', docs: 'https://docs.mistral.ai/robots/' },
  { id: 'ahrefs-crawler', operator: 'Ahrefs', url: 'https://api.ahrefs.com/v3/public/crawler-ip-ranges', docs: 'https://ahrefs.com/robot' },
  { id: 'uptimerobot', operator: 'UptimeRobot', url: 'https://api.uptimerobot.com/meta/ips', docs: 'https://uptimerobot.com/help/locations/' },
];

function prefixesFromJson(data) {
  const list = Array.isArray(data) ? data : (data.prefixes ?? data.ips ?? data.ip_ranges ?? []);
  const out = [];
  for (const item of list) {
    const value = typeof item === 'string' ? item : (item.ipv4Prefix ?? item.ipv6Prefix ?? item.ip_prefix ?? item.ipv6_prefix ?? item.ip ?? item.prefix);
    if (typeof value === 'string') out.push(value.trim());
  }
  return out;
}

function timestampOf(data) {
  return data.creationTime ?? data.createDate ?? data.synctoken ?? data.syncToken ?? undefined;
}

function parseSail(text) {
  const prefixes = [];
  for (const m of text.matchAll(/ipv[46]_prefixes\s*=\s*\[([^\]]*)\]/g)) {
    for (const p of m[1].matchAll(/"([^"]+)"/g)) prefixes.push(p[1]);
  }
  const modified = /^modified\s*=\s*(\S+)/m.exec(text)?.[1];
  return { prefixes, sourceTimestamp: modified };
}

function parseHtmlJson(html) {
  // Amazon serves the JSON document inside the page; take the first {...} block that has prefixes.
  const start = html.indexOf('{"creationTime"') !== -1 ? html.indexOf('{"creationTime"') : html.search(/\{\s*"creationTime"/);
  if (start === -1) throw new Error('embedded JSON not found');
  let depth = 0;
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}' && --depth === 0) {
      const json = html.slice(start, i + 1).replace(/&quot;/g, '"').replace(/&amp;/g, '&');
      return JSON.parse(json);
    }
  }
  throw new Error('embedded JSON not terminated');
}

function isValidPrefix(value) {
  const [addr, bits] = value.split('/');
  if (bits !== undefined && !/^\d{1,3}$/.test(bits)) return false;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(addr) || /^[0-9a-f:]+$/i.test(addr);
}

async function fetchDataset(dataset) {
  const response = await fetch(dataset.url, { headers: { 'user-agent': USER_AGENT, accept: 'application/json, text/plain, */*' } });
  if (!response.ok) throw new Error(`${dataset.url} returned HTTP ${response.status}`);
  const body = await response.text();
  let prefixes;
  let sourceTimestamp;
  if (dataset.format === 'sail') ({ prefixes, sourceTimestamp } = parseSail(body));
  else {
    const data = dataset.format === 'html-json' ? parseHtmlJson(body) : JSON.parse(body);
    prefixes = prefixesFromJson(data);
    sourceTimestamp = timestampOf(data);
  }
  const invalid = prefixes.filter((p) => !isValidPrefix(p));
  if (invalid.length) throw new Error(`${dataset.id}: unexpected entries ${invalid.slice(0, 3).join(', ')}`);
  if (!prefixes.length) throw new Error(`${dataset.id}: no prefixes`);
  return {
    id: dataset.id,
    operator: dataset.operator,
    url: dataset.url,
    docs: dataset.docs,
    fetchedAt: new Date().toISOString(),
    ...(sourceTimestamp ? { sourceTimestamp: String(sourceTimestamp) } : {}),
    sha256: createHash('sha256').update(body).digest('hex'),
    prefixes: [...new Set(prefixes)].sort(),
  };
}

const results = [];
const failures = [];
for (const dataset of DATASETS) {
  try {
    const result = await fetchDataset(dataset);
    results.push(result);
    console.log(`${dataset.id.padEnd(40)} ${String(result.prefixes.length).padStart(5)} prefixes  ${result.sourceTimestamp ?? ''}`);
  } catch (error) {
    failures.push(`${dataset.id}: ${error.message}`);
  }
}
if (failures.length) {
  console.error(`\nNot updated (the snapshot was left unchanged):\n  ${failures.join('\n  ')}`);
  process.exit(1);
}

const header = `// Generated by scripts/update-crawler-datasets.mjs. Do not edit by hand.
// Sources are the operators' official URLs listed per dataset.
import type { RangeDatasetSnapshot } from '../ranges.js';

`;
const body = `export const SNAPSHOT_CREATED_AT = ${JSON.stringify(new Date().toISOString())};

export const DATASETS: RangeDatasetSnapshot[] = ${JSON.stringify(results, null, 1)};
`;
await writeFile(OUT, header + body);
console.log(`\nWrote ${results.length} datasets to ${OUT}`);
