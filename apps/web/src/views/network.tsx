import { formatter, type HarAnalysis, type HarRequestRow } from '@nijefila/supportkit-core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { localReport } from '../app';
import { Findings } from '../components/findings';
import { Icon } from '../components/icons';
import {
  Empty,
  Limitations,
  Metrics,
  Section,
  ViewHeader,
  type PickerProps,
  type ViewProps,
} from './common';

const ROW = 30;
const OVERSCAN = 8;

/** Four phases are enough to read a waterfall; HAR's `connect` already includes TLS. */
function phases(r: HarRequestRow) {
  const t = r.timings;
  return {
    queue: Math.max(0, t.blocked ?? 0),
    connect: Math.max(0, t.dns ?? 0) + Math.max(0, t.connect ?? 0),
    wait: Math.max(0, t.send ?? 0) + Math.max(0, t.wait ?? 0),
    download: Math.max(0, t.receive ?? 0),
  };
}

const PHASE_COLORS = {
  queue: '--series-1',
  connect: '--series-2',
  wait: '--series-3',
  download: '--series-4',
} as const;

export function NetworkView(props: ViewProps & PickerProps) {
  const { t, current } = props;
  if (!current?.analysis || current.analysis.kind !== 'har')
    return <Empty t={t} what={t.nav.network} />;
  return <HarResult key={current.id} {...props} analysis={current.analysis} />;
}

function HarResult({
  t,
  locale,
  severity,
  analysis,
  ...picker
}: ViewProps & PickerProps & { analysis: HarAnalysis }) {
  const report = useMemo(() => localReport(analysis, locale), [analysis, locale]);
  return (
    <div class="view">
      <ViewHeader title={t.nav.network} t={t} picker={picker} />
      <Metrics report={report} />
      <Section title={t.view.findings} id="findings-h">
        <Findings findings={report.findings} locale={locale} severityLabels={severity} />
      </Section>
      <Waterfall analysis={analysis} t={t} locale={locale} />
      <p class="muted small">{t.har.noReplay}</p>
      <Limitations report={report} t={t} />
    </div>
  );
}

