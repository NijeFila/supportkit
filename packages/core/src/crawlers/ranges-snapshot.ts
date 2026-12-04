/**
 * The bundled snapshot of official crawler IP ranges. It is a separate entry point
 * (`@nijefila/supportkit-core/crawler-ranges`) so applications that do not verify crawlers, or
 * load the data lazily, do not pay for it in their main bundle.
 */
import { DATASETS, SNAPSHOT_CREATED_AT } from './data/datasets.js';
import { RangeIndex } from './ranges.js';

export { DATASETS as BUNDLED_DATASETS, SNAPSHOT_CREATED_AT };

let index: RangeIndex | undefined;

export function bundledRanges(): RangeIndex {
  index ??= RangeIndex.fromDatasets(DATASETS);
  return index;
}
