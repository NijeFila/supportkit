import type { Coverage, Locale, SupportReport } from '@nijefila/supportkit-core';
import { catalog, formatter } from '@nijefila/supportkit-core';
import type { ComponentChildren } from 'preact';
import type { Strings } from '../i18n';
import type { Item } from '../state';

export interface ViewProps {
  locale: Locale;
  t: Strings;
  severity: Record<string, string>;
}

export interface PickerProps {
  items: Item[];
  current?: Item;
  onPick: (id: string) => void;
}

export function Empty({ t, what }: { t: Strings; what: string }) {
  return (
    <section class="empty">
      <h1>{t.view.noneTitle(what)}</h1>
      <p>{t.view.noneBody}</p>
      <a class="button" href="#/files">
        {t.view.goFiles}
      </a>
    </section>
  );
}

export function ViewHeader({
  title,
  t,
  picker,
  children,
}: {
  title: string;
  t: Strings;
  picker: PickerProps;
  children?: ComponentChildren;
}) {
  return (
    <header class="view-header">
      <div class="view-title">
        <h1>{title}</h1>
        {picker.items.length > 1 ? (
          <label class="inline">
            <span>{t.view.pick}</span>
            <select
              name="common-1"
              value={picker.current?.id}
              onChange={(e) => picker.onPick((e.currentTarget as HTMLSelectElement).value)}
            >
              {picker.items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          picker.current && <p class="file-name">{picker.current.name}</p>
        )}
        <p class="muted small" role="status">
          {picker.current?.status === 'running' ? t.view.updating : ''}
        </p>
      </div>
      {children}
    </header>
  );
}

/** One line on what was read: format, how it was chosen, counts, and the time basis. */
export function CoverageLine({ coverage, locale }: { coverage: Coverage; locale: Locale }) {
  const f = formatter(locale);
  const l = catalog(locale).labels.report;
  const zone =
    coverage.timeBasis.kind === 'floating'
      ? locale === 'sr'
        ? 'lokalno vreme, zona nije zabeležena'
        : 'local time, zone not recorded'
      : coverage.timeBasis.kind === 'assumed'
        ? coverage.timeBasis.assumedZone
        : coverage.timeBasis.offsets.join(', ') || '—';
  const items: [string, string][] = [
    [l.format, `${coverage.formatLabel} (${coverage.detected ? l.detected : l.chosen})`],
    [l.records, f.n(coverage.records)],
    [l.lines, f.n(coverage.lines)],
    [l.invalid, f.n(coverage.invalidLines)],
    [l.timeZone, zone ?? '—'],
    ['', `${f.bytes(coverage.bytesRead)}${coverage.compression === 'gzip' ? ' gzip' : ''}`],
  ];
  return (
    <dl class="coverage">
      {items.map(([k, v]) => (
        <div key={k || v}>
          {k && <dt>{k}</dt>}
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Metrics({ report }: { report: SupportReport }) {
  if (!report.metrics.length) return null;
  return (
    <dl class="metrics">
      {report.metrics.map((m) => (
        <div key={m.id}>
          <dt>{m.label}</dt>
          <dd>{m.display}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Limitations({
  report,
  t,
  extra = [],
}: {
  report: SupportReport;
  t: Strings;
  extra?: string[];
}) {
  const list = [...report.limitations, ...extra];
  if (!list.length) return null;
  return (
    <section class="limitations" aria-labelledby="limitations-h">
      <h2 id="limitations-h">{t.view.limitations}</h2>
      <ul>
        {list.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </section>
  );
}

export function Section({
  title,
  id,
  children,
  actions,
}: {
  title: string;
  id: string;
  children: ComponentChildren;
  actions?: ComponentChildren;
}) {
  return (
    <section class="section" aria-labelledby={id}>
      <div class="section-head">
        <h2 id={id}>{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}
