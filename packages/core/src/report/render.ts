import { catalog, formatter, type Locale } from '../i18n/index.js';
import type { ReportEvidence, ReportFinding, ReportTable, SupportReport } from './build.js';

/**
 * Renderers for the report. All of them treat every string in the report as untrusted: it may
 * contain markup, Markdown, formula prefixes or text addressed to an AI model, taken from logs.
 */

// ---------------------------------------------------------------------------------------------
// Markdown

/**
 * Escapes text so Markdown and embedded HTML render literally. Parentheses and # need no escape:
 * with [ and ] escaped no link can form, and this text never starts a line.
 */
export function markdownText(text: string): string {
  return text.replace(/[\\`*_[\]<>|~]/g, '\\$&').replace(/\r?\n/g, ' ');
}

/** Inline code span with a fence longer than any backtick run inside, so nothing breaks out. */
export function markdownCode(text: string, inTable = false): string {
  let value = text.replace(/\r?\n/g, ' ⏎ ');
  if (inTable) value = value.replace(/\|/g, '\\|');
  const longest = Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = value.startsWith('`') || value.endsWith('`') || value.startsWith(' ') ? ' ' : '';
  return `${fence}${pad}${value}${pad}${fence}`;
}

function formatCell(
  value: string | number | null,
  type: ReportTable['columns'][number]['type'],
  locale: Locale,
): string {
  if (value === null) return '—';
  const f = formatter(locale);
  if (typeof value === 'number') {
    if (type === 'percent') return f.pct(value);
    if (type === 'bytes') return f.bytes(value);
    if (type === 'ms') return f.ms(value);
    return f.n(value);
  }
  return value;
}

const DURATION_KEYS = new Set(['waitMs', 'totalMs', 'p95', 'mean', 'max']);
const BYTE_KEYS = new Set(['bytes', 'contentBytes']);

/** "requests: 158, share: 25%": known keys translated, shares as percentages, times and sizes with units. */
export function evidenceDetail(detail: Record<string, string | number>, locale: Locale): string {
  const f = formatter(locale);
  const names = catalog(locale).labels.detail;
  const value = (key: string, v: string | number) => {
    if (typeof v !== 'number') return v;
    if (key === 'share') return f.pct(v);
    if (DURATION_KEYS.has(key)) return f.ms(v);
    if (BYTE_KEYS.has(key)) return f.bytes(v);
    return f.n(v, 2);
  };
  return Object.entries(detail)
    .map(([k, v]) => `${names[k] ?? k}: ${value(k, v)}`)
    .join(', ');
}

/** "secrets: 3, addresses: 12", with category names in the report language. */
export function redactionCounts(report: SupportReport): string {
  const f = formatter(report.locale);
  const names = catalog(report.locale).labels.redacted;
  return Object.entries(report.redaction.counts)
    .map(([k, v]) => `${names[k] ?? k}: ${f.n(v)}`)
    .join(', ');
}

function evidenceLine(e: ReportEvidence, locale: Locale, md: boolean): string {
  const f = formatter(locale);
  const parts = [md ? markdownCode(e.text) : e.text];
  if (e.status !== undefined) parts.push(`→ ${e.status}`);
  if (e.count !== undefined) parts.push(`× ${f.n(e.count)}`);
  if (e.detail && Object.keys(e.detail).length) {
    const detail = evidenceDetail(e.detail, locale);
    parts.push(md ? `(${markdownText(detail)})` : `(${detail})`);
  }
  return parts.join(' ');
}

function markdownFinding(finding: ReportFinding, index: number, locale: Locale): string[] {
  const l = catalog(locale).labels;
  const lines = [
    `### ${index}. ${l.severity[finding.severity]}: ${markdownText(finding.title)}`,
    '',
  ];
  lines.push(`**${l.report.observed}:** ${markdownText(finding.observed)}`, '');
  if (finding.evidence.length) {
    lines.push(`**${l.report.evidence}:**`, '');
    for (const e of finding.evidence) lines.push(`- ${evidenceLine(e, locale, true)}`);
    lines.push('');
  }
  if (finding.causes.length) {
    lines.push(`**${l.report.causes}:**`, '');
    for (const c of finding.causes) lines.push(`- ${markdownText(c)}`);
    lines.push('');
  }
  if (finding.checks.length) {
    lines.push(`**${l.report.checks}:**`, '');
    for (const c of finding.checks) lines.push(`- ${markdownText(c)}`);
    lines.push('');
  }
  if (finding.references.length) {
    lines.push(`${l.report.references}: ${finding.references.map((r) => `<${r}>`).join(', ')}`, '');
  }
  return lines;
}

function markdownTable(table: ReportTable, locale: Locale): string[] {
  if (!table.rows.length) return [];
  const header = `| ${table.columns.map((c) => markdownText(c.label)).join(' | ')} |`;
  const align = `| ${table.columns.map((c) => (c.type === 'text' || c.type === 'time' ? '---' : '---:')).join(' | ')} |`;
  const rows = table.rows.map(
    (row) =>
      `| ${row
        .map((cell, i) => {
          const column = table.columns[i]!;
          const text = formatCell(cell, column.type, locale);
          return column.type === 'text' && typeof cell === 'string'
            ? markdownCode(text, true)
            : markdownText(text);
        })
        .join(' | ')} |`,
  );
  return [`### ${markdownText(table.title)}`, '', header, align, ...rows, ''];
}

export function renderMarkdown(report: SupportReport): string {
  const locale = report.locale;
  const l = catalog(locale).labels.report;
  const f = formatter(locale);
  const out: string[] = [`# ${markdownText(report.title)}`, ''];
  out.push(
    `${l.generated}: ${report.generatedAt.slice(0, 19).replace('T', ' ')} UTC · SupportKit ${report.generator.version}`,
    '',
  );
  out.push(`> ${markdownText(l.notAnonymous)}`, '');

  out.push(`## ${l.input}`, '');
  for (const input of report.inputs) {
    const name = input.name ? `${markdownCode(input.name)} — ` : '';
    const how = input.detected ? l.detected : l.chosen;
    out.push(
      `- ${name}${markdownText(input.formatLabel)} (${how}); ${l.records.toLowerCase()}: ${f.n(input.records)}`,
    );
    if (input.lines !== undefined) {
      out.push(
        `  ${l.lines}: ${f.n(input.lines)}; ${l.invalid.toLowerCase()}: ${f.n(input.invalidLines ?? 0)}; ${l.skipped.toLowerCase()}: ${f.n(input.skippedLines ?? 0)}; ${l.oversized.toLowerCase()}: ${f.n(input.oversizedLines ?? 0)}`,
      );
    }
  }
  if (report.timeRange) {
    out.push('', `${l.timeRange}: ${report.timeRange.start} – ${report.timeRange.end}`);
  }
  out.push('');

  if (report.metrics.length) {
    out.push(`## ${l.metrics}`, '');
    for (const m of report.metrics)
      out.push(`- **${markdownText(m.label)}:** ${markdownText(m.display)}`);
    out.push('');
  }

  out.push(`## ${l.findings}`, '');
  if (!report.findings.length) out.push(l.noFindings, '');
  report.findings.forEach((finding, i) => out.push(...markdownFinding(finding, i + 1, locale)));

  if (report.hypotheses.length) {
    out.push(`## ${l.hypotheses}`, '');
    report.hypotheses.forEach((finding, i) => out.push(...markdownFinding(finding, i + 1, locale)));
  }

  for (const table of report.tables) out.push(...markdownTable(table, locale));

  if (report.limitations.length) {
    out.push(`## ${l.limitations}`, '');
    for (const text of report.limitations) out.push(`- ${markdownText(text)}`);
    out.push('');
  }
  out.push(`## ${l.redaction}`, '');
  for (const text of report.redaction.notices) out.push(`- ${markdownText(text)}`);
  const counts = redactionCounts(report);
  if (counts) out.push(`- ${markdownText(counts)}`);
  out.push('');
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------
// HTML

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"'`]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

const CSS = `
:root{color-scheme:light dark;--ink:#1d2430;--muted:#5b6475;--line:#d9dee7;--bg:#fbfbfd;--card:#fff;--crit:#b42318;--warn:#a15c07;--info:#2f5f98}
@media (prefers-color-scheme:dark){:root{--ink:#e7ebf2;--muted:#a3adbd;--line:#2f3746;--bg:#12161d;--card:#191f28;--crit:#ff8a80;--warn:#f5b453;--info:#8bb6ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:980px;margin:0 auto;padding:32px 20px 64px}h1{font-size:1.75rem;margin:0 0 4px}h2{font-size:1.2rem;margin:40px 0 12px;padding-top:12px;border-top:1px solid var(--line)}h3{font-size:1.05rem;margin:0 0 8px}
.meta{color:var(--muted);font-size:.9rem}.notice{border:1px solid var(--line);background:var(--card);padding:12px 16px;border-radius:8px;margin:20px 0}
.finding{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin:14px 0}
.sev{display:inline-block;font-size:.8rem;font-weight:600;padding:1px 8px;border-radius:999px;border:1px solid currentColor;margin-right:8px}
.critical{color:var(--crit)}.warning{color:var(--warn)}.info{color:var(--info)}
code{font:0.9em ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%;font-size:.92rem;margin:8px 0 20px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;margin:0}dt{color:var(--muted)}dd{margin:0;font-variant-numeric:tabular-nums}
.label{font-weight:600;margin:10px 0 4px}ul{margin:4px 0;padding-left:20px}
`;

function htmlFinding(finding: ReportFinding, locale: Locale): string {
  const l = catalog(locale).labels;
  const list = (items: string[]) =>
    `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>`;
  return `<section class="finding">
<h3><span class="sev ${finding.severity}">${escapeHtml(l.severity[finding.severity])}</span>${escapeHtml(finding.title)}</h3>
<p class="label">${escapeHtml(l.report.observed)}</p><p>${escapeHtml(finding.observed)}</p>
${finding.evidence.length ? `<p class="label">${escapeHtml(l.report.evidence)}</p><ul>${finding.evidence.map((e) => `<li><code>${escapeHtml(e.text)}</code>${escapeHtml(evidenceLine({ ...e, text: '' }, locale, false))}</li>`).join('')}</ul>` : ''}
${finding.causes.length ? `<p class="label">${escapeHtml(l.report.causes)}</p>${list(finding.causes)}` : ''}
${finding.checks.length ? `<p class="label">${escapeHtml(l.report.checks)}</p>${list(finding.checks)}` : ''}
${finding.references.length ? `<p class="meta">${escapeHtml(l.report.references)}: ${finding.references.map((r) => (/^https:\/\/[\w.-]+\//.test(r) ? `<a href="${escapeHtml(r)}" rel="noopener noreferrer">${escapeHtml(r)}</a>` : escapeHtml(r))).join(', ')}</p>` : ''}
</section>`;
}

function htmlTable(table: ReportTable, locale: Locale): string {
  if (!table.rows.length) return '';
  const numeric = (t: string) => t !== 'text' && t !== 'time';
  return `<h3>${escapeHtml(table.title)}</h3><table><thead><tr>${table.columns
    .map((c) => `<th scope="col"${numeric(c.type) ? ' class="n"' : ''}>${escapeHtml(c.label)}</th>`)
    .join('')}</tr></thead><tbody>${table.rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell, i) => {
            const column = table.columns[i]!;
            const text = escapeHtml(formatCell(cell, column.type, locale));
            return numeric(column.type)
              ? `<td class="n">${text}</td>`
              : `<td>${column.type === 'text' ? `<code>${text}</code>` : text}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('')}</tbody></table>`;
}

/**
 * A single self-contained HTML file: inline CSS, no scripts, no external requests, and a
 * Content-Security-Policy that forbids both, so a hostile string cannot run or phone home.
 * Links appear only for documentation references, never for URLs taken from the input.
 */
export function renderHtml(report: SupportReport): string {
  const locale = report.locale;
  const l = catalog(locale).labels.report;
  const f = formatter(locale);
  const inputs = report.inputs
    .map(
      (input) =>
        `<li>${input.name ? `<code>${escapeHtml(input.name)}</code> — ` : ''}${escapeHtml(input.formatLabel)} (${escapeHtml(input.detected ? l.detected : l.chosen)}); ${escapeHtml(l.records.toLowerCase())}: ${escapeHtml(f.n(input.records))}${input.lines !== undefined ? `; ${escapeHtml(l.invalid.toLowerCase())}: ${escapeHtml(f.n(input.invalidLines ?? 0))}` : ''}</li>`,
    )
    .join('');
  const metrics = report.metrics
    .map((m) => `<dt>${escapeHtml(m.label)}</dt><dd>${escapeHtml(m.display)}</dd>`)
    .join('');
  return `<!DOCTYPE html>
<html lang="${locale === 'sr' ? 'sr-Latn' : 'en'}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(report.title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>${escapeHtml(report.title)}</h1>
<p class="meta">${escapeHtml(l.generated)}: ${escapeHtml(report.generatedAt.slice(0, 19).replace('T', ' '))} UTC · SupportKit ${escapeHtml(report.generator.version)}</p>
<p class="notice">${escapeHtml(l.notAnonymous)}</p>
<h2>${escapeHtml(l.input)}</h2>
<ul>${inputs}</ul>
${report.timeRange ? `<p>${escapeHtml(l.timeRange)}: ${escapeHtml(report.timeRange.start)} – ${escapeHtml(report.timeRange.end)}</p>` : ''}
${metrics ? `<h2>${escapeHtml(l.metrics)}</h2><dl>${metrics}</dl>` : ''}
<h2>${escapeHtml(l.findings)}</h2>
${report.findings.length ? report.findings.map((x) => htmlFinding(x, locale)).join('\n') : `<p>${escapeHtml(l.noFindings)}</p>`}
${report.hypotheses.length ? `<h2>${escapeHtml(l.hypotheses)}</h2>${report.hypotheses.map((x) => htmlFinding(x, locale)).join('\n')}` : ''}
${report.tables.map((t) => htmlTable(t, locale)).join('\n')}
${report.limitations.length ? `<h2>${escapeHtml(l.limitations)}</h2><ul>${report.limitations.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : ''}
<h2>${escapeHtml(l.redaction)}</h2>
<ul>${report.redaction.notices.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}${
    redactionCounts(report) ? `<li>${escapeHtml(redactionCounts(report))}</li>` : ''
  }</ul>
</main>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------------------------
// CSV

/**
 * Spreadsheet applications execute cells that start with =, +, -, @, tab or carriage return
 * (OWASP "CSV injection"). Text cells starting that way get a leading apostrophe; numbers stay
 * numbers.
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = value;
  if (/^[\s\u00a0]*[=+\-@\t\r\uff1d\uff0b\uff0d\uff20]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) || text !== value ? `"${text.replace(/"/g, '""')}"` : text;
}

export function renderCsv(table: ReportTable, options: { bom?: boolean } = {}): string {
  const lines = [
    table.columns.map((c) => csvCell(c.label)).join(','),
    ...table.rows.map((row) => row.map(csvCell).join(',')),
  ];
  return `${options.bom ? '﻿' : ''}${lines.join('\r\n')}\r\n`;
}

export function renderJson(report: SupportReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