function Waterfall({
  analysis,
  t,
  locale,
}: {
  analysis: HarAnalysis;
  t: ViewProps['t'];
  locale: ViewProps['locale'];
}) {
  const f = formatter(locale);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(480);
  const [focus, setFocus] = useState(0);
  const [open, setOpen] = useState<HarRequestRow | undefined>();
  const body = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<number | undefined>(undefined);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return analysis.entries.filter(
      (r) =>
        (!q || r.url.toLowerCase().includes(q)) &&
        (!type || r.resourceType === type) &&
        (!failedOnly || r.status === 0 || r.status >= 400),
    );
  }, [analysis.entries, query, type, failedOnly]);
  const types = useMemo(
    () => [...new Set(analysis.entries.map((r) => r.resourceType))].sort(),
    [analysis.entries],
  );
  const span = Math.max(1, ...analysis.entries.map((r) => r.startMs + r.totalMs));

  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    setViewport(el.clientHeight);
    const observer = new ResizeObserver(() => setViewport(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => setFocus((i) => Math.min(i, Math.max(0, rows.length - 1))), [rows.length]);

  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewport) / ROW) + OVERSCAN);

  const moveFocus = (index: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, index));
    setFocus(next);
    const el = body.current;
    if (!el) return;
    const top = next * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
    requestAnimationFrame(() =>
      el.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus({ preventScroll: true }),
    );
  };

  const onKey = (event: KeyboardEvent) => {
    const page = Math.max(1, Math.floor(viewport / ROW) - 1);
    const moves: Record<string, number> = {
      ArrowDown: focus + 1,
      ArrowUp: focus - 1,
      PageDown: focus + page,
      PageUp: focus - page,
      Home: 0,
      End: rows.length - 1,
    };
    if (event.key in moves) {
      event.preventDefault();
      moveFocus(moves[event.key]!);
    } else if (event.key === 'Enter' && rows[focus]) {
      event.preventDefault();
      returnFocus.current = focus;
      setOpen(rows[focus]);
    }
  };

  const closeDetails = () => {
    setOpen(undefined);
    if (returnFocus.current !== undefined) moveFocus(returnFocus.current);
  };

  return (
    <section class="section waterfall-section" aria-labelledby="waterfall-h">
      <div class="section-head">
        <h2 id="waterfall-h">{t.har.waterfall}</h2>
        <p class="muted small" aria-live="polite">
          {t.har.rows(f.n(rows.length), f.n(analysis.entries.length))}
        </p>
      </div>
      <div class="toolbar">
        <label>
          <span>{t.har.filter}</span>
          <input
            type="search"
            name="url-filter"
            value={query}
            onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <label>
          <span>{t.har.type}</span>
          <select
            name="type"
            value={type}
            onChange={(e) => setType((e.currentTarget as HTMLSelectElement).value)}
          >
            <option value="">{t.har.anyType}</option>
            {types.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label class="check">
          <input
            type="checkbox"
            name="failed-only"
            checked={failedOnly}
            onChange={(e) => setFailedOnly((e.currentTarget as HTMLInputElement).checked)}
          />
          <span>{t.har.onlyFailed}</span>
        </label>
        <span class="legend">
          {(Object.keys(PHASE_COLORS) as (keyof typeof PHASE_COLORS)[]).map((p) => (
            <span key={p} class="legend-item">
              <span class="swatch" style={{ background: `var(${PHASE_COLORS[p]})` }} />
              {t.har.phases[p]}
            </span>
          ))}
        </span>
      </div>
      <p class="sr-only" id="waterfall-keys">
        {t.har.keys}
      </p>
      <div
        class="waterfall"
        role="table"
        aria-label={t.har.waterfall}
        aria-rowcount={rows.length + 1}
        aria-describedby="waterfall-keys"
      >
        <div class="wf-row wf-head" role="row" aria-rowindex={1}>
          <span role="columnheader" class="wf-method">
            {t.cols.method}
          </span>
          <span role="columnheader" class="wf-url">
            URL
          </span>
          <span role="columnheader" class="wf-status num">
            {t.cols.status}
          </span>
          <span role="columnheader" class="wf-type">
            {t.har.type}
          </span>
          <span role="columnheader" class="wf-time num">
            {t.har.total}
          </span>
          <span role="columnheader" class="wf-size num">
            {t.cols.size}
          </span>
          <span role="columnheader" class="wf-bar">
            {t.har.timeline}
          </span>
        </div>
        <div
          class="wf-body"
          ref={body}
          onScroll={(e) => setScrollTop((e.currentTarget as HTMLDivElement).scrollTop)}
          onKeyDown={onKey}
          role="rowgroup"
        >
          {!rows.length && <p class="muted wf-empty">{t.har.noMatch}</p>}
          <div style={{ height: `${rows.length * ROW}px`, position: 'relative' }}>
            {rows.slice(first, last).map((r, offset) => {
              const index = first + offset;
              const p = phases(r);
              const failed = r.status === 0 || r.status >= 400;
              const described = `${t.har.started} ${f.ms(r.startMs)}; ${(
                Object.keys(p) as (keyof typeof p)[]
              )
                .filter((k) => p[k] > 0)
                .map((k) => `${t.har.phases[k]} ${f.ms(p[k])}`)
                .join(', ')}`;
              return (
                <div
                  key={r.index}
                  class={failed ? 'wf-row failed' : 'wf-row'}
                  role="row"
                  aria-rowindex={index + 2}
                  data-index={index}
                  tabIndex={index === focus ? 0 : -1}
                  style={{ transform: `translateY(${index * ROW}px)` }}
                  onClick={() => {
                    setFocus(index);
                    returnFocus.current = index;
                    setOpen(r);
                  }}
                  onFocus={() => setFocus(index)}
                >
                  <span role="cell" class="wf-method">
                    {r.method}
                  </span>
                  <span role="cell" class="wf-url" title={r.url}>
                    {r.url.replace(/^https?:\/\//, '')}
                  </span>
                  <span role="cell" class="wf-status num">
                    {r.status === 0 ? <span title={r.error}>{t.har.failed}</span> : r.status}
                  </span>
                  <span role="cell" class="wf-type">
                    {r.resourceType}
                  </span>
                  <span role="cell" class="wf-time num">
                    {f.ms(r.totalMs)}
                  </span>
                  <span role="cell" class="wf-size num">
                    {r.transferSize === undefined ? '—' : f.bytes(r.transferSize)}
                  </span>
                  <span role="cell" class="wf-bar">
                    <span class="sr-only">{described}</span>
                    <span class="wf-track" aria-hidden="true">
                      <span
                        class="wf-bars"
                        style={{
                          left: `${(r.startMs / span) * 100}%`,
                          width: `${Math.max(0.3, (r.totalMs / span) * 100)}%`,
                        }}
                      >
                        {(Object.keys(p) as (keyof typeof p)[]).map((k) =>
                          p[k] > 0 ? (
                            <span
                              key={k}
                              class="wf-seg"
                              style={{ flexGrow: p[k], background: `var(${PHASE_COLORS[k]})` }}
                            />
                          ) : null,
                        )}
                      </span>
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {open && <RequestDetails row={open} t={t} locale={locale} onClose={closeDetails} />}
    </section>
  );
}

function RequestDetails({
  row,
  t,
  locale,
  onClose,
}: {
  row: HarRequestRow;
  t: ViewProps['t'];
  locale: ViewProps['locale'];
  onClose: () => void;
}) {
  const f = formatter(locale);
  const ref = useRef<HTMLDivElement>(null);
  // onClose is a new function on every render of the waterfall; reading it through a ref keeps
  // these effects from running again, which pulled focus away from the filter field and rows.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => ref.current?.focus(), [row]);
  // Attached before the panel is painted, so an Escape pressed as soon as it shows is not lost.
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  const p = phases(row);
  const facts: [string, string | undefined][] = [
    ['URL', row.url],
    [t.cols.status, `${row.status}${row.statusText ? ` ${row.statusText}` : ''}`],
    [t.har.type, `${row.resourceType}${row.typeSource === 'mime' ? ' (MIME)' : ''}`],
    ['MIME', row.mimeType],
    ['HTTP', row.httpVersion],
    [t.har.started, f.ms(row.startMs)],
    [t.har.total, f.ms(row.totalMs)],
    ...(Object.keys(p) as (keyof typeof p)[]).map(
      (k) => [t.har.phases[k]!, p[k] ? f.ms(p[k]) : '—'] as [string, string],
    ),
    [t.cols.size, row.transferSize === undefined ? undefined : f.bytes(row.transferSize)],
    [
      'Content',
      row.contentSize === undefined
        ? undefined
        : `${f.bytes(row.contentSize)}${row.contentEncoding ? ` (${row.contentEncoding})` : ''}`,
    ],
    ['Cache-Control', row.cache.cacheControl],
    ['CDN', row.cache.cdnStatus],
    ['Location', row.redirectURL],
    ['Origin', row.cors.origin],
    ['Access-Control-Allow-Origin', row.cors.allowOrigin],
    [locale === 'sr' ? 'Greška' : 'Error', row.error],
    ['Initiator', row.initiator],
  ];
  return (
    <div
      class="details-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby="details-h"
      ref={ref}
      tabIndex={-1}
    >
      <div class="details-head">
        <h3 id="details-h">{t.har.details}</h3>
        <button type="button" class="icon-button" onClick={onClose} aria-label={t.har.close}>
          <Icon name="x" />
        </button>
      </div>
      <dl class="facts">
        {facts
          .filter(([, v]) => v !== undefined && v !== '')
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd class={k === 'URL' || k === 'Location' ? 'code' : undefined}>{v}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}
