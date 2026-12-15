import { promises as dns } from 'node:dns';
import { parseIp } from '@nijefila/supportkit-core';

export interface DnsCandidate {
  crawlerId: string;
  crawlerName: string;
  ip: string;
  suffixes: string[];
}

export type DnsVerdict = 'verified' | 'failed' | 'no-ptr' | 'error';

export interface DnsResult extends DnsCandidate {
  verdict: DnsVerdict;
  hostname?: string;
  detail?: string;
}

interface Resolver {
  reverse(ip: string): Promise<string[]>;
  lookup(host: string): Promise<{ address: string }[]>;
}

const systemResolver: Resolver = {
  reverse: (ip) => dns.reverse(ip),
  lookup: (host) => dns.lookup(host, { all: true, verbatim: true }),
};

/** The address alone, as resolvers accept it: logs may add a port, brackets or a zone. */
function bareAddress(address: string): string {
  const ip = parseIp(address);
  if (!ip) return address;
  if (ip.version === 4) return [24, 16, 8, 0].map((shift) => (ip.value >>> shift) & 255).join('.');
  const groups: string[] = [];
  for (let shift = 112n; shift >= 0n; shift -= 16n)
    groups.push(((ip.value >> shift) & 0xffffn).toString(16));
  return groups.join(':');
}

function sameAddress(a: string, b: string): boolean {
  const x = parseIp(a);
  const y = parseIp(b);
  return Boolean(x && y && x.version === y.version && x.value === y.value);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolveValue, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolveValue(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * Forward-confirmed reverse DNS, the method Google, Bing, Apple, Yandex, Baidu and others
 * document: the address must resolve to a host in the operator's domain, and that host must
 * resolve back to the same address. Queries go to the system resolver, a few at a time.
 */
export async function verifyByDns(
  candidates: DnsCandidate[],
  options: {
    concurrency?: number;
    timeoutMs?: number;
    delayMs?: number;
    resolver?: Resolver;
    signal?: AbortSignal;
  } = {},
): Promise<DnsResult[]> {
  const resolver = options.resolver ?? systemResolver;
  const timeout = options.timeoutMs ?? 5000;
  const results: DnsResult[] = [];
  let next = 0;
  const worker = async () => {
    while (next < candidates.length && !options.signal?.aborted) {
      const candidate = candidates[next++]!;
      try {
        const hostnames = await withTimeout(
          resolver.reverse(bareAddress(candidate.ip)),
          timeout,
        ).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOTFOUND' || error.code === 'ENODATA') return [] as string[];
          throw error;
        });
        const host = hostnames
          .map((h) => h.replace(/\.$/, '').toLowerCase())
          .find((h) => candidate.suffixes.some((s) => h === s || h.endsWith(`.${s}`)));
        if (!hostnames.length) results.push({ ...candidate, verdict: 'no-ptr' });
        else if (!host)
          results.push({
            ...candidate,
            verdict: 'failed',
            hostname: hostnames[0]!,
            detail: 'reverse name outside the operator domains',
          });
        else {
          const addresses = await withTimeout(resolver.lookup(host), timeout);
          const confirmed = addresses.some((a) => sameAddress(a.address, candidate.ip));
          results.push({
            ...candidate,
            verdict: confirmed ? 'verified' : 'failed',
            hostname: host,
            ...(confirmed ? {} : { detail: 'forward lookup does not return the address' }),
          });
        }
      } catch (error) {
        results.push({ ...candidate, verdict: 'error', detail: (error as Error).message });
      }
      if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(options.concurrency ?? 4, candidates.length) }, worker),
  );
  return results;
}
