import type { AccessFilter, Analysis, ErrorFilter, TimeWindow } from '@nijefila/supportkit-core';

export type InputKind = 'auto' | 'har';

export interface AnalyzeOptions {
  kind: InputKind;
  /** Format id from `FORMAT_IDS`, or undefined to detect. */
  format?: string;
  /** IANA zone or offset for logs without one. */
  timezone?: string;
  accessFilter?: AccessFilter;
  errorFilter?: ErrorFilter;
  windows?: TimeWindow[];
  constrained: boolean;
}

/** A file picked by the user, or a generated sample. Either way it never leaves the browser. */
export type AnalyzeSource =
  | { file: File }
  | { text: string; name: string }
  /**
   * A file the page reads for the worker. Safari cannot read files in a worker of a page opened
   * from disk, so there the page streams them. `head` holds the first bytes, for HAR detection.
   */
  | { stream: ReadableStream<Uint8Array>; name: string; size: number; head: string };

export type ToWorker =
  | { type: 'analyze'; id: number; source: AnalyzeSource; options: AnalyzeOptions }
  | { type: 'cancel'; id: number };

export type FromWorker =
  | { type: 'progress'; id: number; bytesRead: number; totalBytes?: number; lines: number }
  | { type: 'done'; id: number; analysis: Analysis; ms: number }
  | {
      type: 'error';
      id: number;
      /** `unreadable`: the worker could not read the file itself; the page streams it instead. */
      code: 'input' | 'limit' | 'cancelled' | 'unexpected' | 'unreadable';
      message: string;
      limit?: string;
    };
