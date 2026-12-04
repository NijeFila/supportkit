import { ClientClassifier, type Classification } from '../crawlers/classify.js';
import type { RangeIndex } from '../crawlers/ranges.js';
import { InputError } from '../errors.js';
import { sortFindings, type Finding } from '../findings.js';
import type { ByteSource } from '../io/source.js';
import { resolveLimits } from '../limits.js';
import { openLog, type AccessInput, type Coverage, type OpenLogOptions } from '../pipeline.js';
import { AccessAggregator, type AccessSummary } from './aggregate.js';
import { compareWindows, type TimeWindow, type WindowComparison } from './compare.js';
import { CrawlerAggregator, type CrawlerSummary } from './crawler-stats.js';
import { compileAccessFilter, hasClassificationFilter, type AccessFilter } from './filter.js';
import { accessFindings } from './findings.js';
import { normalizeTarget, pathOf, specialFile, type NormalizeOptions } from './normalize.js';

export interface AccessAnalysisOptions extends Omit<OpenLogOptions, 'kind'> {
  filter?: AccessFilter;
  /** Up to two windows analysed side by side in the same pass, e.g. before and after a deploy. */
  windows?: TimeWindow[];
  /** Offline crawler verification data, e.g. `bundledRanges()` from the crawler-ranges entry. */
  ranges?: RangeIndex;
  normalize?: NormalizeOptions;
  /** Rows kept per ranked table in the result. */
  top?: number;
}

export interface AccessAnalysis {
  kind: 'access';
  coverage: Coverage;
  filter?: AccessFilter;
  /** Records excluded by the filter. */
  filteredOut: number;
  /** First and last timestamp among analysed records. */
  timeRange?: { start: number; end: number };
  summary: AccessSummary;
  windows?: { window: TimeWindow; summary: AccessSummary }[];
  comparison?: WindowComparison;
  crawlers: CrawlerSummary;
  findings: Finding[];
}

function matchesClassification(filter: AccessFilter, cls: Classification): boolean {
  if (filter.clientType?.length && !filter.clientType.includes(cls.type)) return false;
  if (filter.crawler?.length && !(cls.type === 'crawler' && filter.crawler.includes(cls.crawlerId)))
    return false;
  if (
    filter.identity?.length &&
    !(cls.type === 'crawler' && filter.identity.includes(cls.identity))
  )
    return false;
  return true;
}

/**
 * Streams an access log once and returns request statistics, crawler statistics, optional window
 * comparison and rule-based findings. Memory use is bounded by `limits`, not by the file size.
 */
export async function analyzeAccessLog(
  source: ByteSource,
  options: AccessAnalysisOptions = {},
): Promise<AccessAnalysis> {
  const input = await openLog(source, options);
  if (input.kind !== 'access') {
    throw new InputError(
      'unsupported-format',
      `This looks like an ${input.format.label}, not an access log. Analyse it as an error log instead.`,
      input.format.id,
    );
  }
  return analyzeAccessInput(input, options);
}

/** Analyses an access log that `openLog` already opened (used when the kind is detected first). */
export async function analyzeAccessInput(
  input: AccessInput,
  options: AccessAnalysisOptions = {},
): Promise<AccessAnalysis> {
  const limits = resolveLimits(options.limits);
  const top = options.top ?? 100;
  const aggregatorOptions = {
    topEntries: limits.topEntries,
    maxTimeBuckets: limits.maxTimeBuckets,
    top,
  };
  const overall = new AccessAggregator(aggregatorOptions);
  const windows = (options.windows ?? []).slice(0, 2);
  const windowAggs = windows.map(() => new AccessAggregator(aggregatorOptions));
  const classifier = new ClientClassifier(options.ranges ? { ranges: options.ranges } : {});
  const crawlerAgg = new CrawlerAggregator(
    classifier.crawlers,
    options.ranges?.datasets() ?? [],
    limits.maxTimeBuckets,
  );
  const filter = options.filter ?? {};
  const recordTest = compileAccessFilter(filter);
  const classFilter = hasClassificationFilter(filter);
  const normalizeOptions = options.normalize ?? {};
  // Targets repeat heavily; caching normalization saves most of its cost on real logs.
  const normalized = new Map<string, string>();
  let filteredOut = 0;
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;

  for await (const batch of input.records()) {
    for (const record of batch) {
      if (!recordTest(record)) {
        filteredOut++;
        continue;
      }
      const cls = classifier.classify(record.userAgent, record.client);
      if (classFilter && !matchesClassification(filter, cls)) {
        filteredOut++;
        continue;
      }
      const target = record.target ?? '';
      let path = normalized.get(target);
      if (path === undefined) {
        path = target ? normalizeTarget(target, normalizeOptions) : '(no request line)';
        if (normalized.size >= 50_000) normalized.clear();
        normalized.set(target, path);
      }
      const rawPath = pathOf(target);
      overall.add(record, cls, path, rawPath);
      crawlerAgg.add(record, cls, path, specialFile(rawPath));
      const ms = record.time?.ms;
      if (ms !== undefined) {
        if (ms < start) start = ms;
        if (ms > end) end = ms;
        for (let i = 0; i < windows.length; i++) {
          const w = windows[i]!;
          if ((w.from === undefined || ms >= w.from) && (w.to === undefined || ms < w.to))
            windowAggs[i]!.add(record, cls, path, rawPath);
        }
      }
    }
  }

  const coverage = input.coverage();
  const summary = overall.summary();
  const crawlers = crawlerAgg.summary(Math.min(top, 50));
  const windowResults = windows.map((window, i) => ({ window, summary: windowAggs[i]!.summary() }));
  const comparison =
    windowResults.length === 2
      ? compareWindows(
          [windows[0]!, windows[1]!],
          [windowResults[0]!.summary, windowResults[1]!.summary],
        )
      : undefined;
  return {
    kind: 'access',
    coverage,
    ...(options.filter ? { filter: options.filter } : {}),
    filteredOut,
    ...(start <= end ? { timeRange: { start, end } } : {}),
    summary,
    ...(windowResults.length ? { windows: windowResults } : {}),
    ...(comparison ? { comparison } : {}),
    crawlers,
    findings: sortFindings(accessFindings(summary, crawlers, coverage, comparison)),
  };
}
