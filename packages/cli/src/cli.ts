#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ACCESS_FORMATS,
  analyzeAccessLog,
  analyzeErrorLog,
  analyzeHar,
  analyzeLog,
  buildPrompt,
  buildReport,
  ClientClassifier,
  CRAWLERS,
  detectFormat,
  EVENT_FORMATS,
  InputError,
  isAbortError,
  isPrivateIp,
  LimitExceededError,
  LineReader,
  looksLikeHar,
  w3cLineSanitizer,
  openLog,
  parseAssumedZone,
  parseFieldMapping,
  parseIp,
  PROMPT_SCENARIOS,
  Redactor,
  renderCsv,
  renderHtml,
  renderJson,
  renderMarkdown,
  sanitizeHar,
  VERSION,
  wallClockToUtc,
  type AccessAnalysisOptions,
  type Analysis,
  type ClientType,
  type CrawlerIdentity,
  type Level,
  type Limits,
  type Locale,
  type Progress,
  type ReportOptions,
  type TimeWindow,
} from '@nijefila/supportkit-core';
import {
  byteSize,
  HELP,
  list,
  oneOf,
  parse,
  positiveInt,
  UsageError,
  type Command,
  type Options,
} from './args.js';
import { verifyByDns, type DnsCandidate } from './dns.js';
import {
  openOutput,
  readHead,
  resolveInputs,
  writeOutput,
  type InputFile,
  type Output,
} from './io.js';
import { loadRanges, updateRanges } from './ranges.js';
import { COLOR, PLAIN, printable, renderTable, renderText, type Style } from './render-text.js';

export interface Io {
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
  stderr: NodeJS.WriteStream;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

export const EXIT = {
  ok: 0,
  error: 1,
  usage: 2,
  input: 3,
  limit: 4,
  failOn: 5,
  interrupted: 130,
} as const;

const OUTPUT_FORMATS = ['text', 'json', 'markdown', 'html', 'csv'] as const;
type OutputFormat = (typeof OUTPUT_FORMATS)[number];
const CLIENT_TYPES: readonly ClientType[] = [
  'browser',
  'crawler',
  'tool',
  'scanner',
  'monitoring',
  'unknown-bot',
  'empty',
  'other',
];
const IDENTITIES: readonly CrawlerIdentity[] = ['verified', 'mismatch', 'unverified'];
const LEVELS: readonly Level[] = [
  'fatal',
  'error',
  'warning',
  'notice',
  'info',
  'debug',
  'unknown',
];

/**
 * Times without an offset are read on the log's own clock: wall-clock values for logs without a
 * zone, or the --timezone zone when one is given; with neither, as UTC for logs that record zones.
 */
export function parseUserTime(text: string, timezone: string | undefined, name: string): number {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(
      text.trim(),
    );
  if (!m)
    throw new UsageError(
      `--${name}: cannot read "${text}". Use 2024-03-05T10:00 or 2024-03-05 10:00:00+01:00.`,
    );
  const [year, month, day, hour, minute, second] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? 0));
  const wall = Date.UTC(year!, month! - 1, day!, hour!, minute!, second!);
  // Date.UTC rolls 31 February over into March; a filter on the wrong day would be silent.
  if (
    new Date(wall).getUTCDate() !== day ||
    month! > 12 ||
    hour! > 23 ||
    minute! > 59 ||
    second! > 59
  )
    throw new UsageError(`--${name}: "${text}" is not a date and time that exists.`);
  if (m[7]) {
    const offset =
      m[7].toUpperCase() === 'Z'
        ? 0
        : (m[7][0] === '-' ? -1 : 1) * (Number(m[7].slice(1, 3)) * 60 + Number(m[7].slice(-2)));
    return wall - offset * 60_000;
  }
  if (!timezone) return wall;
  const zone = parseAssumedZone(timezone);
  return zone.kind === 'fixed' ? wall - zone.offset * 60_000 : wallClockToUtc(zone.zone, wall).ms;
}

