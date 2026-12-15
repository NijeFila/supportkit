import {
  buildReport,
  catalog,
  type Locale,
  type SupportReport,
  type Analysis,
} from '@nijefila/supportkit-core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { client, type AnalysisFailed } from './client';
import { Icon } from './components/icons';
import { strings, type Strings } from './i18n';
import type { AnalyzeSource } from './protocol';
import { sample, type SampleId } from './samples';
import { constrainedDevice, routeFromHash, type Item, type Route } from './state';
import { CrawlersView } from './views/crawlers';
import { ErrorsView } from './views/errors';
import { FilesView } from './views/files';
import { LogsView } from './views/logs';
import { NetworkView } from './views/network';
import { ReportView } from './views/report';

type Theme = 'system' | 'light' | 'dark';

/** Settings only: a browser that blocks site storage must still get a working page. */
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not kept between visits; nothing else depends on it.
  }
}

function initialLocale(): Locale {
  const saved = stored('supportkit.locale');
  if (saved === 'en' || saved === 'sr') return saved;
  return navigator.languages.some((l) => /^(sr|hr|bs|sh|cnr)\b/i.test(l)) ? 'sr' : 'en';
}

/** The same redaction-light report the CLI shows locally: secrets removed, addresses kept. */
export function localReport(analysis: Analysis, locale: Locale): SupportReport {
  return buildReport([{ analysis }], {
    locale,
    redaction: { ip: 'keep', email: 'keep' },
    maxRows: 50,
  });
}

