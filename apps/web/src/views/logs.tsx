import {
  compileAccessFilter,
  densify,
  findSpikes,
  formatter,
  type AccessAnalysis,
  type AccessFilter,
  type ClientType,
  type PathRow,
  type StatusPathRow,
} from '@nijefila/supportkit-core';
import { useMemo, useState } from 'preact/hooks';
import { localReport } from '../app';
import { TimeColumns, useFrameState } from '../components/charts';
import { Findings } from '../components/findings';
import { DataTable } from '../components/table';
import { durationLabel, fromInputValue, timeFormatter, toInputValue } from '../format';
import type { Item } from '../state';
import {
  CoverageLine,
  Empty,
  Limitations,
  Metrics,
  Section,
  ViewHeader,
  type PickerProps,
  type ViewProps,
} from './common';

const CLIENT_TYPES: ClientType[] = [
  'browser',
  'crawler',
  'tool',
  'scanner',
  'monitoring',
  'unknown-bot',
  'empty',
  'other',
];

interface Props extends ViewProps, PickerProps {
  onReanalyze: (id: string, patch: Partial<Item>) => void;
}

export function LogsView(props: Props) {
  const { t, current } = props;
  if (!current?.analysis || current.analysis.kind !== 'access')
    return <Empty t={t} what={t.nav.logs} />;
  return <AccessResult key={current.id} {...props} item={current} analysis={current.analysis} />;
}

