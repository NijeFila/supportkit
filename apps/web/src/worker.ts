/// <reference lib="webworker" />
import {
  analyzeHar,
  analyzeLog,
  CONSTRAINED_LIMITS,
  DEFAULT_LIMITS,
  InputError,
  isAbortError,
  LimitExceededError,
  looksLikeHar,
  type Analysis,
} from '@nijefila/supportkit-core';
import { bundledRanges } from '@nijefila/supportkit-core/crawler-ranges';
import type { AnalyzeSource, FromWorker, ToWorker } from './protocol';

// All parsing happens here, off the main thread, so a 2 GB log never blocks scrolling or typing.
// The worker inherits the page's CSP (connect-src 'none'): it cannot send anything anywhere.

declare const self: DedicatedWorkerGlobalScope;

const running = new Map<number, AbortController>();
let ranges: ReturnType<typeof bundledRanges> | undefined;

function post(message: FromWorker): void {
  self.postMessage(message);
}

/** HAR files saved as .json are recognised by their first bytes. */
async function harContent(source: AnalyzeSource): Promise<boolean> {
  if ('file' in source) return looksLikeHar(await source.file.slice(0, 512).text());
  return looksLikeHar('stream' in source ? source.head : source.text.slice(0, 512));
}

function sourceInfo(source: AnalyzeSource) {
  if ('file' in source)
    return { bytes: source.file, name: source.file.name, totalBytes: source.file.size };
  if ('stream' in source)
    return { bytes: source.stream, name: source.name, totalBytes: source.size };
  return { bytes: source.text, name: source.name, totalBytes: undefined };
}

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === 'cancel') {
    running.get(message.id)?.abort();
    return;
  }
  const { id, source, options } = message;
  const controller = new AbortController();
  running.set(id, controller);
  const started = performance.now();
  const { bytes, name, totalBytes } = sourceInfo(source);
  const limits = options.constrained ? CONSTRAINED_LIMITS : DEFAULT_LIMITS;
  const common = {
    signal: controller.signal,
    limits,
    progressIntervalMs: 150,
    ...(totalBytes !== undefined ? { totalBytes } : {}),
    onProgress: (p: { bytesRead: number; lines: number }) =>
      post({
        type: 'progress',
        id,
        bytesRead: p.bytesRead,
        lines: p.lines,
        ...(totalBytes !== undefined ? { totalBytes } : {}),
      }),
  };
  try {
    let analysis: Analysis;
    const har =
      options.kind === 'har' ||
      /\.har(\.gz)?$/i.test(name) ||
      // A format the person chose wins over what the first bytes suggest, as in the CLI.
      (!options.format && (await harContent(source)));
    if (har) {
      analysis = await analyzeHar(bytes, common);
    } else {
      ranges ??= bundledRanges();
      analysis = await analyzeLog(bytes, {
        ...common,
        ranges,
        ...(options.format ? { format: options.format } : {}),
        ...(options.timezone ? { timezone: options.timezone } : {}),
        ...(options.accessFilter ? { filter: options.accessFilter } : {}),
        ...(options.errorFilter ? { errorFilter: options.errorFilter } : {}),
        ...(options.windows ? { windows: options.windows } : {}),
      });
    }
    post({ type: 'done', id, analysis, ms: Math.round(performance.now() - started) });
  } catch (error) {
    if (isAbortError(error)) post({ type: 'error', id, code: 'cancelled', message: 'Cancelled' });
    else if (error instanceof LimitExceededError)
      post({ type: 'error', id, code: 'limit', message: error.message, limit: error.limit });
    else if (error instanceof InputError)
      post({ type: 'error', id, code: 'input', message: error.message });
    else if ('file' in source && error instanceof DOMException && error.name === 'NotReadableError')
      post({ type: 'error', id, code: 'unreadable', message: error.message });
    else
      post({
        type: 'error',
        id,
        code: 'unexpected',
        message: error instanceof Error ? error.message : String(error),
      });
  } finally {
    running.delete(id);
  }
};
