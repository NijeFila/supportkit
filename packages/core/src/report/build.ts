import type { AccessAnalysis } from '../access/analyze.js';
import type { ErrorAnalysis } from '../errorlog/analyze.js';
import type { Evidence, Finding, Severity } from '../findings.js';
import type { HarAnalysis } from '../har/analyze.js';
import { findingText, formatter, note, catalog, type Locale } from '../i18n/index.js';
import { Redactor, type RedactionCategory, type RedactionOptions } from '../redact/redactor.js';
import type { TimeBasis } from '../time/timestamp.js';
import { VERSION } from '../version.js';

/**
 * A support report is built only from analysis results, never from raw input. Every string taken
 * from the input passes through one Redactor, so the report can be previewed exactly as it will be
 * shared. The JSON form is versioned (`schema`/`schemaVersion`) and documented in
 * docs/report-schema.json.
 */

export const REPORT_SCHEMA = 'supportkit.report';
export const REPORT_SCHEMA_VERSION = 1;

export type Analysis = AccessAnalysis | ErrorAnalysis | HarAnalysis;

export interface ReportSource {
  /** Shown in the report after redaction; omit to leave the file name out. */
  name?: string;
  analysis: Analysis;
}

export interface ReportOptions {
  locale?: Locale;
  redaction?: Partial<RedactionOptions>;
  /** Fixed key for reproducible pseudonyms (tests); random by default and never stored. */
  redactionKey?: Uint8Array;
  title?: string;
  /** Include sanitized example entries of error groups. Off by default: templates are usually enough. */
  includeSamples?: boolean;
  /** Rows per table. */
  maxRows?: number;
  generatedAt?: Date;
}

export interface ReportEvidence {
  /** Display text, already redacted. */
  text: string;
  count?: number;
  status?: number;
  detail?: Record<string, string | number>;
}

export interface ReportFinding {
  id: string;
  source: 'access' | 'errors' | 'har' | 'correlation';
  severity: Severity;
  title: string;
  observed: string;
  causes: string[];
  checks: string[];
  evidence: ReportEvidence[];
  references: string[];
}

export interface ReportInput {
  kind: 'access' | 'events' | 'har';
  name?: string;
  format: string;
  formatLabel: string;
  detected: boolean;
  detectionRatio?: number;
  bytes: number;
  compression?: string;
  records: number;
  lines?: number;
  invalidLines?: number;
  skippedLines?: number;
  oversizedLines?: number;
  timeBasis?: TimeBasis;
}

export interface ReportTable {
  id: string;
  title: string;
  /** Index into `inputs` of the file the table describes. */
  input?: number;
  columns: {
    key: string;
    label: string;
    type: 'text' | 'number' | 'percent' | 'bytes' | 'ms' | 'time';
  }[];
  rows: (string | number | null)[][];
}

export interface ReportMetric {
  id: string;
  label: string;
  value: number;
  display: string;
}

export interface SupportReport {
  schema: typeof REPORT_SCHEMA;
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  generator: { name: 'SupportKit'; version: string };
  generatedAt: string;
  locale: Locale;
  title: string;
  inputs: ReportInput[];
  timeRange?: { start: string; end: string; zone: 'UTC' | 'local-unknown' };
  metrics: ReportMetric[];
  findings: ReportFinding[];
  /** Correlations between inputs. Always unverified. */
  hypotheses: ReportFinding[];
  tables: ReportTable[];
  limitations: string[];
  redaction: {
    ip: RedactionOptions['ip'];
    email: RedactionOptions['email'];
    queryAllowlist: string[];
    counts: Partial<Record<RedactionCategory, number>>;
    notices: string[];
  };
}

/** Formats an instant (or a floating wall-clock value) for reports. */
export function reportTime(ms: number, floating: boolean): string {
  const iso = new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  return floating ? iso : `${iso} UTC`;
}

function isFloating(analysis: Analysis): boolean {
  if (analysis.kind === 'har') return false;
  const kind = analysis.coverage.timeBasis.kind;
  return kind === 'floating' || kind === 'mixed';
}