function AccessResult({
  t,
  locale,
  severity,
  item,
  analysis,
  onReanalyze,
  ...picker
}: Props & { item: Item; analysis: AccessAnalysis }) {
  const f = formatter(locale);
  const report = useMemo(() => localReport(analysis, locale), [analysis, locale]);
  const time = timeFormatter(locale, analysis.coverage.timeBasis);
  const [hover, setHover] = useFrameState<number | undefined>(undefined);
  const s = analysis.summary;

  const timeline = useMemo(() => {
    const dense = densify(s.timeline);
    const starts = dense.map((b) => b.start);
    const spikes = findSpikes(
      dense.map((b) => b.values.s5xx),
      { minCount: 5 },
    );
    return {
      starts,
      requests: dense.map((b) => b.values.requests),
      errors: dense.map((b) => b.values.s5xx),
      bands: spikes.map((sp) => ({
        from: dense[sp.from]!.start,
        to: dense[sp.to]!.start + s.timeline.bucketMs,
        label: t.logs.burst,
      })),
    };
  }, [s.timeline, t]);
  const per = (ms: number) => t.logs.perBucket(durationLabel(ms, locale));

  const pathColumns = (withDuration: boolean) => [
    { key: 'path', label: t.cols.path, code: true, value: (r: PathRow) => r.key },
    {
      key: 'count',
      label: t.cols.requests,
      numeric: true,
      value: (r: PathRow) => r.count,
      render: (r: PathRow) => f.n(r.count),
    },
    {
      key: 's4xx',
      label: '4xx',
      numeric: true,
      value: (r: PathRow) => r.s4xx,
      render: (r: PathRow) => f.n(r.s4xx),
    },
    {
      key: 's5xx',
      label: '5xx',
      numeric: true,
      value: (r: PathRow) => r.s5xx,
      render: (r: PathRow) => f.n(r.s5xx),
    },
    ...(withDuration
      ? [
          {
            key: 'p95',
            label: 'p95',
            numeric: true,
            value: (r: PathRow) => r.durationP95,
            render: (r: PathRow) => (r.durationP95 === undefined ? '—' : f.ms(r.durationP95)),
          },
        ]
      : []),
    // IIS logs no sizes by default; a column of zeros would read as empty responses.
    ...(s.bytes.responses > 0
      ? [
          {
            key: 'bytes',
            label: t.cols.bytes,
            numeric: true,
            value: (r: PathRow) => r.bytes,
            render: (r: PathRow) => f.bytes(r.bytes),
          },
        ]
      : []),
  ];
  const labels = t.cols;

  return (
    <div class="view">
      <ViewHeader title={t.nav.logs} t={t} picker={picker} />
      <CoverageLine coverage={analysis.coverage} locale={locale} />
      <Filters
        t={t}
        item={item}
        analysis={analysis}
        onApply={(patch) => onReanalyze(item.id, patch)}
      />
      <Metrics report={report} />

      {timeline.starts.length > 1 && (
        <div class="multiples">
          <TimeColumns
            title={t.logs.requestsChart}
            per={per}
            starts={timeline.starts}
            bucketMs={s.timeline.bucketMs}
            series={[
              {
                key: 'requests',
                label: t.logs.requestsChart,
                color: '--series-1',
                values: timeline.requests,
              },
            ]}
            locale={locale}
            time={time}
            hover={hover}
            onHover={setHover}
            tableLabel={t.view.showTable}
            peakLabel={t.view.peak}
          />
          <TimeColumns
            title={t.logs.errorsChart}
            per={per}
            starts={timeline.starts}
            bucketMs={s.timeline.bucketMs}
            series={[
              {
                key: 's5xx',
                label: t.logs.errorsChart,
                color: '--series-2',
                values: timeline.errors,
              },
            ]}
            bands={timeline.bands}
            locale={locale}
            time={time}
            hover={hover}
            onHover={setHover}
            height={120}
            tableLabel={t.view.showTable}
            peakLabel={t.view.peak}
          />
        </div>
      )}

      <Section title={t.view.findings} id="findings-h">
        <Findings
          findings={[...report.findings, ...report.hypotheses]}
          locale={locale}
          severityLabels={severity}
        />
      </Section>

      {analysis.comparison && (
        <Section title={t.logs.split} id="compare-h">
          <DataTable
            sortable={false}
            caption={`${analysis.comparison.labels[0]} / ${analysis.comparison.labels[1]}`}
            columns={[
              { key: 'm', label: '', value: (r: { m: string; a: string; b: string }) => r.m },
              { key: 'a', label: analysis.comparison.labels[0], numeric: true, value: (r) => r.a },
              { key: 'b', label: analysis.comparison.labels[1], numeric: true, value: (r) => r.b },
            ]}
            rows={[
              {
                m: t.logs.requestsChart,
                a: f.n(analysis.comparison.requests.a),
                b: f.n(analysis.comparison.requests.b),
              },
              ...(['4xx', '5xx'] as const).map((k) => ({
                m: k,
                a: f.pct(analysis.comparison!.statusShare[k].a),
                b: f.pct(analysis.comparison!.statusShare[k].b),
              })),
              ...(analysis.comparison.p95
                ? [
                    {
                      m: 'p95',
                      a:
                        analysis.comparison.p95.a === undefined
                          ? '—'
                          : f.ms(analysis.comparison.p95.a),
                      b:
                        analysis.comparison.p95.b === undefined
                          ? '—'
                          : f.ms(analysis.comparison.p95.b),
                    },
                  ]
                : []),
            ]}
          />
        </Section>
      )}

      <Section
        title={report.tables.find((x) => x.id === 'status-codes')?.title ?? 'Status'}
        id="status-h"
      >
        <DataTable
          caption={t.nav.logs}
          initialSort="count"
          columns={[
            {
              key: 'status',
              label: labels.status,
              code: true,
              value: (r: [string, number]) => r[0],
            },
            {
              key: 'count',
              label: labels.count,
              numeric: true,
              value: (r) => r[1],
              render: (r) => f.n(r[1]),
            },
            {
              key: 'share',
              label: labels.share,
              numeric: true,
              value: (r) => r[1],
              render: (r) => f.pct(r[1] / Math.max(1, s.requests)),
            },
          ]}
          rows={Object.entries(s.status)}
        />
      </Section>

      {s.failingPaths.length > 0 && (
        <Section
          title={report.tables.find((x) => x.id === 'error-paths')?.title ?? '5xx'}
          id="failing-h"
        >
          <DataTable
            caption={t.nav.logs}
            initialSort="s5xx"
            columns={pathColumns(Boolean(s.durations))}
            rows={s.failingPaths}
          />
        </Section>
      )}

      <Section
        title={report.tables.find((x) => x.id === 'top-paths')?.title ?? 'Paths'}
        id="paths-h"
      >
        <DataTable
          caption={t.nav.logs}
          columns={pathColumns(Boolean(s.durations))}
          rows={s.paths}
          limit={25}
          moreLabel={(n) => `+${f.n(n)}`}
        />
      </Section>

      {s.durations && (
        <Section title={t.logs.slowPaths} id="slow-h">
          <DataTable
            caption={t.logs.slowPaths}
            initialSort="p95"
            columns={pathColumns(true)}
            rows={s.slowPaths}
            limit={15}
          />
          <p class="muted small">
            p50 {f.ms(s.durations.p50)} · p90 {f.ms(s.durations.p90)} · p95 {f.ms(s.durations.p95)}{' '}
            · p99 {f.ms(s.durations.p99)} · max {f.ms(s.durations.max)}
          </p>
        </Section>
      )}

      {s.errorPaths4xx.length > 0 && (
        <Section title="4xx" id="e4-h">
          <StatusPaths
            rows={s.errorPaths4xx}
            f={f}
            labels={labels}
            automatedLabel={t.cols.automated}
          />
        </Section>
      )}

      <div class="two-col">
        <Section title={t.logs.client} id="types-h">
          <DataTable
            caption={t.logs.client}
            initialSort="count"
            columns={[
              {
                key: 'type',
                label: t.logs.client,
                value: (r: [string, number]) => t.logs.clientTypes[r[0]] ?? r[0],
              },
              {
                key: 'count',
                label: labels.count,
                numeric: true,
                value: (r) => r[1],
                render: (r) => f.n(r[1]),
              },
            ]}
            rows={Object.entries(s.clientTypes).filter(([, n]) => n > 0)}
          />
        </Section>
        <Section title={t.logs.clients} id="clients-h">
          <DataTable
            caption={t.logs.clients}
            columns={[
              {
                key: 'ip',
                label: 'IP',
                code: true,
                value: (r: { key: string; count: number }) => r.key,
              },
              {
                key: 'count',
                label: labels.count,
                numeric: true,
                value: (r) => r.count,
                render: (r) => f.n(r.count),
              },
            ]}
            rows={s.clients}
            limit={10}
          />
        </Section>
      </div>
      <div class="two-col">
        <Section title={t.logs.userAgents} id="ua-h">
          <DataTable
            caption={t.logs.userAgents}
            columns={[
              {
                key: 'ua',
                label: 'User-Agent',
                code: true,
                value: (r: { key: string; count: number }) => r.key,
              },
              {
                key: 'count',
                label: labels.count,
                numeric: true,
                value: (r) => r.count,
                render: (r) => f.n(r.count),
              },
            ]}
            rows={s.userAgents}
            limit={10}
          />
        </Section>
        <Section title={t.logs.referrers} id="ref-h">
          <DataTable
            caption={t.logs.referrers}
            columns={[
              {
                key: 'ref',
                label: 'Referer',
                code: true,
                value: (r: { key: string; count: number }) => r.key,
              },
              {
                key: 'count',
                label: labels.count,
                numeric: true,
                value: (r) => r.count,
                render: (r) => f.n(r.count),
              },
            ]}
            rows={s.referrers}
            limit={10}
          />
        </Section>
      </div>

      <p class="muted small">{t.view.localView}</p>
      <Limitations report={report} t={t} />
    </div>
  );
}