export function App() {
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const [theme, setTheme] = useState<Theme>(
    () => (stored('supportkit.theme') as Theme | null) ?? 'system',
  );
  const [route, setRoute] = useState<Route>(() => routeFromHash(location.hash));
  const [items, setItems] = useState<Item[]>([]);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const constrained = useMemo(constrainedDevice, []);
  const t: Strings = strings(locale);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    document.documentElement.lang = locale === 'sr' ? 'sr-Latn' : 'en';
    store('supportkit.locale', locale);
  }, [locale]);

  useEffect(() => {
    if (theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = theme;
    store('supportkit.theme', theme);
  }, [theme]);

  useEffect(() => {
    const onHash = () => {
      setRoute(routeFromHash(location.hash));
      mainRef.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    };
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.title = route === 'files' ? 'SupportKit' : `${t.nav[route]} · SupportKit`;
  }, [route, t]);

  const update = useCallback((id: string, patch: Partial<Item>) => {
    setItems((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const run = useCallback(
    (item: Item) => {
      if (item.jobId !== undefined && item.status === 'running') client.cancel(item.jobId);
      const job = client.analyze(
        item.source,
        {
          kind: item.kind,
          constrained,
          ...(item.format ? { format: item.format } : {}),
          ...(item.timezone ? { timezone: item.timezone } : {}),
          ...(item.accessFilter ? { accessFilter: item.accessFilter } : {}),
          ...(item.errorFilter ? { errorFilter: item.errorFilter } : {}),
          ...(item.windows ? { windows: item.windows } : {}),
        },
        (progress) => update(item.id, { progress }),
      );
      update(item.id, { status: 'running', jobId: job.id, error: undefined, progress: undefined });
      job.done.then(
        ({ analysis, ms }) => update(item.id, { status: 'done', analysis, ms }),
        (error: AnalysisFailed) =>
          update(item.id, {
            status: error.code === 'cancelled' ? 'cancelled' : 'error',
            error: {
              code: error.code,
              message: error.message,
              ...(error.limit ? { limit: error.limit } : {}),
            },
          }),
      );
    },
    [constrained, update],
  );

  const add = useCallback(
    (sources: { source: AnalyzeSource; name: string; size?: number; sample?: boolean }[]) => {
      const created: Item[] = sources.map(({ source, name, size, sample: isSample }) => ({
        id: crypto.randomUUID(),
        name,
        ...(size !== undefined ? { size } : {}),
        source,
        sample: Boolean(isSample),
        status: 'queued',
        kind: /\.har(\.gz)?$/i.test(name) ? 'har' : 'auto',
      }));
      setItems((list) => [...list, ...created]);
      created.forEach(run);
    },
    [run],
  );

  const addSample = (id: SampleId) => {
    const s = sample(id);
    add([
      { source: { text: s.text, name: s.name }, name: s.name, size: s.text.length, sample: true },
    ]);
  };

  const reanalyze = (id: string, patch: Partial<Item>) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item) return;
    const next = { ...item, ...patch };
    setItems((list) => list.map((i) => (i.id === id ? next : i)));
    run(next);
  };

  const remove = (id: string) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (item?.status === 'running' && item.jobId !== undefined) client.cancel(item.jobId);
    setItems((list) => list.filter((i) => i.id !== id));
  };

  const cancel = (id: string) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (item?.jobId !== undefined) client.cancel(item.jobId);
  };

  // While a file is analysed again (new filters, format or zone), its views keep the previous
  // result and say they are updating, instead of disappearing until the new one arrives.
  const done = items.filter((i) => i.analysis && (i.status === 'done' || i.status === 'running'));
  const byKind = (kind: 'access' | 'events' | 'har') =>
    done.filter((i) => i.analysis!.kind === kind);
  const counts: Record<Route, number> = {
    logs: byKind('access').length,
    errors: byKind('events').length,
    crawlers: byKind('access').length,
    network: byKind('har').length,
    report: done.length,
    files: items.length,
  };
  const pick = (kind: 'access' | 'events' | 'har') => {
    const list = byKind(kind);
    return list.find((i) => i.id === selected[kind]) ?? list[0];
  };
  const severity = catalog(locale).labels.severity;

  const nav: { route: Route; icon: Parameters<typeof Icon>[0]['name'] }[] = [
    { route: 'files', icon: 'files' },
    { route: 'logs', icon: 'logs' },
    { route: 'errors', icon: 'errors' },
    { route: 'crawlers', icon: 'crawlers' },
    { route: 'network', icon: 'network' },
    { route: 'report', icon: 'report' },
  ];

  const viewProps = { locale, t, severity };
  const picker = (kind: 'access' | 'events' | 'har') => ({
    items: byKind(kind),
    current: pick(kind),
    onPick: (id: string) => setSelected((s) => ({ ...s, [kind]: id })),
  });

  return (
    <div class="shell">
      <a class="skip" href="#main">
        {t.skip}
      </a>
      <header class="topbar">
        <a class="brand" href="#/files">
          <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
            <rect width="32" height="32" rx="7" class="brand-tile" />
            <path
              d="M7 21h4l3-9 4 13 3-8h4"
              fill="none"
              class="brand-line"
              stroke-width="2.4"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span>{t.appName}</span>
        </a>
        <p class="offline" title={t.offlineDetail}>
          <Icon name="shield" />
          <span>{t.offline}</span>
          <span class="sr-only">: {t.offlineDetail}</span>
        </p>
        <div class="topbar-controls">
          <label class="compact">
            <span class="sr-only">{t.language}</span>
            <select
              name="app-1"
              value={locale}
              onChange={(e) => setLocale((e.currentTarget as HTMLSelectElement).value as Locale)}
            >
              <option value="en" lang="en">
                English
              </option>
              <option value="sr" lang="sr-Latn">
                Srpski
              </option>
            </select>
          </label>
          <label class="compact">
            <span class="sr-only">{t.theme}</span>
            <select
              name="app-2"
              value={theme}
              onChange={(e) => setTheme((e.currentTarget as HTMLSelectElement).value as Theme)}
            >
              <option value="system">{t.themeSystem}</option>
              <option value="light">{t.themeLight}</option>
              <option value="dark">{t.themeDark}</option>
            </select>
          </label>
        </div>
      </header>
      <nav class="rail" aria-label="SupportKit">
        <ul>
          {nav.map((n) => (
            <li key={n.route}>
              <a href={`#/${n.route}`} aria-current={route === n.route ? 'page' : undefined}>
                <Icon name={n.icon} />
                <span class="nav-label">{t.nav[n.route]}</span>
                {counts[n.route] > 0 && <span class="count">{counts[n.route]}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <main id="main" ref={mainRef} tabIndex={-1}>
        {route === 'files' && (
          <FilesView
            {...viewProps}
            items={items}
            constrained={constrained}
            onAdd={add}
            onSample={addSample}
            onCancel={cancel}
            onRemove={remove}
            onReanalyze={reanalyze}
          />
        )}
        {route === 'logs' && (
          <LogsView {...viewProps} {...picker('access')} onReanalyze={reanalyze} />
        )}
        {route === 'errors' && <ErrorsView {...viewProps} {...picker('events')} />}
        {route === 'crawlers' && <CrawlersView {...viewProps} {...picker('access')} />}
        {route === 'network' && <NetworkView {...viewProps} {...picker('har')} />}
        {route === 'report' && <ReportView {...viewProps} items={done} />}
      </main>
    </div>
  );
}
