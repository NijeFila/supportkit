import type { EventFormat, EventRecord } from './types.js';

export interface AssemblerStats {
  records: number;
  continuationLines: number;
  blankLines: number;
  oversizedLines: number;
  /** Lines that neither start an entry nor continue one. */
  invalid: number;
}

/**
 * Groups physical lines into log entries: a line the format can parse starts an entry, and
 * continuation lines (stack traces) attach to it up to `maxRecordLines`. An entry is emitted when
 * the next one starts, so at most one entry is held in memory.
 */
export class RecordAssembler {
  readonly stats: AssemblerStats = {
    records: 0,
    continuationLines: 0,
    blankLines: 0,
    oversizedLines: 0,
    invalid: 0,
  };
  private current: EventRecord | undefined;
  /** Line number of the first invalid line seen, with a short preview, for coverage reports. */
  readonly invalidSamples: { line: number; text: string }[] = [];
  private lineNumber = 0;

  constructor(
    private readonly format: EventFormat,
    private readonly options: { maxRecordLines: number; invalidSamples?: number },
  ) {}

  push(line: string | null): EventRecord | undefined {
    this.lineNumber++;
    if (line === null) {
      this.stats.oversizedLines++;
      return undefined;
    }
    if (line.trim() === '') {
      this.stats.blankLines++;
      return undefined;
    }
    const record = this.format.parse(line);
    if (record) {
      const done = this.current;
      this.current = record;
      this.stats.records++;
      return done;
    }
    if (this.current && (this.format.isContinuation?.(line) ?? false)) {
      this.stats.continuationLines++;
      const detail = (this.current.detail ??= []);
      if (detail.length < this.options.maxRecordLines) detail.push(line);
      else this.current.droppedLines = (this.current.droppedLines ?? 0) + 1;
      return undefined;
    }
    this.stats.invalid++;
    if (this.invalidSamples.length < (this.options.invalidSamples ?? 5)) {
      this.invalidSamples.push({ line: this.lineNumber, text: line.slice(0, 300) });
    }
    return undefined;
  }

  flush(): EventRecord | undefined {
    const done = this.current;
    this.current = undefined;
    return done;
  }
}
