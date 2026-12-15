import {
  buildPrompt,
  buildReport,
  formatter,
  PROMPT_SCENARIOS,
  PROMPT_TEXTS,
  redactionCounts,
  renderCsv,
  renderHtml,
  renderJson,
  renderMarkdown,
  type Assistant,
  type Locale,
  type PromptScenario,
  type RedactionOptions,
} from '@nijefila/supportkit-core';
import { useMemo, useState } from 'preact/hooks';
import { Icon } from '../components/icons';
import type { Item } from '../state';
import type { ViewProps } from './common';

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const serials = new WeakMap<object, number>();
let nextSerial = 0;

/**
 * Identifies the chosen files and the result each one has. A file analysed again keeps its id
 * and stays on the page while the job runs, so the ids alone would keep the old report.
 */
export function resultsKey(chosen: readonly { id: string; analysis?: object }[]): string {
  return chosen
    .map((i) => {
      if (!i.analysis) return i.id;
      let serial = serials.get(i.analysis);
      if (serial === undefined) serials.set(i.analysis, (serial = ++nextSerial));
      return `${i.id}:${serial}`;
    })
    .join();
}

export function ReportView({ t, locale, items }: ViewProps & { items: Item[] }) {
  const f = formatter(locale);
  const [included, setIncluded] = useState<Record<string, boolean>>({});
  const [reportLocale, setReportLocale] = useState<Locale>(locale);
  const [ip, setIp] = useState<RedactionOptions['ip']>('pseudonymize');
  const [email, setEmail] = useState<RedactionOptions['email']>('remove');
  const [keepQuery, setKeepQuery] = useState('');
  const [samples, setSamples] = useState(false);
  const [tableIndex, setTableIndex] = useState(0);
  const [scenario, setScenario] = useState<PromptScenario>('server-errors');
  const [assistant, setAssistant] = useState<Assistant>('generic');
  const [context, setContext] = useState('');
  const [focus, setFocus] = useState('');
  const [copied, setCopied] = useState(false);
  // One key per page visit: pseudonyms stay stable while options change, and are never stored.
  const [key] = useState(() => crypto.getRandomValues(new Uint8Array(32)));

  const chosen = items.filter((i) => included[i.id] !== false);
  const redaction = useMemo(
    () => ({
      ip,
      email,
      queryAllowlist: keepQuery
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    }),
    [ip, email, keepQuery],
  );
  const report = useMemo(
    () =>
      chosen.length
        ? buildReport(
            chosen.map((i) => ({ name: i.name, analysis: i.analysis! })),
            { locale: reportLocale, redaction, redactionKey: key, includeSamples: samples },
          )
        : undefined,
    // Recompute when the chosen files or their results change, not on every new array of them.
    [resultsKey(chosen), reportLocale, redaction, key, samples],
  );
  const markdown = useMemo(() => (report ? renderMarkdown(report) : ''), [report]);
  const prompt = useMemo(
    () =>
      report
        ? buildPrompt(report, {
            scenario,
            assistant,
            locale: reportLocale,
            redaction,
            redactionKey: key,
            ...(context.trim() ? { context } : {}),
            ...(focus.trim() ? { focus } : {}),
          })
        : undefined,
    [report, scenario, assistant, reportLocale, redaction, key, context, focus],
  );

  if (!items.length) {
    return (
      <div class="view">
        <header class="view-header">
          <h1>{t.report.title}</h1>
        </header>
        <p>{t.report.nothing}</p>
        <a class="button" href="#/files">
          {t.view.goFiles}
        </a>
      </div>
    );
  }

  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  // Several inputs give several tables with the same id, so the choice is kept by position; a
  // list that got shorter (a file was left out) falls back to the first table.
  const csvTable = report?.tables[tableIndex] ?? report?.tables[0];
  const csvName = csvTable
    ? `supportkit-${csvTable.id}${(report?.inputs.length ?? 0) > 1 ? `-${(csvTable.input ?? 0) + 1}` : ''}-${stamp}.csv`
    : '';
  const counts = report ? redactionCounts(report) : '';

  return (
    <div class="view report-view">
      <header class="view-header">
        <h1>{t.report.title}</h1>
        <p class="lede">{t.report.intro}</p>
      </header>

      <div class="report-layout">
        <form class="report-options" onSubmit={(e) => e.preventDefault()}>
          <fieldset>
            <legend>{t.report.include}</legend>
            {items.map((i) => (
              <label key={i.id} class="check">
                <input
                  name="report-1"
                  type="checkbox"
                  checked={included[i.id] !== false}
                  onChange={(e) =>
                    setIncluded({
                      ...included,
                      [i.id]: (e.currentTarget as HTMLInputElement).checked,
                    })
                  }
                />
                <span>{i.name}</span>
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>{t.report.redaction}</legend>
            <label>
              <span>{t.report.ip}</span>
              <select
                name="report-2"
                value={ip}
                onChange={(e) =>
                  setIp((e.currentTarget as HTMLSelectElement).value as RedactionOptions['ip'])
                }
              >
                {Object.entries(t.report.ipModes).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t.report.email}</span>
              <select
                name="report-3"
                value={email}
                onChange={(e) =>
                  setEmail(
                    (e.currentTarget as HTMLSelectElement).value as RedactionOptions['email'],
                  )
                }
              >
                {Object.entries(t.report.emailModes).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t.report.keepQuery}</span>
              <input
                name="report-4"
                value={keepQuery}
                placeholder={t.report.keepQueryHint}
                onInput={(e) => setKeepQuery((e.currentTarget as HTMLInputElement).value)}
              />
            </label>
            <label class="check">
              <input
                name="report-5"
                type="checkbox"
                checked={samples}
                onChange={(e) => setSamples((e.currentTarget as HTMLInputElement).checked)}
              />
              <span>{t.report.samples}</span>
            </label>
            <label>
              <span>{t.report.reportLanguage}</span>
              <select
                name="report-6"
                value={reportLocale}
                onChange={(e) =>
                  setReportLocale((e.currentTarget as HTMLSelectElement).value as Locale)
                }
              >
                <option value="en" lang="en">
                  English
                </option>
                <option value="sr" lang="sr-Latn">
                  Srpski
                </option>
              </select>
            </label>
          </fieldset>
          <p class="note">{t.report.notAnonymous}</p>
          {counts && (
            <p class="muted small">
              {t.report.redactedCounts}: {counts}
            </p>
          )}
        </form>

        <div class="report-output">
          {report && (
            <>
              <div class="toolbar">
                <span>{t.report.download}:</span>
                <button
                  type="button"
                  class="button"
                  onClick={() =>
                    download(
                      `supportkit-report-${stamp}.md`,
                      markdown,
                      'text/markdown;charset=utf-8',
                    )
                  }
                >
                  <Icon name="download" /> Markdown
                </button>
                <button
                  type="button"
                  class="button"
                  onClick={() =>
                    download(
                      `supportkit-report-${stamp}.html`,
                      renderHtml(report),
                      'text/html;charset=utf-8',
                    )
                  }
                >
                  <Icon name="download" /> HTML
                </button>
                <button
                  type="button"
                  class="button"
                  onClick={() =>
                    download(
                      `supportkit-report-${stamp}.json`,
                      renderJson(report),
                      'application/json',
                    )
                  }
                >
                  <Icon name="download" /> JSON
                </button>
                {report.tables.length > 0 && (
                  <span class="csv">
                    <label>
                      <span class="sr-only">{t.report.table}</span>
                      <select
                        name="report-7"
                        value={String(csvTable === report.tables[tableIndex] ? tableIndex : 0)}
                        onChange={(e) =>
                          setTableIndex(Number((e.currentTarget as HTMLSelectElement).value))
                        }
                      >
                        {report.tables.map((x, i) => (
                          <option key={i} value={String(i)}>
                            {x.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      class="button"
                      onClick={() =>
                        csvTable &&
                        download(
                          csvName,
                          renderCsv(csvTable, { bom: true }),
                          'text/csv;charset=utf-8',
                        )
                      }
                    >
                      <Icon name="download" /> CSV
                    </button>
                  </span>
                )}
              </div>
              <h2 class="h3">{t.report.preview}</h2>
              <pre class="preview" tabIndex={0} aria-label={t.report.preview}>
                {markdown}
              </pre>
            </>
          )}

          <section class="section prompt" aria-labelledby="prompt-h">
            <h2 id="prompt-h">{t.report.prompt}</h2>
            <div class="prompt-options">
              <label>
                <span>{t.report.scenario}</span>
                <select
                  name="report-8"
                  value={scenario}
                  onChange={(e) =>
                    setScenario((e.currentTarget as HTMLSelectElement).value as PromptScenario)
                  }
                >
                  {PROMPT_SCENARIOS.map((s) => (
                    <option key={s} value={s}>
                      {PROMPT_TEXTS[locale].scenarios[s].label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t.report.assistant}</span>
                <select
                  name="report-9"
                  value={assistant}
                  onChange={(e) =>
                    setAssistant((e.currentTarget as HTMLSelectElement).value as Assistant)
                  }
                >
                  {Object.entries(t.report.assistants).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label class="wide">
                <span>{t.report.context}</span>
                <textarea
                  name="report-10"
                  rows={2}
                  value={context}
                  placeholder={t.report.contextHint}
                  onInput={(e) => setContext((e.currentTarget as HTMLTextAreaElement).value)}
                />
              </label>
              <label class="wide">
                <span>{t.report.focus}</span>
                <input
                  name="report-11"
                  value={focus}
                  onInput={(e) => setFocus((e.currentTarget as HTMLInputElement).value)}
                />
              </label>
            </div>
            {prompt && (
              <>
                {prompt.flagged > 0 && <p class="note warn">{t.report.flagged(prompt.flagged)}</p>}
                {prompt.truncated && <p class="muted small">{t.report.truncated}</p>}
                <div class="toolbar">
                  <button
                    type="button"
                    class="button primary"
                    onClick={async () => {
                      await navigator.clipboard.writeText(prompt.text);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }}
                  >
                    <Icon name="copy" /> {copied ? t.report.copied : t.report.copy}
                  </button>
                  <span class="muted small">
                    {copied ? t.report.copied : t.report.chars(f.n(prompt.text.length))}
                  </span>
                  <span class="sr-only" role="status">
                    {copied ? t.report.copied : ''}
                  </span>
                </div>
                <pre class="preview" tabIndex={0} aria-label={t.report.prompt}>
                  {prompt.text}
                </pre>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