function windows(options: Options): TimeWindow[] | undefined {
  if (options.split && options.window)
    throw new UsageError('Use either --split or --window, not both.');
  if (options.split) {
    const at = parseUserTime(options.split, options.timezone, 'split');
    return [
      { label: 'before', to: at },
      { label: 'after', from: at },
    ];
  }
  if (options.window) {
    if (options.window.length !== 2)
      throw new UsageError('--window must be given exactly twice (two windows to compare).');
    return options.window.map((w, i) => {
      const [from, to] = w.split('..');
      if (!from || !to)
        throw new UsageError(
          `--window "${w}": use from..to, e.g. 2024-03-05T10:00..2024-03-05T11:00`,
        );
      return {
        label: `${String.fromCharCode(65 + i)} (${from}..${to})`,
        from: parseUserTime(from, options.timezone, 'window'),
        to: parseUserTime(to, options.timezone, 'window'),
      };
    });
  }
  return undefined;
}

function limits(options: Options): Partial<Limits> | undefined {
  const out: Partial<Limits> = {};
  const lineLength = positiveInt(options['max-line-length'], 'max-line-length');
  const decompressed = byteSize(options['max-decompressed'], 'max-decompressed');
  const har = byteSize(options['max-har-size'], 'max-har-size');
  if (lineLength) out.maxLineLength = lineLength;
  if (decompressed) out.maxDecompressedBytes = decompressed;
  if (har) out.maxHarBytes = har;
  return Object.keys(out).length ? out : undefined;
}

function reportOptions(options: Options, locale: Locale): ReportOptions {
  const ip = oneOf(options.ip, ['pseudonymize', 'truncate', 'remove', 'keep'] as const, 'ip');
  const email = oneOf(options.email, ['remove', 'mask', 'keep'] as const, 'email');
  const keep = list(options['keep-query']);
  const top = positiveInt(options.top, 'top');
  return {
    locale,
    redaction: {
      ...(ip ? { ip } : {}),
      ...(email ? { email } : {}),
      ...(keep ? { queryAllowlist: keep } : {}),
    },
    ...(options['include-samples'] ? { includeSamples: true } : {}),
    ...(top ? { maxRows: top } : {}),
    ...(options.title ? { title: options.title } : {}),
  };
}

class Session {
  readonly style: Style;
  private lastProgress = 0;

  constructor(
    readonly io: Io,
    readonly options: Options,
  ) {
    const color = !options['no-color'] && !io.env.NO_COLOR && Boolean(io.stdout.isTTY);
    this.style = color ? COLOR : PLAIN;
  }

  get locale(): Locale {
    return oneOf(this.options.lang, ['en', 'sr'] as const, 'lang') ?? 'en';
  }

  note(text: string): void {
    if (!this.options.quiet) this.io.stderr.write(`${text}\n`);
  }

  progress(name: string): ((p: Progress) => void) | undefined {
    const show = this.options.progress ?? (Boolean(this.io.stderr.isTTY) && !this.options.quiet);
    if (!show) return undefined;
    return (p) => {
      const now = Date.now();
      if (now - this.lastProgress < 200 && (!p.totalBytes || p.bytesRead < p.totalBytes)) return;
      this.lastProgress = now;
      const pct = p.totalBytes
        ? ` ${Math.min(100, Math.floor((p.bytesRead / p.totalBytes) * 100))}%`
        : '';
      this.io.stderr.write(`\r${printable(name)}:${pct} ${p.lines.toLocaleString('en')} lines`);
      if (p.totalBytes && p.bytesRead >= p.totalBytes) this.io.stderr.write('\n');
    };
  }

  baseOptions(input: InputFile): AccessAnalysisOptions {
    const o = this.options;
    const progress = this.progress(input.name);
    return {
      ...(o['input-format'] ? { format: o['input-format'] } : {}),
      ...(o['log-pattern'] ? { pattern: o['log-pattern'] } : {}),
      ...(o.map ? { mapping: parseFieldMapping(o.map) } : {}),
      ...(o.timezone ? { timezone: o.timezone } : {}),
      ...(limits(o) ? { limits: limits(o)! } : {}),
      ...(this.io.signal ? { signal: this.io.signal } : {}),
      ...(input.size !== undefined ? { totalBytes: input.size } : {}),
      ...(progress ? { onProgress: progress } : {}),
      ...(positiveInt(o.top, 'top') ? { top: Math.max(positiveInt(o.top, 'top')!, 20) } : {}),
      ...(o['group-ids'] ? { normalize: { groupIds: true } } : {}),
    };
  }