class Materializer {
  constructor(
    readonly r: Redactor,
    readonly locale: Locale,
    private readonly floating: boolean,
    private readonly crawlerNames: Map<string, string>,
  ) {}

  detail(
    detail: Record<string, number | string> | undefined,
  ): Record<string, string | number> | undefined {
    if (!detail) return undefined;
    const out: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(detail))
      out[k] =
        typeof v === 'string'
          ? k === 'origin' || k === 'allowOrigin'
            ? this.r.url(v)
            : this.r.text(v)
          : v;
    return out;
  }

  evidence(e: Evidence): ReportEvidence {
    switch (e.kind) {
      case 'path':
        return {
          text: this.r.target(e.path),
          count: e.count,
          ...(e.detail ? { detail: e.detail } : {}),
        };
      case 'time-range':
        return {
          text: `${reportTime(e.from, this.floating)} – ${reportTime(e.to, this.floating)}`,
          count: e.count,
          ...(e.baseline !== undefined ? { detail: { baseline: e.baseline } } : {}),
        };
      case 'client':
        return { text: this.r.ip(e.client), count: e.count };
      case 'crawler':
        return {
          text: this.crawlerNames.get(e.crawlerId) ?? e.crawlerId,
          count: e.count,
          ...(e.detail ? { detail: e.detail } : {}),
        };
      case 'group':
        return { text: this.r.text(e.title), count: e.count };
      case 'metric':
        return { text: this.r.text(e.name), count: e.value };
      case 'sample':
        return { text: this.r.text(e.text) };
      case 'request': {
        const detail = this.detail(e.detail);
        return {
          text: `${e.method ? `${e.method} ` : ''}${this.r.url(e.url)}`,
          ...(e.status !== undefined ? { status: e.status } : {}),
          ...(detail ? { detail } : {}),
        };
      }
    }
  }

  finding(f: Finding, source: ReportFinding['source']): ReportFinding {
    // Template parameters may come from the input (labels, names): redact them as text.
    const params = Object.fromEntries(
      Object.entries(f.params).map(([k, v]) => [k, typeof v === 'string' ? this.r.text(v) : v]),
    );
    const text = findingText(this.locale, f.id, params);
    return {
      id: f.id,
      source,
      severity: f.severity,
      title: text.title,
      observed: text.observed,
      causes: text.causes ?? [],
      checks: text.checks ?? [],
      evidence: f.evidence.map((e) => this.evidence(e)),
      references: f.references ?? [],
    };
  }
}

function inputOf(source: ReportSource, r: Redactor): ReportInput {
  const a = source.analysis;
  const name = source.name ? r.text(source.name.split(/[\\/]/).pop()!) : undefined;
  if (a.kind === 'har') {
    return {
      kind: 'har',
      ...(name ? { name } : {}),
      format: 'har',
      formatLabel: `HAR ${a.input.version ?? ''}`.trim(),
      detected: true,
      bytes: a.input.bytes,
      records: a.summary.requests,
    };
  }
  const c = a.coverage;
  return {
    kind: c.kind,
    ...(name ? { name } : {}),
    format: c.formatId,
    formatLabel: c.formatLabel,
    detected: c.detected,
    ...(c.detectionRatio !== undefined
      ? { detectionRatio: Math.round(c.detectionRatio * 1000) / 1000 }
      : {}),
    bytes: c.bytesRead,
    compression: c.compression,
    records: c.records,
    lines: c.lines,
    invalidLines: c.invalidLines,
    skippedLines: c.blankLines + c.skippedLines,
    oversizedLines: c.oversizedLines,
    timeBasis: c.timeBasis,
  };
}

