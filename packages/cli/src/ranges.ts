import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  DATASET_SOURCES,
  parseDatasetBody,
  RangeIndex,
  VERSION,
  type RangeDatasetSnapshot,
} from '@nijefila/supportkit-core';

export interface RangesFile {
  createdAt: string;
  datasets: RangeDatasetSnapshot[];
}

export function cacheDir(env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === 'win32' && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, 'supportkit');
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'supportkit');
}

export function cachedRangesPath(env?: NodeJS.ProcessEnv): string {
  return join(cacheDir(env), 'crawler-ranges.json');
}

function readRangesFile(path: string): RangesFile {
  const data = JSON.parse(readFileSync(path, 'utf8')) as RangesFile;
  if (
    !Array.isArray(data.datasets) ||
    data.datasets.some((d) => !d.id || !Array.isArray(d.prefixes))
  ) {
    throw new Error(`${path} is not a SupportKit crawler-ranges file.`);
  }
  return data;
}

export type RangesOrigin = 'file' | 'cache' | 'bundled' | 'none';

/**
 * Picks the crawler verification data: an explicit file, then the local cache written by
 * `supportkit ranges --update`, then the snapshot bundled with this version. Never the network.
 */
export async function loadRanges(options: {
  ranges?: string;
  noRanges?: boolean;
}): Promise<{ index?: RangeIndex; origin: RangesOrigin; createdAt?: string; path?: string }> {
  if (options.noRanges) return { origin: 'none' };
  if (options.ranges) {
    const file = readRangesFile(options.ranges);
    return {
      index: RangeIndex.fromDatasets(file.datasets),
      origin: 'file',
      createdAt: file.createdAt,
      path: options.ranges,
    };
  }
  const cached = cachedRangesPath();
  if (existsSync(cached)) {
    const file = readRangesFile(cached);
    return {
      index: RangeIndex.fromDatasets(file.datasets),
      origin: 'cache',
      createdAt: file.createdAt,
      path: cached,
    };
  }
  const bundled = await import('@nijefila/supportkit-core/crawler-ranges');
  return {
    index: bundled.bundledRanges(),
    origin: 'bundled',
    createdAt: bundled.SNAPSHOT_CREATED_AT,
  };
}

/** Downloads every official dataset; writes the cache only if all of them parsed. */
export async function updateRanges(
  log: (line: string) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<{ path: string; datasets: number; failures: string[] }> {
  const datasets: RangeDatasetSnapshot[] = [];
  const failures: string[] = [];
  for (const source of DATASET_SOURCES) {
    try {
      const response = await fetchImpl(source.url, {
        headers: {
          'user-agent': `SupportKit/${VERSION} (+https://github.com/NijeFila/supportkit)`,
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.text();
      const parsed = parseDatasetBody(
        source,
        body,
        createHash('sha256').update(body).digest('hex'),
        new Date().toISOString(),
      );
      datasets.push(parsed);
      log(`  ${source.id.padEnd(40)} ${String(parsed.prefixes.length).padStart(5)} prefixes`);
    } catch (error) {
      failures.push(`${source.id}: ${(error as Error).message}`);
    }
  }
  const path = cachedRangesPath();
  if (failures.length === 0) {
    mkdirSync(cacheDir(), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({ createdAt: new Date().toISOString(), datasets } satisfies RangesFile),
    );
    renameSync(tmp, path);
  }
  return { path, datasets: datasets.length, failures };
}
