import { ACCESS_FORMATS, EVENT_FORMATS, formatter } from '@nijefila/supportkit-core';
import { useRef, useState } from 'preact/hooks';
import { Icon } from '../components/icons';
import type { AnalyzeSource } from '../protocol';
import type { SampleId } from '../samples';
import type { Item } from '../state';
import type { ViewProps } from './common';

interface Props extends ViewProps {
  items: Item[];
  constrained: boolean;
  onAdd: (files: { source: AnalyzeSource; name: string; size?: number }[]) => void;
  onSample: (id: SampleId) => void;
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
  onReanalyze: (id: string, patch: Partial<Item>) => void;
}

const ROUTE_OF = { access: 'logs', events: 'errors', har: 'network' } as const;

export function FilesView({
  t,
  locale,
  items,
  constrained,
  onAdd,
  onSample,
  onCancel,
  onRemove,
  onReanalyze,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const f = formatter(locale);

  const take = (list: FileList | null | undefined) => {
    if (!list?.length) return;
    onAdd([...list].map((file) => ({ source: { file }, name: file.name, size: file.size })));
  };

  return (
    <div class="view files-view">
      <header class="view-header">
        <h1>{t.files.title}</h1>
        <p class="lede">{t.tagline}</p>
      </header>

      <div
        class={dragging ? 'dropzone dragging' : 'dropzone'}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          take(e.dataTransfer?.files);
        }}
      >
        <Icon name="upload" />
        <div>
          <button type="button" class="button primary" onClick={() => input.current?.click()}>
            {t.files.choose}
          </button>
          <span class="drop-hint">{dragging ? t.files.dropActive : t.files.drop}</span>
        </div>
        <p class="muted">{t.files.intro}</p>
        <input
          name="files-1"
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            take((e.currentTarget as HTMLInputElement).files);
            (e.currentTarget as HTMLInputElement).value = '';
          }}
        />
      </div>

      <div class="samples">
        <span>{t.files.samples}</span>
        <button type="button" class="button" onClick={() => onSample('access')}>
          {t.files.sampleAccess}
        </button>
        <button type="button" class="button" onClick={() => onSample('errors')}>
          {t.files.sampleErrors}
        </button>
        <button type="button" class="button" onClick={() => onSample('har')}>
          {t.files.sampleHar}
        </button>
        <p class="muted small">{t.files.sampleNote}</p>
      </div>

      {constrained && <p class="note">{t.files.constrained}</p>}

      <section class="section" aria-labelledby="opened-h">
        <h2 id="opened-h">{t.files.opened}</h2>
        {!items.length && <p class="muted">{t.files.empty}</p>}
        <ul class="file-list">
          {items.map((item) => (
            <FileRow
              key={item.id}
              item={item}
              t={t}
              f={f}
              onCancel={onCancel}
              onRemove={onRemove}
              onReanalyze={onReanalyze}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

function FileRow({
  item,
  t,
  f,
  onCancel,
  onRemove,
  onReanalyze,
}: {
  item: Item;
  t: ViewProps['t'];
  f: ReturnType<typeof formatter>;
  onCancel: Props['onCancel'];
  onRemove: Props['onRemove'];
  onReanalyze: Props['onReanalyze'];
}) {
  const [format, setFormat] = useState(item.format ?? '');
  const [timezone, setTimezone] = useState(item.timezone ?? '');
  const pct = item.progress?.totalBytes
    ? Math.min(100, Math.round((item.progress.bytesRead / item.progress.totalBytes) * 100))
    : undefined;
  const kind = item.analysis?.kind;
  const statusText = {
    queued: t.files.queued,
    running: t.files.running,
    done: t.files.done,
    error: t.files.failed,
    cancelled: t.files.cancelled,
  }[item.status];
  const isLog = item.kind !== 'har' && kind !== 'har';

  return (
    <li class={`file-row status-${item.status}`}>
      <div class="file-main">
        <span class="file-name">{item.name}</span>
        {item.sample && <span class="tag">{t.files.sample}</span>}
        <span class="muted small">{item.size !== undefined ? f.bytes(item.size) : ''}</span>
      </div>
      <div class="file-status">
        <span class="status-text" aria-live="polite">
          {statusText}
        </span>
        {item.status === 'running' && (
          <>
            {pct !== undefined ? (
              <progress max={100} value={pct} aria-label={item.name} />
            ) : (
              <progress aria-label={item.name} />
            )}
            <span class="muted small">
              {item.progress ? t.files.linesRead(f.n(item.progress.lines)) : ''}
            </span>
            <button type="button" class="button small" onClick={() => onCancel(item.id)}>
              {t.files.cancel}
            </button>
          </>
        )}
        {item.status === 'done' && item.analysis && (
          <>
            <span class="muted small">
              {item.analysis.kind === 'har'
                ? (item.analysis.input.creator ?? 'HAR')
                : item.analysis.coverage.formatLabel}
              {item.ms !== undefined ? ` · ${t.files.took(f.ms(item.ms))}` : ''}
            </span>
            <a class="button small" href={`#/${ROUTE_OF[item.analysis.kind]}`}>
              {t.files.open}
            </a>
          </>
        )}
        {item.status === 'error' && item.error && (
          <span class="error-text" role="alert">
            {item.error.code === 'limit'
              ? t.files.limitHit(
                  t.files.limitNames[item.error.limit ?? ''] ?? item.error.limit ?? '',
                )
              : item.error.code === 'input'
                ? `${t.errorsCodes.input} ${item.error.message}`
                : `${t.errorsCodes.unexpected} ${item.error.message}`}
          </span>
        )}
        {(item.status === 'error' || item.status === 'cancelled') && (
          <button type="button" class="button small" onClick={() => onReanalyze(item.id, {})}>
            {t.files.retry}
          </button>
        )}
        <button
          type="button"
          class="icon-button"
          onClick={() => onRemove(item.id)}
          aria-label={`${t.files.remove}: ${item.name}`}
        >
          <Icon name="x" />
        </button>
      </div>
      {isLog && item.status !== 'running' && (
        <details class="file-options">
          <summary>
            {t.files.format} · {t.files.timezone.toLowerCase()}
          </summary>
          <form
            class="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              onReanalyze(item.id, {
                format: format || undefined,
                timezone: timezone.trim() || undefined,
              });
            }}
          >
            <label>
              <span>{t.files.format}</span>
              <select
                name="files-2"
                value={format}
                onChange={(e) => setFormat((e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="">{t.files.detect}</option>
                {[...ACCESS_FORMATS, ...EVENT_FORMATS].map((fmt) => (
                  <option key={fmt.id} value={fmt.id}>
                    {fmt.label}
                  </option>
                ))}
                <option value="json">JSON</option>
                <option value="w3c">W3C extended (IIS, CloudFront)</option>
              </select>
            </label>
            <label>
              <span>{t.files.timezone}</span>
              <input
                name="files-3"
                value={timezone}
                onInput={(e) => setTimezone((e.currentTarget as HTMLInputElement).value)}
                placeholder="Europe/Belgrade"
                aria-describedby={`tz-${item.id}`}
              />
              <small id={`tz-${item.id}`} class="muted">
                {t.files.timezoneHint}
              </small>
            </label>
            <button type="submit" class="button">
              {t.files.apply}
            </button>
          </form>
        </details>
      )}
    </li>
  );
}
