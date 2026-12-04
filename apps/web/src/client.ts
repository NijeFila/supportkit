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
    if (message.type === 'progress') p.onProgress(message);
    else {
      this.pending.delete(message.id);
      if (message.type === 'done') p.resolve({ analysis: message.analysis, ms: message.ms });
      else p.reject(new AnalysisFailed(message.code, message.message, message.limit));
    }
  }

  analyze(
    source: AnalyzeSource,
    options: AnalyzeOptions,
    onProgress: (p: Progress) => void,
  ): { id: number; done: Promise<{ analysis: Analysis; ms: number }> } {
    const id = this.nextId++;
    const done = new Promise<{ analysis: Analysis; ms: number }>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
    });
    this.w.postMessage({ type: 'analyze', id, source, options } satisfies ToWorker);
    return { id, done };
  }

  cancel(id: number): void {
    this.worker?.postMessage({ type: 'cancel', id } satisfies ToWorker);
  }
}

export const client = new Client();