function limitationsOf(a: Analysis, locale: Locale, r: Redactor): string[] {
  const out: string[] = [];
  const add = (id: string, params = {}) => out.push(note(locale, id, params));
  if (a.kind === 'har') {
    const c = a.coverage;
    if (c.timingsMissing) add('har-timings-missing', { count: c.timingsMissing });
    if (c.timingsPartial) add('har-timings-partial', { count: c.timingsPartial });
    if (c.sizesMissing) add('har-sizes-missing', { count: c.sizesMissing });
    if (c.resourceTypesInferred) add('har-types-inferred', { count: c.resourceTypesInferred });
    if (c.entriesKept < c.entries)
      add('har-entries-truncated', { kept: c.entriesKept, total: c.entries });
    return out;
  }
  const c = a.coverage;
  const basis = c.timeBasis;
  if (basis.kind === 'floating') add('time-floating');
  else if (basis.kind === 'assumed') add('time-assumed', { zone: basis.assumedZone ?? '' });
  else if (basis.kind === 'mixed') add('time-mixed');
  else if (basis.kind === 'none') add('time-none');
  if (basis.offsets.length > 1) add('time-offsets', { offsets: basis.offsets.join(', ') });
  if (c.invalidLines) add('invalid-lines', { invalid: c.invalidLines, lines: c.lines });
  if (c.oversizedLines) add('oversized-lines', { count: c.oversizedLines });
  if (c.truncated) add('truncated');
  // The example is raw log text, so it is redacted like every other string from the input.
  if (c.unmappedTailLines)
    add('unmapped-tail', {
      count: c.unmappedTailLines,
      sample: r.text(c.unmappedTailSample ?? ''),
    });
  for (const n of c.notes) {
    const m = /^ambiguous-duration:(.+)$/.exec(n);
    if (m) add('duration-ambiguous', { key: m[1]! });
    else if (n === 'bytes-include-headers') add('bytes-include-headers');
  }
  if (a.filteredOut) add('filtered', { count: a.filteredOut });
  if (a.kind === 'access') {
    if (!a.summary.durations) add('duration-missing');
    const t = a.summary.tables;
    const max = Math.max(
      t.paths.maxUndercount,
      t.clients.maxUndercount,
      t.userAgents.maxUndercount,
      t.referrers.maxUndercount,
      t.errorPaths.maxUndercount,
    );
    if (t.paths.approximate || t.clients.approximate || t.errorPaths.approximate)
      add('approximate-tables', { max });
    add('visitors-not-people');
    add('bandwidth-method');
    if (a.crawlers.totals.crawler > 0) {
      if (!a.crawlers.datasets.length) add('crawler-no-ranges');
      else {
        const fetched = a.crawlers.datasets.map((d) => d.fetchedAt).sort()[0]!;
        add('crawler-dataset-age', { date: fetched.slice(0, 10) });
      }
      if (a.crawlers.privateClientRequests)
        add('crawler-private-ips', { count: a.crawlers.privateClientRequests });
      if (a.crawlers.crawlers.some((row) => row.reasons['no-dataset']))
        add('crawler-dns-unverified');
      add('crawler-not-visibility');
    }
  } else {
    if (a.summary.groupsApproximate) add('groups-approximate');
    if (a.incidents.some((i) => i.approximate)) add('incidents-approximate');
  }
  return out;
}