  accessFilter(): AccessAnalysisOptions['filter'] {
    const o = this.options;
    const filter: NonNullable<AccessAnalysisOptions['filter']> = {
      ...(o.since ? { from: parseUserTime(o.since, o.timezone, 'since') } : {}),
      ...(o.until ? { to: parseUserTime(o.until, o.timezone, 'until') } : {}),
      ...(list(o.status) ? { status: list(o.status)! } : {}),
      ...(o.path ? { path: o.path } : {}),
      ...(list(o.method) ? { method: list(o.method)! } : {}),
      ...(list(o.host) ? { host: list(o.host)! } : {}),
      ...(list(o.crawler) ? { crawler: list(o.crawler)! } : {}),
    };
    const clients = list(o.client);
    if (clients) filter.clientType = clients.map((c) => oneOf(c, CLIENT_TYPES, 'client')!);
    const identities = list(o.identity);
    if (identities) filter.identity = identities.map((c) => oneOf(c, IDENTITIES, 'identity')!);
    const minDuration = o['min-duration'] === undefined ? undefined : Number(o['min-duration']);
    if (minDuration !== undefined) {
      if (!(minDuration >= 0))
        throw new UsageError('--min-duration must be a number of milliseconds.');
      filter.minDurationMs = minDuration;
    }
    return Object.keys(filter).length ? filter : undefined;
  }

  errorFilter() {
    const o = this.options;
    const levels = list(o.level)?.map((l) => oneOf(l, LEVELS, 'level')!);
    const filter = {
      ...(o.since ? { from: parseUserTime(o.since, o.timezone, 'since') } : {}),
      ...(o.until ? { to: parseUserTime(o.until, o.timezone, 'until') } : {}),
      ...(levels ? { levels } : {}),
    };
    return Object.keys(filter).length ? filter : undefined;
  }

  isHar(input: InputFile): boolean {
    const o = this.options;
    if (o['input-format'] === 'har') return true;
    if (/\.har(\.gz)?$/i.test(input.name)) return true;
    // HAR files are often saved as .json; the first bytes tell them apart from JSON logs.
    return !o['input-format'] && !o['log-pattern'] && input.path !== undefined
      ? looksLikeHar(readHead(input.path))
      : false;
  }

  async analyze(input: InputFile, kind: 'any' | 'access' | 'events' | 'har'): Promise<Analysis> {
    const base = this.baseOptions(input);
    const win = windows(this.options);
    if (kind === 'har' || (kind === 'any' && this.isHar(input))) {
      const {
        format: _f,
        pattern: _p,
        mapping: _m,
        timezone: _t,
        top: _top,
        normalize: _n,
        ...harOptions
      } = base;
      return analyzeHar(input.open(), harOptions);
    }
    const needRanges = kind !== 'events';
    const ranges = needRanges
      ? await loadRanges({
          ...(this.options.ranges ? { ranges: this.options.ranges } : {}),
          noRanges: Boolean(this.options['no-ranges']),
        })
      : undefined;
    const accessFilter = this.accessFilter();
    const errorFilter = this.errorFilter();
    const shared = { ...base, ...(win ? { windows: win } : {}) };
    if (kind === 'access') {
      return analyzeAccessLog(input.open(), {
        ...shared,
        ...(accessFilter ? { filter: accessFilter } : {}),
        ...(ranges?.index ? { ranges: ranges.index } : {}),
      });
    }
    if (kind === 'events')
      return analyzeErrorLog(input.open(), {
        ...shared,
        ...(errorFilter ? { filter: errorFilter } : {}),
      });
    return analyzeLog(input.open(), {
      ...shared,
      ...(accessFilter ? { filter: accessFilter } : {}),
      ...(errorFilter ? { errorFilter } : {}),
      ...(ranges?.index ? { ranges: ranges.index } : {}),
    });
  }
}

