import type { ReportFinding, Locale } from '@nijefila/supportkit-core';
import { evidenceDetail, formatter } from '@nijefila/supportkit-core';
import { strings } from '../i18n';
import { SeverityIcon } from './icons';

/**
 * Findings as one list. Each row shows what was observed; opening it shows possible causes,
 * checks and evidence, kept in separate labelled groups so a hypothesis never reads as a fact.
 */
export function Findings({
  findings,
  locale,
  severityLabels,
}: {
  findings: ReportFinding[];
  locale: Locale;
  severityLabels: Record<string, string>;
}) {
  const t = strings(locale).view;
  const f = formatter(locale);
  if (!findings.length) return <p class="muted">{t.noFindings}</p>;
  return (
    <ul class="findings">
      {findings.map((finding) => (
        <li key={finding.id + finding.title} class={`finding sev-${finding.severity}`}>
          <details open={finding.severity === 'critical'}>
            <summary>
              <SeverityIcon severity={finding.severity} />
              <span class="finding-severity">{severityLabels[finding.severity]}</span>
              <span class="finding-title">{finding.title}</span>
              <span class="finding-observed">{finding.observed}</span>
            </summary>
            <div class="finding-body">
              {finding.evidence.length > 0 && (
                <section>
                  <h4>{t.evidence}</h4>
                  <ul class="evidence">
                    {finding.evidence.map((e, i) => (
                      <li key={i}>
                        <code>{e.text}</code>
                        {e.status !== undefined && <span class="ev-meta">→ {e.status}</span>}
                        {e.count !== undefined && <span class="ev-meta">× {f.n(e.count)}</span>}
                        {e.detail && Object.keys(e.detail).length > 0 && (
                          <span class="ev-meta">{evidenceDetail(e.detail, locale)}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {finding.causes.length > 0 && (
                <section>
                  <h4>{t.causes}</h4>
                  <ul>
                    {finding.causes.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </section>
              )}
              {finding.checks.length > 0 && (
                <section>
                  <h4>{t.checks}</h4>
                  <ul>
                    {finding.checks.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </section>
              )}
              {finding.references.length > 0 && (
                <p class="muted small">
                  {t.references}:{' '}
                  {finding.references.map((r, i) => (
                    <span key={r}>
                      {i > 0 && ', '}
                      {/* Documentation links only; URLs from the input are never made clickable. */}
                      <a href={r} target="_blank" rel="noopener noreferrer">
                        {r.replace(/^https:\/\//, '')}
                      </a>
                    </span>
                  ))}
                </p>
              )}
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}
