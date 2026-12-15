import { InputError } from './errors.js';
import { RecordAssembler } from './formats/assembler.js';
import { detectFormat, resolveFormat, scoreFormat, type Detection } from './formats/detect.js';
import type { JsonFieldMapping } from './formats/json.js';
import type {
  AccessField,
  AccessFormat,
  AccessRecord,
  EventFormat,
  EventRecord,
} from './formats/types.js';
import {
  LineReader,
  type Compression,
  type LineReaderOptions,
  type TextEncodingName,
} from './io/line-reader.js';
import type { ByteSource } from './io/source.js';
import { resolveLimits } from './limits.js';
import {
  parseAssumedZone,
  resolveFloating,
  TimeBasisTracker,
  type AssumedZone,
  type TimeBasis,
} from './time/timestamp.js';

export interface OpenLogOptions extends LineReaderOptions {
  /** Built-in format id (`combined`, `nginx-error`, `json`, …). Detected when omitted. */
  format?: string;
  /** Apache LogFormat or nginx log_format for access logs that use a custom layout. */
  pattern?: string;
  /** Key paths for JSON logs, e.g. from `parseFieldMapping(['duration=timing:ms'])`. */
  mapping?: JsonFieldMapping;
  /** Restrict detection to access logs or to error/application logs. */
  kind?: 'access' | 'events';
  /** Zone to assume for timestamps the log writes without one. Never applied silently. */
  timezone?: string;
  /** Non-blank lines inspected for detection. */
  sampleLines?: number;
}

export interface Coverage {
  kind: 'access' | 'events';
  formatId: string;
  formatLabel: string;
  pattern?: string;
  /** False when the user chose the format. */
  detected: boolean;
  detectionRatio?: number;
  compression: Compression;
  encoding: TextEncodingName;
  bytesRead: number;
  bytesDecompressed: number;
  lines: number;
  records: number;
  blankLines: number;
  /** Comment lines and other lines a format skips on purpose. */
  skippedLines: number;
  /** Lines that could not be parsed. */
  invalidLines: number;
  /** Lines longer than `maxLineLength`, counted but not parsed. */
  oversizedLines: number;
  continuationLines: number;
  invalidUtf8: number;
  truncated?: string;
  /** First few unparseable lines. Raw log text: sanitize before sharing. */
  invalidSamples: { line: number; text: string }[];
  /** Lines with trailing fields the format does not describe. */
  unmappedTailLines: number;
  unmappedTailSample?: string;
  /** Requests whose request line was not HTTP (TLS handshakes on plain ports, scanners). */
  malformedRequests: number;
  /** How many records carried each field. */
  fields: Record<string, number>;
  timeBasis: TimeBasis;
  notes: string[];
}

interface InputBase {
  detection?: Detection;
  coverage(): Coverage;
}
export interface AccessInput extends InputBase {
  kind: 'access';
  format: AccessFormat;
  records(): AsyncGenerator<AccessRecord[], void, undefined>;
}
export interface EventInput extends InputBase {
  kind: 'events';
  format: EventFormat;
  records(): AsyncGenerator<EventRecord[], void, undefined>;
}
export type LogInput = AccessInput | EventInput;

const ACCESS_FIELDS: AccessField[] = [
  'time',
  'client',
  'user',
  'method',
  'target',
  'protocol',
  'status',
  'bytes',
  'referer',
  'userAgent',
  'host',
  'durationMs',
  'upstreamMs',
  'forwardedFor',
];

/**
 * Opens a log for streaming analysis: reads a sample, detects (or validates) the format, then
 * yields parsed records in batches while collecting coverage statistics.
 */