/** Error and fatal entries of an error-log analysis inside [from, to), with the groups behind them. */
function errorsInWindow(
  errors: ErrorAnalysis,
  from: number,
  to: number,
): { count: number; groups: { id: string; template: string; count: number }[] } {
  const bucket = errors.summary.timeline.bucketMs;
  const count = errors.summary.timeline.buckets
    .filter((b) => b.start < to && b.start + bucket > from)
    .reduce((sum, b) => sum + b.values.errors, 0);
  const groups = errors.groups
    .filter((g) => g.level === 'error' || g.level === 'fatal')
    .map((g) => ({
      id: g.id,
      template: g.template,
      count: g.timeline.buckets
        .filter((b) => b.start < to && b.start + g.timeline.bucketMs > from)
        .reduce((sum, b) => sum + b.values.count, 0),
    }))
    .filter((g) => g.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  return { count, groups };
}

export function buildReport(sources: ReportSource[], options: ReportOptions = {}): SupportReport {
  const locale = options.locale ?? 'en';
  const f = formatter(locale);
  const labels = catalog(locale).labels;
  const r = new Redactor(options.redaction, options.redactionKey);
  const maxRows = options.maxRows ?? 10;
  const crawlerNames = new Map<string, string>();
  for (const { analysis } of sources) {
    if (analysis.kind === 'access')
      for (const c of analysis.crawlers.crawlers) crawlerNames.set(c.id, c.name);
  }

  const findings: ReportFinding[] = [];
  const hypotheses: ReportFinding[] = [];
  const metrics: ReportMetric[] = [];
  const tables: ReportTable[] = [];
  const limitations: string[] = [];
  const metric = (id: string, value: number, display: string) =>
    metrics.push({ id, label: labels.metrics[id] ?? id, value, display });
  let range: { start: number; end: number; floating: boolean } | undefined;
  const inputs = sources.map((s) => inputOf(s, r));

  for (const [index, source] of sources.entries()) {
    const a = source.analysis;
    const firstTable = tables.length;
    const floating = isFloating(a);
    const m = new Materializer(r, locale, floating, crawlerNames);
    const kind = a.kind === 'access' ? 'access' : a.kind === 'events' ? 'errors' : 'har';
    // The first finding that cites an error group is where that group's example goes.
    const findingOfGroup = new Map<string, ReportFinding>();
    for (const finding of a.findings) {
      const materialized = m.finding(finding, kind);
      findings.push(materialized);
      for (const e of finding.evidence)
        if (e.kind === 'group' && !findingOfGroup.has(e.groupId))
          findingOfGroup.set(e.groupId, materialized);
    }
    for (const text of limitationsOf(a, locale, r))
      if (!limitations.includes(text)) limitations.push(text);
    if (a.kind !== 'har' && a.timeRange) {
      range = range
        ? {
            start: Math.min(range.start, a.timeRange.start),
            end: Math.max(range.end, a.timeRange.end),
            floating: range.floating || floating,
          }
        : { ...a.timeRange, floating };
    }

    if (a.kind === 'access') {
      const s = a.summary;
      const total = s.requests || 1;
      metric('requests', s.requests, f.n(s.requests));
      metric(
        'serverErrorShare',
        s.statusClasses['5xx'] / total,
        f.pct(s.statusClasses['5xx'] / total),
      );
      metric(
        'clientErrorShare',
        s.statusClasses['4xx'] / total,
        f.pct(s.statusClasses['4xx'] / total),
      );
      if (s.distinctClients)
        metric(
          'distinctClients',
          s.distinctClients.value,
          `${s.distinctClients.exact ? '' : '≈ '}${f.n(s.distinctClients.value)}`,
        );
      // Without a size column the total is not zero but unknown.
      if (s.bytes.responses > 0) metric('bytes', s.bytes.total, f.bytes(s.bytes.total));
      if (s.durations) {
        metric('p50', s.durations.p50, f.ms(s.durations.p50));
        metric('p95', s.durations.p95, f.ms(s.durations.p95));
      }
      const automated =
        s.clientTypes.crawler +
        s.clientTypes.tool +
        s.clientTypes.scanner +
        s.clientTypes.monitoring +
        s.clientTypes['unknown-bot'];
      metric('automatedShare', automated / total, f.pct(automated / total));
      if (a.crawlers.totals.crawler) {
        metric('crawlerRequests', a.crawlers.totals.crawler, f.n(a.crawlers.totals.crawler));
        metric(
          'verifiedCrawlerRequests',
          a.crawlers.totals.verified,
          f.n(a.crawlers.totals.verified),
        );
      }
      tables.push({
        id: 'status-codes',
        title: labels.report.statusCodes,
        columns: [
          { key: 'status', label: labels.report.status, type: 'text' },
          { key: 'count', label: labels.report.count, type: 'number' },
          { key: 'share', label: labels.report.share, type: 'percent' },
        ],
        rows: Object.entries(s.status).map(([code, count]) => [code, count, count / total]),
      });
      const timed = Boolean(s.durations);
      tables.push({
        id: 'top-paths',
        title: labels.report.topPaths,
        columns: [
          { key: 'path', label: labels.report.path, type: 'text' },
          { key: 'count', label: labels.report.count, type: 'number' },
          { key: 's4xx', label: '4xx', type: 'number' },
          { key: 's5xx', label: '5xx', type: 'number' },
          ...(timed ? [{ key: 'p95', label: 'p95', type: 'ms' as const }] : []),
        ],
        rows: s.paths
          .slice(0, maxRows)
          .map((p) => [
            r.target(p.key),
            p.count,
            p.s4xx,
            p.s5xx,
            ...(timed ? [p.durationP95 ?? null] : []),
          ]),
      });
      if (s.failingPaths.length) {
        tables.push({
          id: 'error-paths',
          title: labels.report.errorPaths,
          columns: [
            { key: 'path', label: labels.report.path, type: 'text' },
            { key: 'count', label: labels.report.requests, type: 'number' },
            { key: 's5xx', label: '5xx', type: 'number' },
            { key: 'share', label: labels.report.share, type: 'percent' },
          ],
          rows: s.failingPaths
            .slice(0, maxRows)
            .map((p) => [r.target(p.key), p.count, p.s5xx, p.s5xx / p.count]),
        });
      }
      if (a.crawlers.crawlers.length) {
        tables.push({
          id: 'crawlers',
          title: labels.report.crawlers,
          columns: [
            { key: 'crawler', label: labels.report.crawler, type: 'text' },
            { key: 'requests', label: labels.report.requests, type: 'number' },
            { key: 'verified', label: labels.report.verified, type: 'number' },
            { key: 'mismatch', label: labels.report.mismatch, type: 'number' },
            { key: 's4xx', label: '4xx', type: 'number' },
            { key: 's5xx', label: '5xx', type: 'number' },
            { key: 'lastSeen', label: labels.report.lastSeen, type: 'time' },
          ],
          rows: a.crawlers.crawlers
            .slice(0, maxRows * 2)
            .map((c) => [
              c.name,
              c.requests,
              c.verified,
              c.mismatch,
              c.statusClasses['4xx'],
              c.statusClasses['5xx'],
              c.lastSeen !== undefined ? reportTime(c.lastSeen, floating) : null,
            ]),
        });
      }
    } else if (a.kind === 'events') {
      const s = a.summary;
      metric('entries', s.entries, f.n(s.entries));
      metric('errorEntries', s.levels.error + s.levels.fatal, f.n(s.levels.error + s.levels.fatal));
      metric('groups', s.groups, f.n(s.groups));
      metric('incidents', a.incidents.length, f.n(a.incidents.length));
      tables.push({
        id: 'error-groups',
        title: labels.report.groups,
        columns: [
          { key: 'level', label: labels.report.level, type: 'text' },
          { key: 'message', label: labels.report.message, type: 'text' },
          { key: 'count', label: labels.report.count, type: 'number' },
          { key: 'firstSeen', label: labels.report.firstSeen, type: 'time' },
          { key: 'lastSeen', label: labels.report.lastSeen, type: 'time' },
        ],
        rows: a.groups
          .slice(0, maxRows)
          .map((g) => [
            g.levelLabel ?? g.level,
            r.text(
              g.file
                ? `${g.template} (${g.file}${g.line !== undefined ? `:${g.line}` : ''})`
                : g.template,
            ),
            g.count,
            g.firstSeen ? reportTime(g.firstSeen.ms, g.firstSeen.zone === 'floating') : null,
            g.lastSeen ? reportTime(g.lastSeen.ms, g.lastSeen.zone === 'floating') : null,
          ]),
      });
      if (options.includeSamples) {
        for (const g of a.groups.slice(0, maxRows)) {
          const finding = findingOfGroup.get(g.id);
          const sample = g.samples[0];
          if (finding && sample)
            finding.evidence.push({
              text: r.text([sample.message, ...(sample.detail ?? []).slice(0, 5)].join('\n')),
            });
        }
      } else if (a.groups.length) {
        const text = note(locale, 'samples-excluded');
        if (!limitations.includes(text)) limitations.push(text);
      }
    } else {
      const s = a.summary;
      metric('harRequests', s.requests, f.n(s.requests));
      metric('harFailed', s.failed, f.n(s.failed));
      metric('harTransfer', s.transferBytes, f.bytes(s.transferBytes));
      metric('harDuration', s.durationMs, f.ms(s.durationMs));
      const failed = a.entries.filter((e) => e.status === 0 || e.status >= 400 || e.error);
      tables.push({
        id: 'har-requests',
        title: labels.report.har,
        columns: [
          { key: 'method', label: labels.report.method, type: 'text' },
          { key: 'url', label: labels.report.url, type: 'text' },
          { key: 'status', label: labels.report.status, type: 'number' },
          { key: 'type', label: labels.report.type, type: 'text' },
          { key: 'time', label: labels.report.timing, type: 'ms' },
          { key: 'size', label: labels.report.size, type: 'bytes' },
        ],
        rows: [
          ...failed,
          ...[...a.entries]
            .sort((x, y) => y.totalMs - x.totalMs)
            .filter((e) => !failed.includes(e)),
        ]
          .slice(0, maxRows * 2)
          .map((e) => [
            e.method,
            r.url(e.url),
            e.status,
            e.resourceType,
            Math.round(e.totalMs),
            e.transferSize ?? null,
          ]),
      });
    }
    // Several inputs produce tables of the same kind; the title says which file each one shows.
    for (const table of tables.slice(firstTable)) {
      table.input = index;
      if (sources.length > 1) table.title += `: ${inputs[index]!.name ?? `#${index + 1}`}`;
    }
  }

  // Correlation is only offered when both logs place events on the same clock.
  const access = sources.find((s) => s.analysis.kind === 'access')?.analysis as
    AccessAnalysis | undefined;
  const errors = sources.find((s) => s.analysis.kind === 'events')?.analysis as
    ErrorAnalysis | undefined;
  if (access && errors) {
    const ka = access.coverage.timeBasis.kind;
    const ke = errors.coverage.timeBasis.kind;
    const absolute = (k: string) => k === 'explicit' || k === 'assumed';
    if ((absolute(ka) && absolute(ke)) || (ka === 'floating' && ke === 'floating')) {
      const spike = access.findings.find((x) => x.id === 'access.server-error-spike');
      for (const ev of spike?.evidence ?? []) {
        if (ev.kind !== 'time-range') continue;
        const inWindow = errorsInWindow(errors, ev.from, ev.to);
        if (!inWindow.count) continue;
        const m = new Materializer(r, locale, ka === 'floating', crawlerNames);
        const finding: Finding = {
          id: 'correlation.errors-during-spike',
          severity: 'info',
          params: {
            from: reportTime(ev.from, ka === 'floating'),
            to: reportTime(ev.to, ka === 'floating'),
            requests: ev.count,
            errors: inWindow.count,
          },
          evidence: inWindow.groups.map((g) => ({
            kind: 'group' as const,
            groupId: g.id,
            title: g.template,
            count: g.count,
          })),
        };
        hypotheses.push(m.finding(finding, 'correlation'));
      }
    } else {
      limitations.push(note(locale, 'correlation-skipped'));
    }
  }

  const order: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  findings.sort((x, y) => order[x.severity] - order[y.severity]);
  const ipMode = r.options.ip;
  const notices = [note(locale, 'redaction-warning')];
  if (ipMode === 'pseudonymize') notices.push(note(locale, 'redaction-pseudonymized'));
  else if (ipMode === 'truncate') notices.push(note(locale, 'redaction-truncated'));
  else if (ipMode === 'keep') notices.push(note(locale, 'redaction-kept-ips'));

  return {
    schema: REPORT_SCHEMA,
    schemaVersion: REPORT_SCHEMA_VERSION,
    generator: { name: 'SupportKit', version: VERSION },
    generatedAt: (options.generatedAt ?? new Date()).toISOString(),
    locale,
    title: options.title ? r.text(options.title) : labels.report.title,
    inputs,
    ...(range
      ? {
          timeRange: {
            start: reportTime(range.start, range.floating),
            end: reportTime(range.end, range.floating),
            zone: range.floating ? 'local-unknown' : 'UTC',
          },
        }
      : {}),
    metrics,
    findings,
    hypotheses,
    tables,
    limitations,
    redaction: {
      ip: ipMode,
      email: r.options.email,
      queryAllowlist: [...r.options.queryAllowlist],
      counts: r.counts(),
      notices,
    },
  };
}