async function analysisCommand(
  session: Session,
  command: Command,
  inputs: InputFile[],
): Promise<{ text: string | Uint8Array; analyses: Analysis[] }> {
  const o = session.options;
  const kind =
    command === 'errors'
      ? 'events'
      : command === 'crawlers'
        ? 'access'
        : command === 'har'
          ? 'har'
          : 'any';
  const analyses: Analysis[] = [];
  for (const input of inputs) analyses.push(await session.analyze(input, kind));
  const sources = analyses.map((analysis, i) => ({ name: inputs[i]!.name, analysis }));
  const defaultFormat: OutputFormat = command === 'report' ? 'markdown' : 'text';
  const format = oneOf(o.format, OUTPUT_FORMATS, 'format') ?? defaultFormat;
  const locale = session.locale;

  if (command === 'prompt') {
    const scenario =
      oneOf(o.scenario, PROMPT_SCENARIOS, 'scenario') ??
      (analyses.some((a) => a.kind === 'har') ? 'failed-request' : 'server-errors');
    const assistant =
      oneOf(o.assistant, ['claude', 'codex', 'generic'] as const, 'assistant') ?? 'generic';
    // One key for both, so an address in --context matches its pseudonym in the data.
    const redactionKey = crypto.getRandomValues(new Uint8Array(32));
    const report = buildReport(sources, { ...reportOptions(o, locale), redactionKey });
    const prompt = buildPrompt(report, {
      redactionKey,
      scenario,
      locale,
      assistant,
      ...(o.context ? { context: o.context } : {}),
      ...(o.focus ? { focus: o.focus } : {}),
      redaction: reportOptions(o, locale).redaction!,
    });
    if (prompt.flagged)
      session.note(
        `Note: ${prompt.flagged} item(s) in the data look like instructions to an AI assistant; they are kept as data and flagged in the prompt.`,
      );
    return { text: prompt.text, analyses };
  }

  if (format === 'json' && command !== 'report')
    return {
      text: `${JSON.stringify(analyses.length === 1 ? analyses[0] : analyses, null, 2)}\n`,
      analyses,
    };
  if (format === 'text') {
    // The terminal view is local: addresses stay visible, secrets and tokens are still removed.
    const report = buildReport(sources, {
      ...reportOptions(o, locale),
      redaction: { ip: 'keep', email: 'keep' },
    });
    let text = renderText(
      report,
      analyses,
      session.style,
      session.io.stdout.isTTY ? Math.max(80, session.io.stdout.columns ?? 100) : 140,
    );
    if (command === 'crawlers') text += crawlerDetails(analyses, session);
    text += session.style.dim(
      'Local view: client addresses are shown. Use "supportkit report" for a redacted copy to share.\n',
    );
    return { text, analyses };
  }
  const report = buildReport(sources, reportOptions(o, locale));
  if (format === 'json') return { text: renderJson(report), analyses };
  if (format === 'markdown') return { text: renderMarkdown(report), analyses };
  if (format === 'html') return { text: renderHtml(report), analyses };
  const tableId =
    o.table ??
    (command === 'errors'
      ? 'error-groups'
      : command === 'crawlers'
        ? 'crawlers'
        : command === 'har'
          ? 'har-requests'
          : 'top-paths');
  const table = report.tables.find((t) => t.id === tableId);
  if (!table)
    throw new UsageError(
      `No table "${tableId}" in this report. Available: ${report.tables.map((t) => t.id).join(', ') || 'none'}.`,
    );
  return { text: renderCsv(table, { bom: Boolean(o.bom) }), analyses };
}

function crawlerDetails(analyses: Analysis[], session: Session): string {
  const s = session.style;
  const out: string[] = [];
  for (const a of analyses) {
    if (a.kind !== 'access') continue;
    const c = a.crawlers;
    out.push(s.bold('Crawler identity'));
    out.push(
      `  verified ${c.totals.verified} · outside published ranges ${c.totals.mismatch} · declared only ${c.totals.unverified} · other automated ${c.totals.unknownBot + c.totals.tool + c.totals.scanner + c.totals.monitoring}`,
    );
    out.push('');
    out.push(s.bold('robots.txt, sitemaps, feeds, llms.txt'));
    for (const [kind, stats] of Object.entries(c.special)) {
      if (!stats.count) continue;
      out.push(
        `  ${kind.padEnd(9)} ${String(stats.count).padStart(7)} requests (${stats.crawlerRequests} by crawlers)  statuses ${Object.entries(
          stats.statuses,
        )
          .map(([k, v]) => `${k}: ${v}`)
          .join(', ')}`,
      );
    }
    out.push('');
    for (const row of c.crawlers.slice(0, 8)) {
      if (!row.failedPaths.length) continue;
      out.push(`${s.bold(row.name)} — failed requests`);
      for (const p of row.failedPaths.slice(0, 5))
        out.push(
          `  ${printable(p.key)} ×${p.count} (${Object.entries(p.statuses)
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ')})`,
        );
    }
    if (c.unknownBots.length) {
      out.push('', s.bold('Other automated clients (declared, not in the registry)'));
      for (const b of c.unknownBots.slice(0, 10)) out.push(`  ${printable(b.key)} ×${b.count}`);
    }
    out.push(
      '',
      s.dim(
        'Crawler requests show access, not search rankings, AI mentions, recommendations or citations.',
      ),
      '',
    );
  }
  return out.join('\n');
}

