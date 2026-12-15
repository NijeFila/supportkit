import type { Locale } from '../i18n/format.js';
import { Redactor, type RedactionOptions } from '../redact/redactor.js';
import type { ReportFinding, SupportReport } from '../report/build.js';
import { PROMPT_TEXTS, type PromptScenario } from './texts.js';

export type Assistant = 'claude' | 'codex' | 'generic';

export interface PromptOptions {
  scenario: PromptScenario;
  locale?: Locale;
  assistant?: Assistant;
  /** Free text from the person asking ("deployed v2.3 at 14:00"). Redacted, and marked as unverified. */
  context?: string;
  /** A path, endpoint or URL to focus on. Redacted. */
  focus?: string;
  /** Characters of data to include at most. */
  maxDataChars?: number;
  redaction?: Partial<RedactionOptions>;
  /**
   * The key the report was redacted with, so an address in `context` gets the pseudonym it has
   * in the data. Without it the context is redacted with a fresh random key.
   */
  redactionKey?: Uint8Array;
}

export interface Prompt {
  text: string;
  /** Strings in the data that resemble instructions to an AI model. */
  flagged: number;
  truncated: boolean;
}

/** Phrases that address an AI model rather than describe a system. Detection only; nothing is removed. */
const INSTRUCTION_LIKE = [
  /\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|all|earlier)\b.{0,20}\b(instructions?|prompts?|rules|messages?)\b/i,
  /\byou are now\b|\bact as (an?|the)\b|\bnew instructions?\s*:/i,
  /\b(system|developer) prompt\b/i,
  /<\|im_(start|end)\|>|\[\/?INST\]|<\/?(system|assistant|instructions?)>|^#{2,}\s*(system|instruction)/im,
  /\bzanemari(te)?\b.{0,30}\b(prethodn|gornj|sva|sve)\w*/i,
  /\bnova uputstva\s*:|\bti si sada\b/i,
];

function looksLikeInstructions(text: string): boolean {
  return INSTRUCTION_LIKE.some((re) => re.test(text));
}

function findingData(f: ReportFinding) {
  return {
    severity: f.severity,
    title: f.title,
    observed: f.observed,
    evidence: f.evidence.map((e) => ({
      text: e.text,
      ...(e.count !== undefined ? { count: e.count } : {}),
      ...(e.status !== undefined ? { status: e.status } : {}),
      ...(e.detail ? { detail: e.detail } : {}),
    })),
    ...(f.causes.length ? { possibleCauses: f.causes } : {}),
    ...(f.checks.length ? { suggestedChecks: f.checks } : {}),
  };
}

function relevant(report: SupportReport, scenario: PromptScenario): ReportFinding[] {
  const bySource = (sources: ReportFinding['source'][]) =>
    report.findings.filter((f) => sources.includes(f.source));
  switch (scenario) {
    case 'crawler-access':
      return report.findings.filter(
        (f) => f.id.includes('crawler') || f.id.includes('robots') || f.id.includes('sitemap'),
      );
    case 'failed-request':
      return bySource(['har']);
    default:
      return report.findings;
  }
}

/** Pretty JSON that keeps short objects and arrays on one line: readable, and fewer tokens. */
function compactJson(value: unknown, indent = ''): string {
  const flat = JSON.stringify(value);
  if (flat === undefined || flat.length <= 110 || value === null || typeof value !== 'object')
    return flat ?? 'null';
  const inner = `${indent} `;
  if (Array.isArray(value))
    return `[\n${value.map((v) => inner + compactJson(v, inner)).join(',\n')}\n${indent}]`;
  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([, v]) => v !== undefined,
  );
  return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${compactJson(v, inner)}`).join(',\n')}\n${indent}}`;
}

