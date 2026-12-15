import {
  densify,
  formatter,
  ruleText,
  type ErrorAnalysis,
  type ErrorGroup,
} from '@nijefila/supportkit-core';
import { useMemo } from 'preact/hooks';
import { localReport } from '../app';
import { TimeColumns, useFrameState } from '../components/charts';
import { Findings } from '../components/findings';
import { durationLabel, timeFormatter } from '../format';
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

export function ErrorsView(props: ViewProps & PickerProps) {
  const { t, current } = props;
  if (!current?.analysis || current.analysis.kind !== 'events')
    return <Empty t={t} what={t.nav.errors} />;
  return <ErrorResult key={current.id} {...props} analysis={current.analysis} />;
}

function ErrorResult({
  t,
  locale,
  severity,
  analysis,
  ...picker
}: ViewProps & PickerProps & { analysis: ErrorAnalysis }) {
  const report = useMemo(() => localReport(analysis, locale), [analysis, locale]);
  const time = timeFormatter(locale, analysis.coverage.timeBasis);
  const [hover, setHover] = useFrameState<number | undefined>(undefined);
  const series = analysis.summary.timeline;
  const dense = useMemo(() => densify(series), [series]);
  const bands = analysis.incidents.map((i) => ({ from: i.from, to: i.to, label: t.errors.burst }));

  return (
    <div class="view">
      <ViewHeader title={t.nav.errors} t={t} picker={picker} />
      <CoverageLine coverage={analysis.coverage} locale={locale} />
      <Metrics report={report} />
      {dense.length > 1 && (
        <TimeColumns
          title={t.errors.chart}
          per={(ms) => t.logs.perBucket(durationLabel(ms, locale))}
          starts={dense.map((b) => b.start)}
          bucketMs={series.bucketMs}
          series={[
            {
              key: 'errors',
              label: t.errors.errors,
              color: '--series-1',
              values: dense.map((b) => b.values.errors),
            },
            {
              key: 'warnings',
              label: t.errors.warnings,
              color: '--series-2',
              values: dense.map((b) => b.values.warnings),
            },
          ]}
          bands={bands}
          locale={locale}
          time={time}
          hover={hover}
          onHover={setHover}
          tableLabel={t.view.showTable}
          peakLabel={t.view.peak}
        />
      )}
      <Section title={t.view.findings} id="findings-h">
        <Findings findings={report.findings} locale={locale} severityLabels={severity} />
      </Section>
      <Section title={t.errors.groups} id="groups-h">
        <ul class="groups">
          {analysis.groups.map((g) => (
            <Group key={g.id} group={g} t={t} locale={locale} time={time} />
          ))}
        </ul>
      </Section>
      <p class="muted small">{t.view.localView}</p>
      <Limitations report={report} t={t} />
    </div>
  );
}

function Group({
  group,
  t,
  locale,
  time,
}: {
  group: ErrorGroup;
  t: ViewProps['t'];
  locale: ViewProps['locale'];
  time: ReturnType<typeof timeFormatter>;
}) {
  const f = formatter(locale);
  const rule = group.rule ? ruleText(locale, group.rule.id, group.rule.params ?? {}) : undefined;
  return (
    <li class={`group level-${group.level}`}>
      <details>
        <summary>
          <span class="group-level">{group.levelLabel ?? group.level}</span>
          <code class="group-template">{group.template}</code>
          <span class="group-count">{f.n(group.count)}</span>
          <span class="group-time muted small">
            {group.firstSeen
              ? `${time.full(group.firstSeen.ms)} – ${time.full(group.lastSeen!.ms)}`
              : ''}
          </span>
        </summary>
        <div class="group-body">
          {group.file && (
            <p>
              <code>
                {group.file}
                {group.line !== undefined ? `:${group.line}` : ''}
              </code>
            </p>
          )}
          {rule && (
            <p>
              <strong>{t.errors.rule}:</strong> {rule.title}
            </p>
          )}
          {group.requests.length > 0 && (
            <>
              <h4>{t.errors.requests}</h4>
              <ul class="plain">
                {group.requests.map((r) => (
                  <li key={r.key}>
                    <code>{r.key}</code> × {f.n(r.count)}
                  </li>
                ))}
              </ul>
            </>
          )}
          <h4>{t.errors.examples}</h4>
          {group.samples.map((sample, i) => (
            <pre key={i} class="sample">
              {[sample.rawTime ?? '', sample.message, ...(sample.detail ?? [])]
                .filter(Boolean)
                .join('\n')}
            </pre>
          ))}
        </div>
      </details>
    </li>
  );
}