function StatusPaths({
  rows,
  f,
  labels,
  automatedLabel,
}: {
  rows: StatusPathRow[];
  f: ReturnType<typeof formatter>;
  labels: ViewProps['t']['cols'];
  automatedLabel: string;
}) {
  return (
    <DataTable
      caption="4xx"
      columns={[
        { key: 'path', label: labels.path, code: true, value: (r: StatusPathRow) => r.key },
        {
          key: 'count',
          label: labels.count,
          numeric: true,
          value: (r) => r.count,
          render: (r) => f.n(r.count),
        },
        {
          key: 'statuses',
          label: labels.status,
          value: (r) =>
            Object.entries(r.statuses)
              .map(([k, v]) => `${k}: ${f.n(v)}`)
              .join(', '),
        },
        {
          key: 'automated',
          label: automatedLabel,
          numeric: true,
          value: (r) => r.automated,
          render: (r) => f.n(r.automated),
        },
      ]}
      rows={rows}
      limit={15}
    />
  );
}

function Filters({
  t,
  item,
  analysis,
  onApply,
}: {
  t: ViewProps['t'];
  item: Item;
  analysis: AccessAnalysis;
  onApply: (patch: Partial<Item>) => void;
}) {
  const current = item.accessFilter ?? {};
  const [status, setStatus] = useState((current.status ?? []).join(', '));
  const [path, setPath] = useState(current.path ?? '');
  const [client, setClient] = useState<string>(current.clientType?.[0] ?? '');
  const [since, setSince] = useState(toInputValue(current.from));
  const [until, setUntil] = useState(toInputValue(current.to));
  const splitAt = item.windows?.[1]?.from;
  const [split, setSplit] = useState(toInputValue(splitAt));
  const [statusError, setStatusError] = useState(false);
  const floating = analysis.coverage.timeBasis.kind === 'floating';
  const active = Boolean(item.accessFilter || item.windows);

  const apply = (event: Event) => {
    event.preventDefault();
    const filter: AccessFilter = {};
    const statuses = status.split(/[\s,]+/).filter(Boolean);
    if (statuses.length) filter.status = statuses;
    // An unreadable status would fail the whole analysis and hide the file; say so here instead.
    try {
      compileAccessFilter(filter);
    } catch {
      setStatusError(true);
      return;
    }
    setStatusError(false);
    if (path.trim()) filter.path = path.trim();
    if (client) filter.clientType = [client as ClientType];
    const from = fromInputValue(since);
    const to = fromInputValue(until);
    if (from !== undefined) filter.from = from;
    if (to !== undefined) filter.to = to;
    const at = fromInputValue(split);
    onApply({
      accessFilter: Object.keys(filter).length ? filter : undefined,
      windows:
        at === undefined
          ? undefined
          : [
              { label: t.logs.before, to: at },
              { label: t.logs.after, from: at },
            ],
    });
  };

  return (
    <details class="filters" open={active}>
      <summary>{t.logs.filters}</summary>
      <form onSubmit={apply} class="filter-grid">
        {/* The message stays outside the label, so it describes the field rather than renaming it. */}
        <div class="field">
          <label>
            <span>{t.logs.status}</span>
            <input
              name="logs-1"
              value={status}
              placeholder={t.logs.statusHint}
              aria-invalid={statusError}
              aria-describedby={statusError ? `status-error-${item.id}` : undefined}
              onInput={(e) => setStatus((e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          {statusError && (
            <small id={`status-error-${item.id}`} class="error-text" role="alert">
              {t.logs.statusInvalid}
            </small>
          )}
        </div>
        <label>
          <span>{t.logs.path}</span>
          <input
            name="logs-2"
            value={path}
            placeholder={t.logs.pathHint}
            onInput={(e) => setPath((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <label>
          <span>{t.logs.client}</span>
          <select
            name="logs-3"
            value={client}
            onChange={(e) => setClient((e.currentTarget as HTMLSelectElement).value)}
          >
            <option value="">{t.logs.anyClient}</option>
            {CLIENT_TYPES.map((c) => (
              <option key={c} value={c}>
                {t.logs.clientTypes[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t.logs.since}</span>
          <input
            name="logs-4"
            type="datetime-local"
            value={since}
            onInput={(e) => setSince((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <label>
          <span>{t.logs.until}</span>
          <input
            name="logs-5"
            type="datetime-local"
            value={until}
            onInput={(e) => setUntil((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <label>
          <span>{t.logs.split}</span>
          <input
            name="logs-6"
            type="datetime-local"
            value={split}
            title={t.logs.splitHint}
            onInput={(e) => setSplit((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <p class="muted small filter-note">{floating ? t.logs.timeLocal : t.logs.timeUtc}</p>
        <div class="filter-actions">
          <button type="submit" class="button primary">
            {t.logs.applyFilters}
          </button>
          {active && (
            <button
              type="button"
              class="button"
              onClick={() => onApply({ accessFilter: undefined, windows: undefined })}
            >
              {t.logs.clearFilters}
            </button>
          )}
        </div>
      </form>
    </details>
  );
}
