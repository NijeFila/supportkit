import type { Locale } from '@nijefila/supportkit-core';
import { formatter } from '@nijefila/supportkit-core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { timeFormatter } from '../format';

type TimeFmt = ReturnType<typeof timeFormatter>;

export interface Series {
  key: string;
  label: string;
  /** CSS custom property holding the series colour, e.g. --series-1. */
  color: string;
  values: number[];
}

export interface Band {
  from: number;
  to: number;
  label: string;
}

function useWidth<T extends HTMLElement>(): [preact.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry!.contentRect.width)),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10])
    if (step * exp >= value) return step * exp;
  return 10 * exp;
}

/**
 * Merges neighbouring buckets so every column keeps a readable width. The same rule applied to
 * the same starts and width gives the same groups, which keeps small multiples aligned.
 */
export function groupBuckets(
  starts: number[],
  series: Series[],
  bucketMs: number,
  maxColumns: number,
) {
  const size = Math.max(1, Math.ceil(starts.length / Math.max(1, maxColumns)));
  const groups: { start: number; end: number; values: number[] }[] = [];
  for (let i = 0; i < starts.length; i += size) {
    const end = Math.min(starts.length, i + size);
    groups.push({
      start: starts[i]!,
      end: starts[end - 1]! + bucketMs,
      values: series.map((s) => s.values.slice(i, end).reduce((a, b) => a + b, 0)),
    });
  }
  return { groups, widthMs: bucketMs * size };
}

const PAD = { top: 10, right: 12, bottom: 24, left: 52 };

const MINUTE = 60_000;
const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080].map(
  (m) => m * MINUTE,
);

/** Ticks on round times (every 3 hours, every 15 minutes, …), at most `count` of them. */
export function niceTimeTicks(first: number, last: number, count: number): number[] {
  const span = Math.max(1, last - first);
  const step =
    TICK_STEPS.find((s) => span / s <= count) ?? Math.ceil(span / count / 86_400_000) * 86_400_000;
  const ticks: number[] = [];
  for (let t = Math.ceil(first / step) * step; t <= last; t += step) ticks.push(t);
  return ticks;
}

/**
 * Columns over time, stacked when there is more than one series. Hover and keyboard focus show a
 * crosshair and the values; `hover` is shared so small multiples move together.
 */