const REMOVED_LINE = '[line removed: longer than the line-length limit]';

async function sanitizeCommand(session: Session, input: InputFile, out: Output): Promise<void> {
  const o = session.options;
  const redaction = reportOptions(o, session.locale).redaction!;
  const redactor = new Redactor(redaction);
  const done = () =>
    session.note(
      `Redacted: ${JSON.stringify(redactor.counts())}. Review the file before sharing; automated redaction cannot guarantee completeness.`,
    );
  if (session.isHar(input)) {
    const { readText } = await import('@nijefila/supportkit-core');
    const text = await readText(
      input.open(),
      byteSize(o['max-har-size'], 'max-har-size') ?? 400 * 1024 * 1024,
      session.io.signal ? { signal: session.io.signal } : {},
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new InputError(
        'invalid-har',
        `The file is not valid JSON: ${(error as Error).message}`,
      );
    }
    if (!(parsed as { log?: { entries?: unknown } } | null)?.log?.entries)
      throw new InputError(
        'invalid-har',
        'The file is JSON but not a HAR: it has no log.entries list.',
      );
    const sanitized = sanitizeHar(parsed, redactor, { keepBodies: Boolean(o['keep-bodies']) });
    await out.write(`${JSON.stringify(sanitized, null, 2)}\n`);
    done();
    return;
  }
  // Logs are rewritten line by line and written as they go, so memory does not grow with the
  // file. Only the CLF user field and W3C columns need the format, which the first lines decide.
  const reader = new LineReader(input.open(), {
    ...(session.io.signal ? { signal: session.io.signal } : {}),
    ...(limits(o) ? { limits: limits(o)! } : {}),
  });
  const sample: string[] = [];
  let pending: (string | null)[] | undefined = [];
  let redactOne: ((line: string) => string) | undefined;
  const choose = (): ((line: string) => string) => {
    if (sample.some((line) => /^#Fields:/i.test(line))) return w3cLineSanitizer(redactor);
    const userField = clfUserField(sample);
    return (line) => redactLine(line, redactor, userField);
  };
  const redact = (line: string | null) => (line === null ? REMOVED_LINE : redactOne!(line));
  const write = async (lines: string[]) => {
    if (lines.length) await out.write(`${lines.join('\n')}\n`);
  };
  for await (const batch of reader.batches()) {
    const ready: string[] = [];
    for (const line of batch.lines) {
      if (!pending) {
        ready.push(redact(line));
        continue;
      }
      pending.push(line);
      if (line !== null) sample.push(line);
      if (sample.length < 50) continue;
      redactOne = choose();
      ready.push(...pending.map(redact));
      pending = undefined;
    }
    await write(ready);
  }
  if (pending) {
    redactOne = choose();
    await write(pending.map(redact));
  }
  done();
}

function clfUserField(sample: string[]): RegExp | undefined {
  try {
    const id = detectFormat(sample, { kind: 'access' }).format.id;
    if (id === 'vhost-combined') return /^(\S+ \S+ \S+ )(?!-)(\S+)( \[)/;
    if (['combined', 'common', 'nginx-main'].includes(id)) return /^(\S+ \S+ )(?!-)(\S+)( \[)/;
  } catch {
    // Not an access log: generic text redaction only.
  }
  return undefined;
}

function redactLine(line: string, redactor: Redactor, userField: RegExp | undefined): string {
  let out = line;
  if (userField)
    out = out.replace(userField, (_, a: string, _user: string, b: string) => {
      redactor.note('user');
      return `${a}[user]${b}`;
    });
  return redactor.text(out);
}

async function verifyDnsCommand(session: Session, inputs: InputFile[]): Promise<string> {
  const o = session.options;
  const max = positiveInt(o['max-lookups'], 'max-lookups') ?? 50;
  if (!o.yes) {
    throw new UsageError(
      `verify-dns sends up to ${max} reverse and forward DNS queries for client addresses found in the log to your configured DNS resolver, which can see those addresses. Nothing else leaves this machine. Run again with --yes to proceed.`,
    );
  }
  const ranges = await loadRanges({
    ...(o.ranges ? { ranges: o.ranges } : {}),
    noRanges: Boolean(o['no-ranges']),
  });
  const classifier = new ClientClassifier(ranges.index ? { ranges: ranges.index } : {});
  const byKey = new Map<string, DnsCandidate & { count: number }>();
  for (const input of inputs) {
    const log = await openLog(input.open(), { ...session.baseOptions(input), kind: 'access' });
    if (log.kind !== 'access')
      throw new InputError('unsupported-format', 'verify-dns needs an access log.');
    for await (const batch of log.records()) {
      for (const record of batch) {
        const cls = classifier.classify(record.userAgent, record.client);
        if (cls.type !== 'crawler' || !record.client) continue;
        const def = CRAWLERS.find((c) => c.id === cls.crawlerId);
        const ip = parseIp(record.client);
        if (!def?.reverseDns?.length || !ip || isPrivateIp(ip)) continue;
        const key = `${def.id}|${record.client}`;
        const entry = byKey.get(key) ?? {
          crawlerId: def.id,
          crawlerName: def.name,
          ip: record.client,
          suffixes: def.reverseDns,
          count: 0,
        };
        entry.count++;
        if (byKey.size < 100_000 || byKey.has(key)) byKey.set(key, entry);
      }
    }
  }
  const candidates = [...byKey.values()].sort((a, b) => b.count - a.count).slice(0, max);
  session.note(`Checking ${candidates.length} address(es) with forward-confirmed reverse DNS…`);
  const results = await verifyByDns(candidates, {
    concurrency: 4,
    delayMs: 100,
    ...(session.io.signal ? { signal: session.io.signal } : {}),
  });
  if (o.format === 'json') return `${JSON.stringify(results, null, 2)}\n`;
  const table = {
    id: 'dns',
    title: 'Forward-confirmed reverse DNS',
    columns: [
      { key: 'crawler', label: 'Crawler', type: 'text' as const },
      { key: 'ip', label: 'Address', type: 'text' as const },
      { key: 'verdict', label: 'Result', type: 'text' as const },
      { key: 'host', label: 'Host name', type: 'text' as const },
    ],
    rows: results.map((r) => [r.crawlerName, r.ip, r.verdict, r.hostname ?? r.detail ?? '']),
  };
  return `${renderTable(table, session.locale, session.style).join('\n')}\n`;
}

async function rangesCommand(session: Session): Promise<string> {
  const o = session.options;
  if (o.update) {
    session.note(
      'Downloading the official crawler IP-range files from their operators. Only these public files are requested; no log data is sent.',
    );
    const result = await updateRanges((line) => session.note(line));
    if (result.failures.length) {
      session.note(`Not updated, some downloads failed:\n  ${result.failures.join('\n  ')}`);
      return '';
    }
    return `Saved ${result.datasets} datasets to ${result.path}\n`;
  }
  const loaded = await loadRanges({
    ...(o.ranges ? { ranges: o.ranges } : {}),
    noRanges: Boolean(o['no-ranges']),
  });
  if (!loaded.index) return 'Crawler verification is disabled (--no-ranges).\n';
  const datasets = loaded.index.datasets();
  if (o.format === 'json')
    return `${JSON.stringify({ origin: loaded.origin, createdAt: loaded.createdAt, datasets }, null, 2)}\n`;
  const lines = [
    `Source: ${loaded.origin}${loaded.path ? ` (${loaded.path})` : ''}, created ${loaded.createdAt ?? 'unknown'}`,
    '',
  ];
  for (const d of datasets)
    lines.push(
      `${d.id.padEnd(40)} ${String(d.prefixCount).padStart(5)}  ${d.sourceTimestamp ?? ''}  ${d.url}`,
    );
  return `${lines.join('\n')}\n`;
}

function formatsCommand(): string {
  const lines = [
    'Access logs',
    ...ACCESS_FORMATS.map((f) => `  ${f.id.padEnd(16)} ${f.label}`),
    '  json            JSON lines (Caddy, Traefik, Elastic Common Schema, pino-http, nginx escape=json)',
    '  w3c             W3C extended log with a #Fields line (IIS, Amazon CloudFront)',
    '  (custom)        any Apache LogFormat or nginx log_format via --log-pattern',
    '',
    'Error and application logs',
    ...EVENT_FORMATS.map((f) => `  ${f.id.padEnd(16)} ${f.label}`),
    '  json-events     JSON lines (pino, bunyan, ECS, journald export, Monolog JSON)',
    '',
    'Network',
    '  har             HTTP Archive 1.2 (Chrome, Firefox, Safari, Edge)',
    '',
    'Compression: gzip (including concatenated members). zip, bzip2, xz and zstd are recognised and refused.',
  ];
  return `${lines.join('\n')}\n`;
}

function failOn(analyses: Analysis[], threshold: string | undefined): boolean {
  const level = oneOf(threshold, ['critical', 'warning'] as const, 'fail-on');
  if (!level) return false;
  return analyses.some((a) =>
    a.findings.some(
      (f) => f.severity === 'critical' || (level === 'warning' && f.severity === 'warning'),
    ),
  );
}

export async function main(argv: string[], io: Io): Promise<number> {
  let parsed;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.stderr.write(`supportkit: ${(error as Error).message}\n`);
    return EXIT.usage;
  }
  const { command, files, options } = parsed;
  if (options.version) {
    io.stdout.write(`${VERSION}\n`);
    return EXIT.ok;
  }
  if (options.help || !command) {
    io.stdout.write(HELP);
    return command || options.help ? EXIT.ok : EXIT.usage;
  }
  const session = new Session(io, options);
  try {
    if (command === 'formats') {
      io.stdout.write(formatsCommand());
      return EXIT.ok;
    }
    if (command === 'ranges') {
      io.stdout.write(await rangesCommand(session));
      return EXIT.ok;
    }
    const inputs = resolveInputs(files, io.stdin);
    if (command === 'sanitize') {
      if (inputs.length !== 1) throw new UsageError('sanitize takes exactly one input file.');
      if (!options.output && io.stdout.isTTY)
        throw new UsageError(
          'sanitize writes a full copy of the input; give --output <file> (or redirect standard output).',
        );
      const out = await openOutput(options.output, inputs, Boolean(options.force), io.stdout);
      try {
        await sanitizeCommand(session, inputs[0]!, out);
        await out.finish();
      } catch (error) {
        await out.abort();
        throw error;
      }
      return EXIT.ok;
    }
    if (command === 'verify-dns') {
      io.stdout.write(await verifyDnsCommand(session, inputs));
      return EXIT.ok;
    }
    if (!['report', 'prompt'].includes(command) && inputs.length > 1) {
      throw new UsageError(`${command} takes one input file; use "report" to combine several.`);
    }
    const { text, analyses } = await analysisCommand(session, command, inputs);
    await writeOutput(text, options.output, inputs, Boolean(options.force), io.stdout);
    return failOn(analyses, options['fail-on']) ? EXIT.failOn : EXIT.ok;
  } catch (error) {
    if (isAbortError(error)) {
      io.stderr.write('\nsupportkit: interrupted\n');
      return EXIT.interrupted;
    }
    if (error instanceof UsageError) {
      io.stderr.write(`supportkit: ${error.message}\n`);
      return EXIT.usage;
    }
    if (error instanceof InputError) {
      io.stderr.write(`supportkit: ${error.message}\n`);
      return EXIT.input;
    }
    if (error instanceof LimitExceededError) {
      io.stderr.write(
        `supportkit: ${error.message} (limit: ${error.limit}; see --help for the options that raise it)\n`,
      );
      return EXIT.limit;
    }
    if (error instanceof RangeError) {
      io.stderr.write(`supportkit: ${error.message}\n`);
      return EXIT.usage;
    }
    io.stderr.write(`supportkit: unexpected error: ${(error as Error).stack ?? String(error)}\n`);
    return EXIT.error;
  }
}

function isEntryPoint(): boolean {
  try {
    return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  // A closed pipe (supportkit … | head) is a normal way to stop reading output.
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') process.exit(EXIT.ok);
  });
  main(process.argv.slice(2), {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    env: process.env,
    signal: controller.signal,
  }).then((code) => {
    process.exitCode = code;
  });
}
