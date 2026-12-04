import type { Finding, Severity } from '../findings.js';
import type { Level } from '../formats/types.js';
import type { ErrorAnalysis, ErrorGroup, Incident } from './analyze.js';
import { ruleById } from './rules.js';

const SEVERITY_BY_LEVEL: Record<Level, Severity> = {
  fatal: 'critical',
  error: 'warning',
  warning: 'info',
  notice: 'info',
  info: 'info',
  debug: 'info',
  unknown: 'info',
};

/** Rules whose messages are usually noise rather than a fault (scanners, client disconnects). */
const LOW_SIGNAL_RULES = new Set(['nginx.ssl-handshake', 'nginx.file-missing', 'apache.file-missing', 'php.undefined-value']);

const worst = (a: Severity, b: Severity): Severity => (a === 'critical' || b === 'critical' ? 'critical' : a === 'warning' || b === 'warning' ? 'warning' : 'info');

export function errorFindings(
  groups: ErrorGroup[],
  incidents: Incident[],
  comparison: ErrorAnalysis['comparison'],
): Finding[] {
  const findings: Finding[] = [];

  // One finding per diagnostic rule, covering every group the rule recognised.
  const byRule = new Map<string, ErrorGroup[]>();
  for (const group of groups) {
    if (!group.rule) continue;
    const list = byRule.get(group.rule.id) ?? [];
    list.push(group);
    byRule.set(group.rule.id, list);
  }
  for (const [ruleId, list] of byRule) {
    const count = list.reduce((sum, g) => sum + g.count, 0);
    let severity = list.map((g) => SEVERITY_BY_LEVEL[g.level]).reduce(worst, 'info');
    if (LOW_SIGNAL_RULES.has(ruleId)) severity = 'info';
    const first = list.map((g) => g.firstSeen).filter(Boolean).sort((a, b) => a!.ms - b!.ms)[0];
    const last = list.map((g) => g.lastSeen).filter(Boolean).sort((a, b) => b!.ms - a!.ms)[0];
    findings.push({
      id: `errors.rule.${ruleId}`,
      severity,
      params: { count, groups: list.length, ...list[0]!.rule!.params },
      evidence: [
        ...list.slice(0, 5).map((g) => ({ kind: 'group' as const, groupId: g.id, title: g.template, count: g.count })),
        ...(first && last ? [{ kind: 'time-range' as const, from: first.ms, to: last.ms, count }] : []),
      ],
      ...(ruleById(ruleId)?.references ? { references: ruleById(ruleId)!.references! } : {}),
    });
  }

  if (incidents.length) {
    findings.push({
      id: 'errors.spike',
      severity: incidents.some((i) => i.count >= 50) ? 'critical' : 'warning',
      params: { incidents: incidents.length, peak: Math.max(...incidents.map((i) => i.count)) },
      evidence: incidents.flatMap((i) => [
        { kind: 'time-range' as const, from: i.from, to: i.to, count: i.count, baseline: i.baseline },
        ...i.groups.slice(0, 3).map((g) => ({
          kind: 'group' as const,
          groupId: g.id,
          title: groups.find((x) => x.id === g.id)?.template ?? g.id,
          count: g.count,
        })),
      ]),
    });
  }

  // The most frequent failures no rule explains: observed facts only, no suggested cause.
  const unexplained = groups.filter((g) => !g.rule && (g.level === 'fatal' || g.level === 'error')).slice(0, 5);
  if (unexplained.length) {
    findings.push({
      id: 'errors.frequent',
      severity: unexplained.some((g) => g.level === 'fatal') ? 'warning' : 'info',
      params: { groups: unexplained.length, count: unexplained.reduce((sum, g) => sum + g.count, 0) },
      evidence: unexplained.map((g) => ({ kind: 'group', groupId: g.id, title: g.template, count: g.count })),
    });
  }

  if (comparison?.newGroups.length) {
    findings.push({
      id: 'errors.new-in-window',
      severity: 'warning',
      params: { groups: comparison.newGroups.length, labelA: comparison.labels[0], labelB: comparison.labels[1] },
      evidence: comparison.newGroups.slice(0, 5).map((g) => ({
        kind: 'group',
        groupId: g.id,
        title: groups.find((x) => x.id === g.id)?.template ?? g.id,
        count: g.count,
      })),
    });
  }
  return findings;
}
