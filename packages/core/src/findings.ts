/**
 * Findings are produced by fixed, documented rules (see docs/findings.md). Each carries
 * structured evidence; the words shown to people (title, what was observed, possible causes,
 * what to check) come from the message catalogue in `i18n/`, keyed by the finding id, so the same
 * finding reads correctly in every language and export format.
 */
export type Severity = 'critical' | 'warning' | 'info';

export type Evidence =
  | { kind: 'path'; path: string; count: number; detail?: Record<string, number> }
  | { kind: 'time-range'; from: number; to: number; count: number; baseline?: number }
  | { kind: 'client'; client: string; count: number }
  | { kind: 'crawler'; crawlerId: string; count: number; detail?: Record<string, number> }
  | { kind: 'group'; groupId: string; title: string; count: number }
  | { kind: 'metric'; name: string; value: number; unit?: 'ms' | 'bytes' | 'share' | 'count' }
  | { kind: 'sample'; text: string; line?: number }
  | {
      kind: 'request';
      method?: string;
      url: string;
      status?: number;
      detail?: Record<string, number | string>;
    };

export interface Finding {
  id: string;
  severity: Severity;
  /** Values the message templates interpolate. */
  params: Record<string, string | number>;
  evidence: Evidence[];
  /** Documentation that supports the rule (operator docs, RFCs). */
  references?: string[];
}

const ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

export function sortFindings(findings: Finding[]): Finding[] {
  return findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}