export function TimeColumns({
  title,
  per,
  starts,
  bucketMs,
  series,
  locale,
  time,
  hover,
  onHover,
  bands = [],
  height = 150,
  tableLabel,
  peakLabel,
}: {
  title: string;
  /** Describes the column width, e.g. "per 5 min"; called with the width after merging. */
  per?: (ms: number) => string;
  starts: number[];
  bucketMs: number;
  series: Series[];
  locale: Locale;
  time: TimeFmt;
  hover?: number;
  onHover?: (start: number | undefined) => void;
  bands?: Band[];
  height?: number;
  tableLabel: string;
  /** Names the largest column in the chart's text description ("Highest"). */
  peakLabel: string;
}) {
  const f = formatter(locale);
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [focused, setFocused] = useState(false);
  const plotW = Math.max(10, width - PAD.left - PAD.right);
  const plotH = height - PAD.top - PAD.bottom;
  const { groups, widthMs } = useMemo(
    () => groupBuckets(starts, series, bucketMs, Math.floor(plotW / 6)),
    [starts, series, bucketMs, plotW],
  );
  const totals = groups.map((g) => g.values.reduce((a, b) => a + b, 0));
  const max = niceMax(Math.max(0, ...totals));
  const slot = plotW / Math.max(1, groups.length);
  const gap = slot >= 8 ? 2 : 1;
  const barW = Math.max(1, Math.min(24, slot - gap));
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const first = groups[0]?.start ?? 0;
  const last = groups.at(-1)?.end ?? first + 1;
  const x = (ms: number) => PAD.left + ((ms - first) / Math.max(1, last - first)) * plotW;
  const active =
    hover === undefined ? -1 : groups.findIndex((g) => hover >= g.start && hover < g.end);

  const subtitle = per?.(widthMs);
  const xTicks = useMemo(
    () => niceTimeTicks(first, last, Math.max(2, Math.min(7, Math.floor(plotW / 100)))),
    [first, last, plotW],
  );
  const multiDay = last - first > 36 * 3600_000;

  const peak = totals.length ? totals.indexOf(Math.max(...totals)) : -1;
  const summary =
    groups.length && peak >= 0
      ? `${title}${subtitle ? `, ${subtitle}` : ''}: ${time.full(first)} – ${time.full(last)}. ${peakLabel} ${f.n(totals[peak]!)} (${time.full(groups[peak]!.start)}).`
      : title;

  const move = (index: number) => {
    const g = groups[Math.max(0, Math.min(groups.length - 1, index))];
    if (g) onHover?.(g.start);
  };

  const pointer = (event: PointerEvent) => {
    const rect = (event.currentTarget as SVGElement).getBoundingClientRect();
    const px = event.clientX - rect.left - PAD.left;
    if (px < 0 || px > plotW) return onHover?.(undefined);
    move(Math.floor(px / slot));
  };

  const activeGroup = active >= 0 ? groups[active] : undefined;
  const tooltipLeft = activeGroup
    ? Math.min(Math.max(PAD.left + active * slot + slot / 2, 90), width - 90)
    : 0;

  return (
    <figure class="chart">
      <figcaption>
        <span class="chart-title">{title}</span>
        {subtitle && <span class="chart-sub">{subtitle}</span>}
        {series.length > 1 && (
          <span class="legend">
            {series.map((s) => (
              <span key={s.key} class="legend-item">
                <span class="swatch" style={{ background: `var(${s.color})` }} />
                {s.label}
              </span>
            ))}
          </span>
        )}
      </figcaption>
      <div class="chart-plot" ref={wrapRef}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={summary}
            tabIndex={0}
            onPointerMove={pointer}
            onPointerLeave={() => onHover?.(undefined)}
            onFocus={() => {
              setFocused(true);
              if (active < 0) move(groups.length - 1);
            }}
            onBlur={() => {
              setFocused(false);
              onHover?.(undefined);
            }}
            onKeyDown={(event) => {
              const step = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[
                event.key
              ];
              if (step === undefined) return;
              event.preventDefault();
              if (step === -Infinity) move(0);
              else if (step === Infinity) move(groups.length - 1);
              else move((active < 0 ? groups.length - 1 : active) + step);
            }}
          >
            {bands.map((b, i) => (
              <rect
                key={i}
                class="band"
                x={x(b.from)}
                y={PAD.top}
                width={Math.max(2, x(b.to) - x(b.from))}
                height={plotH}
              >
                <title>{b.label}</title>
              </rect>
            ))}
            {[0, max / 2, max].map((v) => (
              <g key={v}>
                <line
                  class={v === 0 ? 'axis' : 'grid'}
                  x1={PAD.left}
                  x2={PAD.left + plotW}
                  y1={y(v)}
                  y2={y(v)}
                />
                <text class="tick" x={PAD.left - 8} y={y(v) + 4} text-anchor="end">
                  {/* Half of a small maximum is a fraction (1.5 of 3); rounding it mislabels the line. */}
                  {Number.isInteger(v) ? f.n(v) : f.n(v, 1)}
                </text>
              </g>
            ))}
            {xTicks.map((ms) => (
              <text
                key={ms}
                class="tick"
                x={x(ms)}
                y={height - 6}
                text-anchor={
                  x(ms) - PAD.left < 20 ? 'start' : PAD.left + plotW - x(ms) < 20 ? 'end' : 'middle'
                }
              >
                {multiDay ? `${time.day(ms)} ${time.short(ms)}` : time.short(ms)}
              </text>
            ))}
            {groups.map((g, i) => {
              let base = 0;
              const left = PAD.left + i * slot + (slot - barW) / 2;
              return (
                <g key={g.start} class={i === active ? 'col active' : 'col'}>
                  {g.values.map((v, s) => {
                    if (v <= 0) return null;
                    const top = y(base + v);
                    const bottom = y(base) - (base > 0 ? 2 : 0);
                    base += v;
                    const h = Math.max(1, bottom - top);
                    const isTop = g.values.slice(s + 1).every((rest) => rest <= 0);
                    const r = isTop ? Math.min(4, barW / 2, h) : 0;
                    const xs = left;
                    const path = r
                      ? `M${xs},${bottom}V${top + r}Q${xs},${top} ${xs + r},${top}H${xs + barW - r}Q${xs + barW},${top} ${xs + barW},${top + r}V${bottom}Z`
                      : `M${xs},${bottom}V${top}H${xs + barW}V${bottom}Z`;
                    return <path key={s} d={path} style={{ fill: `var(${series[s]!.color})` }} />;
                  })}
                </g>
              );
            })}
            {activeGroup && (
              <line
                class="crosshair"
                x1={PAD.left + active * slot + slot / 2}
                x2={PAD.left + active * slot + slot / 2}
                y1={PAD.top}
                y2={PAD.top + plotH}
              />
            )}
          </svg>
        )}
        {activeGroup && (
          <div
            class="tooltip"
            style={{ left: `${tooltipLeft}px` }}
            role={focused ? 'status' : undefined}
          >
            <div class="tooltip-time">
              {time.full(activeGroup.start)} – {time.short(activeGroup.end)}
            </div>
            {series.map((s, i) => (
              <div key={s.key} class="tooltip-row">
                <span class="swatch" style={{ background: `var(${s.color})` }} />
                <span>{s.label}</span>
                <strong>{f.n(activeGroup.values[i]!)}</strong>
              </div>
            ))}
          </div>
        )}
      </div>
      <details class="chart-table">
        <summary>{tableLabel}</summary>
        <div class="table-wrap" tabIndex={0} role="region" aria-label={`${title}: ${tableLabel}`}>
          <table>
            <thead>
              <tr>
                <th scope="col">{time.floating ? '' : 'UTC'}</th>
                {series.map((s) => (
                  <th key={s.key} scope="col" class="num">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.start}>
                  <td>{time.full(g.start)}</td>
                  {g.values.map((v, i) => (
                    <td key={i} class="num">
                      {f.n(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/**
 * One whole split into parts: block widths proportional to the values, names and numbers in the
 * legend, and every part named in the accessible label.
 */
export function SegmentedBar({
  parts,
  locale,
  label,
}: {
  parts: { key: string; label: string; help?: string; value: number; color: string }[];
  locale: Locale;
  label: string;
}) {
  const f = formatter(locale);
  const total = parts.reduce((s, p) => s + p.value, 0);
  const visible = parts.filter((p) => p.value > 0);
  const name = `${label}: ${parts.map((p) => `${p.label} ${f.n(p.value)} (${f.pct(total ? p.value / total : 0)})`).join(', ')}`;
  return (
    <div class="segmented">
      <div class="segmented-bar" role="img" aria-label={name}>
        {visible.map((p) => (
          <span
            key={p.key}
            class="segment"
            style={{ flexGrow: p.value, background: `var(${p.color})` }}
            title={`${p.label}: ${f.n(p.value)}`}
          />
        ))}
      </div>
      <ul class="segmented-legend">
        {parts.map((p) => (
          <li key={p.key}>
            <span class="swatch" style={{ background: `var(${p.color})` }} />
            <span class="seg-label">{p.label}</span>
            <strong>{f.n(p.value)}</strong>
            <span class="muted">{f.pct(total ? p.value / total : 0)}</span>
            {p.help && <span class="seg-help muted">{p.help}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Keeps a value from re-rendering children more than once per frame while the pointer moves. */
export function useFrameState<T>(initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState(initial);
  const pending = useRef<{ value: T } | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return [
    value,
    (next: T) => {
      pending.current = { value: next };
      if (!frame.current) {
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          if (pending.current) setValue(pending.current.value);
        });
      }
    },
  ];
}
