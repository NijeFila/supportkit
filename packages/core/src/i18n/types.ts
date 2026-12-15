import type { Formatter } from './format.js';

export type Params = Record<string, string | number>;

/**
 * The words for one finding. `observed` states what the data shows. `causes` are common
 * explanations for this pattern, not a diagnosis of this site. `checks` are things to verify.
 */
export interface FindingText {
  title: string;
  observed: string;
  causes?: string[];
  checks?: string[];
}

export interface RuleText {
  title: string;
  causes: string[];
  checks: string[];
}

export interface Catalog {
  findings: Record<string, (p: Params, f: Formatter) => FindingText>;
  rules: Record<string, (p: Params, f: Formatter) => RuleText>;
  /** Short labels shared by reports, prompts and the CLI. */
  labels: {
    severity: Record<'critical' | 'warning' | 'info', string>;
    report: Record<
      | 'title'
      | 'generated'
      | 'input'
      | 'format'
      | 'detected'
      | 'chosen'
      | 'timeRange'
      | 'coverage'
      | 'metrics'
      | 'findings'
      | 'observed'
      | 'causes'
      | 'checks'
      | 'evidence'
      | 'limitations'
      | 'redaction'
      | 'notAnonymous'
      | 'noFindings'
      | 'records'
      | 'lines'
      | 'invalid'
      | 'skipped'
      | 'oversized'
      | 'timeZone'
      | 'requests'
      | 'errors'
      | 'crawlers'
      | 'har'
      | 'references'
      | 'unverified'
      | 'hypotheses'
      | 'topPaths'
      | 'errorPaths'
      | 'statusCodes'
      | 'groups'
      | 'count'
      | 'path'
      | 'share'
      | 'firstSeen'
      | 'lastSeen'
      | 'crawler'
      | 'verified'
      | 'mismatch'
      | 'url'
      | 'status'
      | 'level'
      | 'message'
      | 'timing'
      | 'size'
      | 'type'
      | 'durations'
      | 'example'
      | 'method',
      string
    >;
    metrics: Record<string, string>;
    /** Names of evidence detail keys (waitMs, share, …). */
    detail: Record<string, string>;
    /** Names of redaction categories, as counted in a report (secret, ip, query, …). */
    redacted: Record<string, string>;
  };
  /** Sentences for coverage and limitations. */
  notes: Record<string, (p: Params, f: Formatter) => string>;
}
