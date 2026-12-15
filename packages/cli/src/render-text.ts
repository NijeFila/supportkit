import {
  catalog,
  evidenceDetail,
  formatter,
  type Analysis,
  type Locale,
  type ReportTable,
  type SupportReport,
} from '@nijefila/supportkit-core';

export interface Style {
  bold(s: string): string;
  dim(s: string): string;
  red(s: string): string;
  yellow(s: string): string;
  cyan(s: string): string;
  green(s: string): string;
}

const wrap = (open: number, close: number) => (s: string) => `\u001b[${open}m${s}\u001b[${close}m`;
export const COLOR: Style = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  red: wrap(31, 39),
  yellow: wrap(33, 39),
  cyan: wrap(36, 39),
  green: wrap(32, 39),
};
const id = (s: string) => s;
export const PLAIN: Style = { bold: id, dim: id, red: id, yellow: id, cyan: id, green: id };

/** Terminal control characters from log data must not reach the terminal. */
export function printable(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '�');
}

function width(text: string): number {
  return [...text].length;
}

function pad(text: string, size: number, right = false): string {
  const gap = Math.max(0, size - width(text));
  return right ? ' '.repeat(gap) + text : text + ' '.repeat(gap);
}

function truncate(text: string, max: number): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text;
}

export function renderTable(
  table: ReportTable,
  locale: Locale,
  style: Style,
  maxWidth = 100,
): string[] {
  if (!table.rows.length) return [];
  const f = formatter(locale);
  const cells = table.rows.map((row) =>
    row.map((value, i) => {
      const type = table.columns[i]!.type;
      if (value === null) return '—';
      if (typeof value === 'number') {
        if (type === 'percent') return f.pct(value);
        if (type === 'bytes') return f.bytes(value);
        if (type === 'ms') return f.ms(value);
        return f.n(value);
      }
      return printable(value);
    }),
  );
  const headers = table.columns.map((c) => c.label);
  const widths = headers.map((h, i) => Math.max(width(h), ...cells.map((r) => width(r[i]!))));
  // The widest text column gives up width first, then the next widest, down to 12 characters.
  let excess = widths.reduce((a, b) => a + b + 2, 0) - 2 - maxWidth;
  while (excess > 0) {
    let widest = -1;
    table.columns.forEach((c, i) => {
      if (c.type === 'text' && widths[i]! > 12 && (widest === -1 || widths[i]! > widths[widest]!))
        widest = i;
    });
    if (widest === -1) break;
    const cut = Math.min(excess, widths[widest]! - 12);
    widths[widest] = widths[widest]! - cut;
    excess -= cut;
  }
  const numeric = table.columns.map((c) => c.type !== 'text' && c.type !== 'time');
  const line = (values: string[]) =>
    values.map((v, i) => pad(truncate(v, widths[i]!), widths[i]!, numeric[i])).join('  ');
  return [style.bold(table.title), style.dim(line(headers)), ...cells.map(line), ''];
}

export function renderText(
  report: SupportReport,
  analyses: Analysis[],
  style: Style,
  columns = 100,
): string {
  const locale = report.locale;
  const f = formatter(locale);
  const labels = catalog(locale).labels;
  const out: string[] = [];
  out.push(style.bold(`SupportKit ${report.generator.version}`));
  for (const [i, input] of report.inputs.entries()) {
    const analysis = analyses[i]!;
    const how = input.detected ? labels.report.detected : labels.report.chosen;
    out.push(
      `${input.name ? `${printable(input.name)}: ` : ''}${printable(input.formatLabel)} (${how})`,
    );
    if (analysis.kind !== 'har') {
      const c = analysis.coverage;
      const zone =
        c.timeBasis.kind === 'floating'
          ? 'local, zone not recorded'
          : c.timeBasis.kind === 'assumed'
            ? `assumed ${c.timeBasis.assumedZone}`
            : c.timeBasis.offsets.join(', ') || c.timeBasis.kind;
      out.push(
        style.dim(
          `${labels.report.records}: ${f.n(c.records)} · ${labels.report.lines}: ${f.n(c.lines)} · ${labels.report.invalid}: ${f.n(c.invalidLines)} · ${f.bytes(c.bytesRead)}${c.compression === 'gzip' ? ' gzip' : ''} · ${labels.report.timeZone}: ${zone}`,
        ),
      );
    }
  }
  if (report.timeRange)
    out.push(`${labels.report.timeRange}: ${report.timeRange.start} – ${report.timeRange.end}`);
  out.push('');
  if (report.metrics.length) {
    out.push(report.metrics.map((m) => `${m.label}: ${style.bold(m.display)}`).join(' · '));
    out.push('');
  }

  out.push(style.bold(labels.report.findings));
  if (!report.findings.length) out.push(`  ${labels.report.noFindings}`);
  for (const finding of report.findings) {
    const mark =
      finding.severity === 'critical'
        ? style.red('✖')
        : finding.severity === 'warning'
          ? style.yellow('▲')
          : style.cyan('●');
    const tag = labels.severity[finding.severity];
    out.push(`${mark} ${style.bold(printable(finding.title))} ${style.dim(`(${tag})`)}`);
    out.push(`  ${printable(finding.observed)}`);
    for (const e of finding.evidence.slice(0, 5)) {
      const detail = e.detail ? ` ${style.dim(printable(evidenceDetail(e.detail, locale)))}` : '';
      out.push(
        `    ${printable(truncate(e.text, columns - 20))}${e.status !== undefined ? ` → ${e.status}` : ''}${e.count !== undefined ? ` ×${f.n(e.count)}` : ''}${detail}`,
      );
    }
    if (finding.checks.length)
      out.push(style.dim(`  ${labels.report.checks}: ${printable(finding.checks[0]!)}`));
  }
  out.push('');
  for (const hypothesis of report.hypotheses) {
    out.push(
      `${style.cyan('?')} ${style.bold(printable(hypothesis.title))} ${style.dim(`(${labels.report.unverified})`)}`,
    );
    out.push(`  ${printable(hypothesis.observed)}`, '');
  }
  for (const table of report.tables) out.push(...renderTable(table, locale, style, columns));
  if (report.limitations.length) {
    out.push(style.bold(labels.report.limitations));
    for (const text of report.limitations) out.push(style.dim(`  - ${printable(text)}`));
    out.push('');
  }
  return `${out.join('\n')}\n`;
}
