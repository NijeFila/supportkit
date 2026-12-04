import {
  analyzeAccessInput,
  type AccessAnalysis,
  type AccessAnalysisOptions,
} from './access/analyze.js';
import {
  analyzeErrorInput,
  type ErrorAnalysis,
  type ErrorAnalysisOptions,
} from './errorlog/analyze.js';
import type { ByteSource } from './io/source.js';
import { openLog } from './pipeline.js';

export interface LogAnalysisOptions extends AccessAnalysisOptions {
  /** Applied when the log turns out to be an error or application log. */
  errorFilter?: ErrorAnalysisOptions['filter'];
}

/**
 * Detects whether the input is an access log or an error/application log and analyses it in the
 * same pass, so piped input does not have to be read twice.
 */
export async function analyzeLog(
  source: ByteSource,
  options: LogAnalysisOptions = {},
): Promise<AccessAnalysis | ErrorAnalysis> {
  const input = await openLog(source, options);
  if (input.kind === 'access') return analyzeAccessInput(input, options);
  const { filter: _accessFilter, errorFilter, ...rest } = options;
  return analyzeErrorInput(input, { ...rest, ...(errorFilter ? { filter: errorFilter } : {}) });
}