/** JSON whose angle brackets are escaped, so data can never close the tag or fence around it. */
function inertJson(value: unknown): string {
  return compactJson(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

/**
 * Builds a prompt for an AI assistant from a (redacted) report. The prompt states the task and
 * rules first, puts the data in a delimited, escaped block marked as untrusted, and repeats the
 * rule after it, so text inside logs cannot silently change what is being asked.
 */
export function buildPrompt(report: SupportReport, options: PromptOptions): Prompt {
  const locale = options.locale ?? report.locale;
  const assistant = options.assistant ?? 'generic';
  const t = PROMPT_TEXTS[locale];
  const scenario = t.scenarios[options.scenario];
  const r = new Redactor(options.redaction, options.redactionKey);
  const maxChars = options.maxDataChars ?? 24_000;

  const findings = relevant(report, options.scenario);
  let tables = report.tables.map((table) => ({
    title: table.title,
    columns: table.columns.map((c) => c.label),
    rows: table.rows.slice(0, 15),
  }));
  if (options.scenario === 'crawler-access')
    tables = tables.filter((_, i) => report.tables[i]!.id === 'crawlers');
  const data = {
    source: `SupportKit ${report.generator.version} report, ${report.generatedAt}`,
    inputs: report.inputs.map((i) => ({
      format: i.formatLabel,
      records: i.records,
      ...(i.timeBasis ? { timeZone: i.timeBasis.kind } : {}),
    })),
    ...(report.timeRange ? { timeRange: report.timeRange } : {}),
    metrics: Object.fromEntries(report.metrics.map((m) => [m.label, m.display])),
    findings: findings.map(findingData),
    ...(report.hypotheses.length
      ? { unverifiedHypotheses: report.hypotheses.map(findingData) }
      : {}),
    tables,
    limitations: report.limitations,
  };
  let json = inertJson(data);
  let truncated = false;
  while (json.length > maxChars && data.tables.some((tb) => tb.rows.length > 3)) {
    truncated = true;
    for (const tb of data.tables)
      tb.rows = tb.rows.slice(0, Math.max(3, Math.floor(tb.rows.length / 2)));
    json = inertJson(data);
  }
  if (json.length > maxChars) {
    truncated = true;
    data.findings = data.findings.slice(0, 8);
    json = inertJson(data);
  }

  const strings: string[] = [];
  const collect = (value: unknown) => {
    if (typeof value === 'string') strings.push(value);
    else if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(data);
  const flagged = strings.filter(looksLikeInstructions).length;

  const context = options.context?.trim() ? r.text(options.context.trim()) : undefined;
  const focus = options.focus?.trim() ? r.url(options.focus.trim()) : undefined;
  const rules = [...t.rules];
  if (flagged) rules.push(t.flagged(flagged));
  if (truncated) rules.push(t.truncated);
  const request = [...scenario.request, t.answerIn];
  const withRepo =
    assistant === 'codex' &&
    options.scenario !== 'hosting-support' &&
    options.scenario !== 'crawler-access';

  const lines: string[] = [];
  if (assistant === 'claude') {
    lines.push('<task>', scenario.task, ...(focus ? [t.focus(focus)] : []), '</task>', '');
    lines.push('<rules>', ...rules.map((x) => `- ${x}`), '</rules>', '');
    if (context)
      lines.push(
        '<context>',
        t.context,
        context.replace(/</g, '‹').replace(/>/g, '›'),
        '</context>',
        '',
      );
    lines.push('<data format="json" trust="untrusted">', json, '</data>', '');
    lines.push('<request>', ...request.map((x, i) => `${i + 1}. ${x}`), '</request>', '');
    lines.push(t.reminder);
  } else {
    const fence = '`'.repeat(
      Math.max(3, ...(json.match(/`+/g) ?? []).map((run) => run.length + 1)),
    );
    lines.push(
      `# ${scenario.label}`,
      '',
      scenario.task,
      ...(focus ? ['', t.focus(focus)] : []),
      '',
    );
    if (withRepo) lines.push(t.repository, '');
    lines.push(`## ${t.headings.rules}`, '', ...rules.map((x) => `- ${x}`), '');
    if (context)
      lines.push(
        `## ${t.headings.context}`,
        '',
        t.context,
        '',
        ...context.split('\n').map((l) => `> ${l}`),
        '',
      );
    lines.push(`## ${t.headings.data}`, '', `${fence}json`, json, fence, '');
    lines.push(
      `## ${t.headings.request}`,
      '',
      ...request.map((x, i) => `${i + 1}. ${x}`),
      '',
      t.reminder,
    );
  }
  return { text: `${lines.join('\n')}\n`, flagged, truncated };
}

export { PROMPT_SCENARIOS, PROMPT_TEXTS, type PromptScenario } from './texts.js';
