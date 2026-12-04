import { formatter, type AccessAnalysis, type CrawlerRow } from '@nijefila/supportkit-core';
import { useMemo } from 'preact/hooks';
import { localReport } from '../app';
import { SegmentedBar } from '../components/charts';
import { Findings } from '../components/findings';
import { DataTable } from '../components/table';
import { timeFormatter } from '../format';
import { Empty, Section, ViewHeader, type PickerProps, type ViewProps } from './common';

const CRAWLER_FINDINGS = new Set([
  'access.crawler-mismatch',
  'access.crawler-errors',
  'access.robots-server-error',
  'access.sitemap-errors',
]);

export function CrawlersView(props: ViewProps & PickerProps) {
  const { t, current } = props;
  if (!current?.analysis || current.analysis.kind !== 'access')
    return <Empty t={t} what={t.nav.crawlers} />;
  return <CrawlerResult key={current.id} {...props} analysis={current.analysis} />;
}

function CrawlerResult({
  t,
  locale,
  severity,
  analysis,
  ...picker
}: ViewProps & PickerProps & { analysis: AccessAnalysis }) {
  const f = formatter(locale);
  const c = analysis.crawlers;
  const time = timeFormatter(locale, analysis.coverage.timeBasis);
  const report = useMemo(() => localReport(analysis, locale), [analysis, locale]);
  const findings = report.findings.filter((x) => CRAWLER_FINDINGS.has(x.id));
  const dataset = c.datasets.map((d) => d.fetchedAt).sort()[0];
  const col = t.cols;

  return (
    <div class="view">
      <ViewHeader title={t.nav.crawlers} t={t} picker={picker} />
      <p class="note">{t.crawlers.disclaimer}</p>

      <Section title={t.crawlers.identity} id="identity-h">
        <SegmentedBar
          label={t.crawlers.identity}
          locale={locale}
          parts={[
            {
              key: 'verified',
              label: t.crawlers.verified,
              help: t.crawlers.verifiedHelp,
              value: c.totals.verified,
              color: '--status-good',
            },
            {
              key: 'mismatch',
              label: t.crawlers.mismatch,
              help: t.crawlers.mismatchHelp,
              value: c.totals.mismatch,
              color: '--status-serious',
            },
            {
              key: 'unverified',
              label: t.crawlers.unverified,
              help: t.crawlers.unverifiedHelp,
              value: c.totals.unverified,
              color: '--neutral-mark',
            },
          ]}
        />
        {dataset && (
          <p class="muted small">{t.crawlers.datasets(dataset.slice(0, 10), c.datasets.length)}</p>
        )}
        <p class="muted small">{t.crawlers.dnsNote}</p>
      </Section>

      {findings.length > 0 && (
        <Section title={t.view.findings} id="findings-h">
          <Findings findings={findings} locale={locale} severityLabels={severity} />
        </Section>
      )}

      <Section title={t.nav.crawlers} id="crawlers-h">
        <DataTable
          caption={t.nav.crawlers}
          initialSort="requests"
          columns={[
            {
              key: 'name',
              label: col.crawler,
              value: (r: CrawlerRow) => r.name,
              render: (r) =>
                r.docs ? (
                  <a href={r.docs} target="_blank" rel="noopener noreferrer">
                    {r.name}
                  </a>
                ) : (
                  r.name
                ),
            },
            { key: 'operator', label: col.operator, value: (r) => r.operator },
            {
              key: 'requests',
              label: col.requests,
              numeric: true,
              value: (r) => r.requests,
              render: (r) => f.n(r.requests),
            },
            {
              key: 'verified',
              label: t.crawlers.verified,
              numeric: true,
              value: (r) => r.verified,
              render: (r) => f.n(r.verified),
            },
            {
              key: 'mismatch',
              label: t.crawlers.mismatch,
              numeric: true,
              value: (r) => r.mismatch,
              render: (r) => f.n(r.mismatch),
            },
            {
              key: 'unverified',
              label: t.crawlers.unverified,
              numeric: true,
              value: (r) => r.unverified,
              render: (r) => f.n(r.unverified),
            },
            {
              key: 'e4',
              label: '4xx',
              numeric: true,
              value: (r) => r.statusClasses['4xx'],
              render: (r) => f.n(r.statusClasses['4xx']),
            },
            {
              key: 'e5',
              label: '5xx',
              numeric: true,
              value: (r) => r.statusClasses['5xx'],
              render: (r) => f.n(r.statusClasses['5xx']),
            },
            {
              key: 'last',
              label: col.lastSeen,
              value: (r) => r.lastSeen,
              render: (r) => (r.lastSeen === undefined ? '—' : time.full(r.lastSeen)),
            },
          ]}
          rows={c.crawlers}
        />
      </Section>

      <Section title={t.crawlers.special} id="special-h">
        <DataTable
          caption={t.crawlers.special}
          columns={[
            {
              key: 'file',
              label: t.crawlers.file,
              code: true,
              value: (r: [string, (typeof c.special)[keyof typeof c.special]]) => r[0],
            },
            {
              key: 'count',
              label: col.requests,
              numeric: true,
              value: (r) => r[1].count,
              render: (r) => f.n(r[1].count),
            },
            {
              key: 'crawlers',
              label: t.crawlers.byCrawlers,
              numeric: true,
              value: (r) => r[1].crawlerRequests,
              render: (r) => f.n(r[1].crawlerRequests),
            },
            {
              key: 'statuses',
              label: t.crawlers.statuses,
              value: (r) =>
                Object.entries(r[1].statuses)
                  .map(([k, v]) => `${k}: ${f.n(v)}`)
                  .join(', '),
            },
          ]}
          rows={Object.entries(c.special).filter(([, v]) => v.count > 0)}
        />
      </Section>

      {c.crawlers.some((r) => r.failedPaths.length) && (
        <Section title={col.failed} id="failed-h">
          <DataTable
            caption={col.failed}
            columns={[
              {
                key: 'crawler',
                label: col.crawler,
                value: (r: {
                  crawler: string;
                  key: string;
                  count: number;
                  statuses: Record<string, number>;
                }) => r.crawler,
              },
              { key: 'path', label: col.path, code: true, value: (r) => r.key },
              {
                key: 'count',
                label: col.count,
                numeric: true,
                value: (r) => r.count,
                render: (r) => f.n(r.count),
              },
              {
                key: 'statuses',
                label: t.crawlers.statuses,
                value: (r) =>
                  Object.entries(r.statuses)
                    .map(([k, v]) => `${k}: ${f.n(v)}`)
                    .join(', '),
              },
            ]}
            rows={c.crawlers.flatMap((r) => r.failedPaths.map((p) => ({ crawler: r.name, ...p })))}
            limit={20}
          />
        </Section>
      )}

      {c.unknownBots.length > 0 && (
        <Section title={t.crawlers.otherBots} id="bots-h">
          <DataTable
            caption={t.crawlers.otherBots}
            columns={[
              {
                key: 'ua',
                label: 'User-Agent',
                code: true,
                value: (r: { key: string; count: number }) => r.key,
              },
              {
                key: 'count',
                label: col.count,
                numeric: true,
                value: (r) => r.count,
                render: (r) => f.n(r.count),
              },
            ]}
            rows={c.unknownBots}
            limit={15}
          />
        </Section>
      )}
    </div>
  );
}
