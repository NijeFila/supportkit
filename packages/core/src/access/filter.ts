import { InputError } from '../errors.js';
import type { ClientType, CrawlerIdentity } from '../crawlers/classify.js';
import type { AccessRecord } from '../formats/types.js';

export interface AccessFilter {
  /** Inclusive start / exclusive end, in the same time basis as the records (see TimeBasis). */
  from?: number;
  to?: number;
  /** `5xx`, `404`, `400-499`. */
  status?: string[];
  /** `/api/` prefix, `/api/*\/orders` glob, or a plain substring. Matched against the path. */
  path?: string;
  method?: string[];
  host?: string[];
  clientType?: ClientType[];
  /** Crawler ids from the registry. */
  crawler?: string[];
  identity?: CrawlerIdentity[];
  minDurationMs?: number;
  maxDurationMs?: number;
}

type RecordTest = (record: Partial<AccessRecord>) => boolean;

function statusTest(specs: string[]): (status: number | undefined) => boolean {
  const tests = specs.map((spec): ((s: number) => boolean) => {
    const text = spec.trim().toLowerCase();
    const cls = /^([1-5])xx$/.exec(text);
    if (cls) return (s) => Math.floor(s / 100) === Number(cls[1]);
    const range = /^(\d{3})-(\d{3})$/.exec(text);
    if (range) return (s) => s >= Number(range[1]) && s <= Number(range[2]);
    if (/^\d{3}$/.test(text)) return (s) => s === Number(text);
    throw new InputError(
      'invalid-option',
      `Cannot read status filter "${spec}". Use 404, 5xx or 400-499.`,
    );
  });
  return (status) => status !== undefined && tests.some((t) => t(status));
}

function pathTest(spec: string): (target: string | undefined) => boolean {
  const pathOnly = (t: string) => {
    const end = t.search(/[?#]/);
    return end === -1 ? t : t.slice(0, end);
  };
  if (spec.includes('*')) {
    const source = spec
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^?]*');
    const re = new RegExp(`^${source}$`);
    return (t) => t !== undefined && re.test(pathOnly(t));
  }
  if (spec.startsWith('/')) return (t) => t !== undefined && pathOnly(t).startsWith(spec);
  const needle = spec.toLowerCase();
  return (t) => t !== undefined && pathOnly(t).toLowerCase().includes(needle);
}

/**
 * Compiles the record-level part of a filter (everything except client type and crawler, which
 * depend on classification and are checked by the analyzer).
 */
export function compileAccessFilter(filter: AccessFilter): RecordTest {
  const tests: RecordTest[] = [];
  if (filter.from !== undefined)
    tests.push((r) => r.time !== undefined && r.time.ms >= filter.from!);
  if (filter.to !== undefined) tests.push((r) => r.time !== undefined && r.time.ms < filter.to!);
  if (filter.status?.length) {
    const test = statusTest(filter.status);
    tests.push((r) => test(r.status));
  }
  if (filter.path) {
    const test = pathTest(filter.path);
    tests.push((r) => test(r.target));
  }
  if (filter.method?.length) {
    const methods = new Set(filter.method.map((m) => m.toUpperCase()));
    tests.push((r) => r.method !== undefined && methods.has(r.method));
  }
  if (filter.host?.length) {
    const hosts = new Set(filter.host.map((h) => h.toLowerCase()));
    tests.push((r) => r.host !== undefined && hosts.has(r.host.toLowerCase()));
  }
  if (filter.minDurationMs !== undefined)
    tests.push((r) => r.durationMs !== undefined && r.durationMs >= filter.minDurationMs!);
  if (filter.maxDurationMs !== undefined)
    tests.push((r) => r.durationMs !== undefined && r.durationMs <= filter.maxDurationMs!);
  if (!tests.length) return () => true;
  return (r) => tests.every((t) => t(r));
}

export function hasClassificationFilter(filter: AccessFilter): boolean {
  return Boolean(filter.clientType?.length || filter.crawler?.length || filter.identity?.length);
}
