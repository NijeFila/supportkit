import type { AccessFilter, Analysis, ErrorFilter, TimeWindow } from '@nijefila/supportkit-core';
import type { Progress } from './client';
import type { AnalyzeSource, InputKind } from './protocol';

export type Status = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export interface Item {
  id: string;
  name: string;
  size?: number;
  source: AnalyzeSource;
  sample: boolean;
  status: Status;
  progress?: Progress;
  jobId?: number;
  kind: InputKind;
  format?: string;
  timezone?: string;
  accessFilter?: AccessFilter;
  errorFilter?: ErrorFilter;
  windows?: TimeWindow[];
  analysis?: Analysis;
  ms?: number;
  error?: { code: string; message: string; limit?: string };
}

export type Route = 'files' | 'logs' | 'errors' | 'crawlers' | 'network' | 'report';
export const ROUTES: Route[] = ['files', 'logs', 'errors', 'crawlers', 'network', 'report'];

export function routeFromHash(hash: string): Route {
  const name = hash.replace(/^#\/?/, '') as Route;
  return ROUTES.includes(name) ? name : 'files';
}

export function kindOf(item: Item): 'access' | 'events' | 'har' | undefined {
  return item.analysis?.kind;
}

/** Low-memory phones get smaller tables and HAR limits; the analysis stays the same otherwise. */
export function constrainedDevice(): boolean {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (memory !== undefined) return memory <= 4;
  return matchMedia('(max-width: 700px) and (pointer: coarse)').matches;
}
