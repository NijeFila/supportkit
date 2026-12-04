import type { Limits } from './limits.js';

export type InputErrorCode =
  | 'unsupported-compression'
  | 'unsupported-format'
  | 'empty-input'
  | 'invalid-har'
  | 'invalid-pattern'
  | 'invalid-option';

/** The input cannot be analyzed as requested. Distinct from individual malformed records. */
export class InputError extends Error {
  override readonly name = 'InputError';
  constructor(
    readonly code: InputErrorCode,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

/** A configured resource limit stopped the analysis. */
export class LimitExceededError extends Error {
  override readonly name = 'LimitExceededError';
  constructor(
    readonly limit: keyof Limits,
    readonly value: number,
    message: string,
  ) {
    super(message);
  }
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  const reason: unknown = signal.reason;
  if (reason instanceof Error && reason.name === 'AbortError') throw reason;
  throw new DOMException('The analysis was cancelled.', 'AbortError');
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}