export async function openLog(source: ByteSource, options: OpenLogOptions = {}): Promise<LogInput> {
  const limits = resolveLimits(options.limits);
  // Checked before reading, so a mistyped zone does not leave the source half read and open.
  const assumed: AssumedZone | undefined = options.timezone
    ? parseAssumedZone(options.timezone)
    : undefined;
  const reader = new LineReader(source, options);
  const batches = reader.batches();
  const buffered: { lines: (string | null)[]; firstLine: number }[] = [];
  const sample: string[] = [];
  const wanted = options.sampleLines ?? 200;
  let exhausted = false;
  while (sample.length < wanted) {
    const next = await batches.next();
    if (next.done) {
      exhausted = true;
      break;
    }
    buffered.push(next.value);
    for (const line of next.value.lines) {
      if (line && line.trim() && sample.length < wanted) sample.push(line);
    }
  }
  if (sample.length === 0) {
    await batches.return(undefined);
    throw new InputError('empty-input', 'The input contains no log lines.');
  }

  const explicit = Boolean(options.format || options.pattern);
  let detection: Detection | undefined;
  let format;
  try {
    if (explicit) {
      format = resolveFormat(options, sample, options.mapping);
      const score = scoreFormat(format, sample);
      if (score.matched === 0 || score.ratio < 0.1) {
        throw new InputError(
          'unsupported-format',
          `The selected format "${format.label}" parsed ${score.matched} of the first ${score.considered} lines.`,
          format.id,
        );
      }
    } else {
      detection = detectFormat(sample, options);
      format = detection.format;
    }
  } catch (error) {
    await batches.return(undefined);
    throw error;
  }

  const timeBasis = new TimeBasisTracker(assumed?.label);
  const fields: Record<string, number> = {};
  const counts = {
    blank: 0,
    skipped: 0,
    invalid: 0,
    oversized: 0,
    tail: 0,
    malformed: 0,
    records: 0,
  };
  const invalidSamples: { line: number; text: string }[] = [];
  let tailSample: string | undefined;
  // Assigned only on the event-log path; coverage() above reads it for either kind.
  // eslint-disable-next-line prefer-const
  let assembler: RecordAssembler | undefined;

  async function* lineBatches() {
    yield* buffered;
    buffered.length = 0;
    if (!exhausted) yield* batches;
  }

  const coverage = (): Coverage => {
    const stats = reader.stats;
    const a = assembler?.stats;
    return {
      kind: format.kind,
      formatId: format.id,
      formatLabel: format.label,
      ...(format.kind === 'access' && format.pattern && format.id === 'custom'
        ? { pattern: format.pattern }
        : {}),
      detected: !explicit,
      ...(detection ? { detectionRatio: detection.ratio } : {}),
      compression: stats.compression,
      encoding: stats.encoding,
      bytesRead: stats.bytesIn,
      bytesDecompressed: stats.bytesOut,
      lines: stats.lines,
      records: a ? a.records : counts.records,
      blankLines: a ? a.blankLines : counts.blank,
      skippedLines: counts.skipped,
      invalidLines: a ? a.invalid : counts.invalid,
      oversizedLines: stats.oversizedLines,
      continuationLines: a?.continuationLines ?? 0,
      invalidUtf8: stats.invalidUtf8,
      ...(stats.truncated ? { truncated: stats.truncated } : {}),
      invalidSamples: a ? [...assembler!.invalidSamples] : [...invalidSamples],
      unmappedTailLines: counts.tail,
      ...(tailSample !== undefined ? { unmappedTailSample: tailSample } : {}),
      malformedRequests: counts.malformed,
      fields: { ...fields },
      timeBasis: timeBasis.summary(),
      notes: [...(format.notes ?? [])],
    };
  };

  if (format.kind === 'access') {
    const accessFormat = format;
    return {
      kind: 'access',
      format: accessFormat,
      ...(detection ? { detection } : {}),
      coverage,
      async *records() {
        for await (const batch of lineBatches()) {
          const out: AccessRecord[] = [];
          for (let i = 0; i < batch.lines.length; i++) {
            const line = batch.lines[i];
            if (line === null || line === undefined) continue;
            if (line.length === 0 || !line.trim()) {
              counts.blank++;
              continue;
            }
            if (line.charCodeAt(0) === 35) {
              counts.skipped++;
              continue;
            }
            const record = accessFormat.parse(line);
            if (!record) {
              counts.invalid++;
              if (invalidSamples.length < 5)
                invalidSamples.push({ line: batch.firstLine + i, text: line.slice(0, 300) });
              continue;
            }
            if (record.time && assumed) record.time = resolveFloating(record.time, assumed);
            timeBasis.add(record.time, record.zoneName);
            if (record.extra !== undefined) {
              counts.tail++;
              tailSample ??= record.extra.slice(0, 120);
              delete record.extra;
            }
            if (record.malformedRequest) counts.malformed++;
            for (const field of ACCESS_FIELDS) {
              if (record[field] !== undefined) fields[field] = (fields[field] ?? 0) + 1;
            }
            counts.records++;
            out.push(record);
          }
          if (out.length) yield out;
        }
        for (const field of accessFormat.fields) fields[field] ??= 0;
        for (const field of ['durationMs', 'host', 'referer', 'userAgent', 'bytes'])
          fields[field] ??= 0;
      },
    };
  }

  const eventFormat = format;
  assembler = new RecordAssembler(eventFormat, { maxRecordLines: limits.maxRecordLines });
  const finish = (record: EventRecord): EventRecord => {
    if (record.time && assumed) record.time = resolveFloating(record.time, assumed);
    timeBasis.add(record.time, record.zoneName);
    if (record.level !== 'unknown') fields.level = (fields.level ?? 0) + 1;
    if (record.file) fields.file = (fields.file ?? 0) + 1;
    if (record.client) fields.client = (fields.client ?? 0) + 1;
    return record;
  };
  return {
    kind: 'events',
    format: eventFormat,
    ...(detection ? { detection } : {}),
    coverage,
    async *records() {
      for await (const batch of lineBatches()) {
        const out: EventRecord[] = [];
        for (const line of batch.lines) {
          const done = assembler!.push(line);
          if (done) out.push(finish(done));
        }
        if (out.length) yield out;
      }
      const last = assembler!.flush();
      if (last) yield [finish(last)];
    },
  };
}
