import { InputError } from '../errors.js';
import { ACCESS_FORMATS } from './access.js';
import { compileAccessPattern } from './access-pattern.js';
import { EVENT_FORMATS } from './events.js';
import { jsonAccessFormat, jsonEventFormat, type JsonFieldMapping } from './json.js';
import type { LogFormat } from './types.js';
import { w3cAccessFormat } from './w3c.js';

export interface DetectionCandidate {
  id: string;
  label: string;
  kind: 'access' | 'events';
  /** Share of considered sample lines the format parsed. */
  ratio: number;
  matched: number;
  considered: number;
}

export interface Detection {
  format: LogFormat;
  ratio: number;
  sampleLines: number;
  candidates: DetectionCandidate[];
}

/** Below this share of parsed sample lines a format is not accepted. */
export const MIN_DETECTION_RATIO = 0.6;

export function scoreFormat(format: LogFormat, lines: readonly string[]): DetectionCandidate {
  let matched = 0;
  let considered = 0;
  if (format.kind === 'access') {
    for (const line of lines) {
      if (!line.trim() || line.startsWith('#')) continue;
      considered++;
      if (format.parse(line)) matched++;
    }
  } else {
    // Continuation lines (stack traces) neither help nor hurt, but only after an entry started.
    let started = false;
    for (const line of lines) {
      if (!line.trim()) continue;
      if (format.parse(line)) {
        matched++;
        considered++;
        started = true;
      } else if (!(started && format.isContinuation?.(line))) {
        considered++;
      }
    }
  }
  return {
    id: format.id,
    label: format.label,
    kind: format.kind,
    matched,
    considered,
    ratio: considered ? matched / considered : 0,
  };
}

export interface DetectOptions {
  mapping?: JsonFieldMapping;
  /** Only consider formats of this kind. */
  kind?: 'access' | 'events';
}

function candidates(sample: readonly string[], options: DetectOptions): LogFormat[] {
  const formats: LogFormat[] = [...ACCESS_FORMATS, ...EVENT_FORMATS];
  const looksJson = sample.some((line) => line.trimStart().startsWith('{'));
  if (looksJson) {
    const access = jsonAccessFormat(sample, options.mapping);
    if (access) formats.push(access);
    else {
      const events = jsonEventFormat(sample, options.mapping);
      if (events) formats.push(events);
    }
  }
  if (sample.some((line) => line.startsWith('#'))) {
    const w3c = w3cAccessFormat(sample);
    if (w3c) formats.push(w3c);
  }
  return options.kind ? formats.filter((f) => f.kind === options.kind) : formats;
}

/**
 * Picks the format that parses the largest share of `sample`. When two formats parse nearly the
 * same share, the more specific one wins (nginx "main" over plain combined, nginx error log over a
 * generic timestamped log).
 */
export function detectFormat(sample: readonly string[], options: DetectOptions = {}): Detection {
  const formats = candidates(sample, options);
  const scored = formats.map((format) => ({ format, score: scoreFormat(format, sample) }));
  const rank = (s: (typeof scored)[number]) => s.score.ratio + s.format.specificity * 0.0005;
  scored.sort((a, b) => rank(b) - rank(a));
  const best = scored[0];
  const sampleLines = sample.filter((l) => l.trim()).length;
  if (!best || best.score.matched === 0 || best.score.ratio < MIN_DETECTION_RATIO) {
    const hint =
      best && best.score.matched > 0
        ? ` Closest match: ${best.format.label} (${Math.round(best.score.ratio * 100)}% of sample lines).`
        : '';
    throw new InputError(
      'unsupported-format',
      `The log format was not recognised.${hint} Choose a format explicitly or describe it with a LogFormat / log_format pattern.`,
      best?.format.id,
    );
  }
  return {
    format: best.format,
    ratio: best.score.ratio,
    sampleLines,
    candidates: scored.filter((s) => s.score.matched > 0).map((s) => s.score),
  };
}

export const FORMAT_IDS = [
  ...ACCESS_FORMATS.map((f) => f.id),
  ...EVENT_FORMATS.map((f) => f.id),
  'json',
  'json-access',
  'json-events',
  'w3c',
] as const;

/** Resolves a format chosen by the user: a built-in id, a JSON variant, or a custom pattern. */
export function resolveFormat(
  spec: { format?: string; pattern?: string },
  sample: readonly string[],
  mapping?: JsonFieldMapping,
): LogFormat {
  if (spec.pattern) return compileAccessPattern(spec.pattern);
  const id = spec.format ?? '';
  const builtIn = [...ACCESS_FORMATS, ...EVENT_FORMATS].find((f) => f.id === id);
  if (builtIn) return builtIn;
  if (id === 'json' || id === 'json-access' || id === 'json-events') {
    const format =
      id === 'json-events'
        ? jsonEventFormat(sample, mapping)
        : (jsonAccessFormat(sample, mapping) ??
          (id === 'json' ? jsonEventFormat(sample, mapping) : undefined));
    if (!format) {
      throw new InputError(
        'unsupported-format',
        `The sample does not look like a ${id === 'json-events' ? 'JSON application' : 'JSON'} log.`,
        id,
      );
    }
    return format;
  }
  if (id === 'w3c' || id.startsWith('w3c:')) {
    const format = w3cAccessFormat(sample);
    if (!format)
      throw new InputError(
        'unsupported-format',
        'The sample has no #Fields line, which W3C extended logs (IIS, CloudFront) start with.',
        id,
      );
    return format;
  }
  throw new InputError(
    'invalid-option',
    `Unknown format "${id}". Known formats: ${FORMAT_IDS.join(', ')}.`,
    id,
  );
}
