import type { Analysis } from '@nijefila/supportkit-core';
import type { AnalyzeOptions, AnalyzeSource, FromWorker, ToWorker } from './protocol';
import AnalysisWorker from './worker?worker&inline';

export interface Progress {
  bytesRead: number;
  totalBytes?: number;
  lines: number;
}

export class AnalysisFailed extends Error {
  constructor(
    readonly code: 'input' | 'limit' | 'cancelled' | 'unexpected',
    message: string,
    readonly limit?: string,
  ) {
    super(message);
  }
}

interface Pending {
  resolve(result: { analysis: Analysis; ms: number }): void;
  reject(error: AnalysisFailed): void;
  onProgress(progress: Progress): void;
  /** The file, while the page may still stream it to a worker that cannot read it. */
  file?: File;
  options: AnalyzeOptions;
  cancelled?: boolean;
}

/** One worker for the page; analyses run one after another inside it, each cancellable. */
class Client {
  private worker?: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  private get w(): Worker {
    if (!this.worker) {
      this.worker = new AnalysisWorker();
      this.worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
      this.worker.onerror = (event) => {
        for (const [id, p] of this.pending) {
          p.reject(
            new AnalysisFailed('unexpected', event.message || 'The analysis worker stopped.'),
          );
          this.pending.delete(id);
        }
        this.worker = undefined;
      };
    }
    return this.worker;
  }

  private receive(message: FromWorker): void {
    const p = this.pending.get(message.id);
    if (!p) return;
    if (message.type === 'progress') {
      p.onProgress(message);
      return;
    }
    if (message.type === 'error' && message.code === 'unreadable' && p.file) {
      void this.stream(message.id, p, p.file);
      p.file = undefined;
      return;
    }
    this.pending.delete(message.id);
    if (message.type === 'done') p.resolve({ analysis: message.analysis, ms: message.ms });
    else {
      const code = message.code === 'unreadable' ? 'unexpected' : message.code;
      p.reject(new AnalysisFailed(code, message.message, message.limit));
    }
  }

  /** Reads the file on the page and hands the worker a stream of it. */
  private async stream(id: number, p: Pending, file: File): Promise<void> {
    try {
      const head = await file.slice(0, 512).text();
      if (p.cancelled) throw new AnalysisFailed('cancelled', 'Cancelled');
      const stream = file.stream();
      const source = { stream, name: file.name, size: file.size, head };
      this.w.postMessage({ type: 'analyze', id, source, options: p.options } satisfies ToWorker, [
        stream,
      ]);
    } catch (error) {
      this.pending.delete(id);
      p.reject(
        error instanceof AnalysisFailed
          ? error
          : new AnalysisFailed(
              'unexpected',
              error instanceof Error ? error.message : String(error),
            ),
      );
    }
  }

  analyze(
    source: AnalyzeSource,
    options: AnalyzeOptions,
    onProgress: (p: Progress) => void,
  ): { id: number; done: Promise<{ analysis: Analysis; ms: number }> } {
    const id = this.nextId++;
    const done = new Promise<{ analysis: Analysis; ms: number }>((resolve, reject) => {
      this.pending.set(id, {
        resolve,
        reject,
        onProgress,
        options,
        ...('file' in source ? { file: source.file } : {}),
      });
    });
    this.w.postMessage({ type: 'analyze', id, source, options } satisfies ToWorker);
    return { id, done };
  }

  cancel(id: number): void {
    const p = this.pending.get(id);
    if (p) p.cancelled = true;
    this.worker?.postMessage({ type: 'cancel', id } satisfies ToWorker);
  }
}

export const client = new Client();
