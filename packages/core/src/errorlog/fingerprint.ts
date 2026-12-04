import { parseIp } from '../crawlers/ip.js';
import type { EventRecord } from '../formats/types.js';
import { hash32 } from '../stats/sketches.js';

const REPLACEMENTS: [RegExp, string][] = [
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>'],
  [/\b[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]*@)?([^/\s:?#]+)[^\s"'<>]*/gi, '<url:$1>'],
  [/\b[^@\s"'<>()]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/gi, '<email>'],
  [/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<ip>'],
  [/\b0x[0-9a-f]+\b/gi, '<hex>'],
  [/\b[0-9a-f]{12,}\b/gi, '<hex>'],
  // Numeric path segments (temp files, cache shards, per-request directories).
  [/(\/[\w.-]*?)\/\d+(?=[/\s"',)]|$)/g, '$1/<n>'],
  [/\/\d+(?=[/\s"',)]|$)/g, '/<n>'],
  // Quantities with a unit vary per occurrence ("tried to allocate 4096 bytes").
  [/(?<![\w.])\d+(?=\s?(?:bytes?|ms|secs?|seconds?|kb|mb|gb|kib|mib|gib)\b)/gi, '<n>'],
  // Long numbers are ids, sizes and timings; short ones are usually error codes worth keeping.
  [/(?<![\w.])\d{5,}(?:\.\d+)?(?![\w.])/g, '<n>'],
  [/(?<![\w.])\d+\.\d+(?![\w.])/g, '<n>'],
];

/** Request-specific values that some messages embed after the useful part. */
const TRAILING_CONTEXT = /\s+(?:\{.*\}|\[\])(?:\s+(?:\{.*\}|\[\]))?\s*$/s;

/** IPv6 is validated rather than pattern-matched: `DB::table` and `10:11:12` are not addresses. */
function replaceIpv6(text: string): string {
  return text.replace(/(?<![\w:])[0-9a-f:]{6,}(?:%\w+)?(?![\w:])/gi, (candidate) =>
    /\d/.test(candidate) && candidate.split(':').length > 2 && parseIp(candidate)?.version === 6
      ? '<ip>'
      : candidate,
  );
}

export function messageTemplate(message: string): string {
  let text = replaceIpv6(message.replace(TRAILING_CONTEXT, ''));
  for (const [pattern, replacement] of REPLACEMENTS) text = text.replace(pattern, replacement);
  // Variable-length padding and repeated whitespace do not distinguish errors.
  text = text.replace(/\s+/g, ' ').trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/**
 * Groups equivalent entries: the message with variable values replaced, plus the fields that tell
 * genuinely different problems apart (level, source, exception class, file and line).
 */
export function fingerprint(record: EventRecord): { key: string; id: string; template: string } {
  const template = messageTemplate(record.message || '(no message)');
  const key = [
    record.level,
    record.source ?? '',
    record.exception ?? '',
    record.file ? `${record.file}:${record.line ?? ''}` : '',
    record.code ?? '',
    template,
  ].join('\u0001');
  return { key, id: hash32(key).toString(16).padStart(8, '0'), template };
}
