// The same seeded generators that produce the test fixtures, so the samples match what the
// tests check. They are plain functions with no Node APIs.
import { phpErrorLog, shopAccessLog, shopHar } from '../../../scripts/fixtures-lib.mjs';

export type SampleId = 'access' | 'errors' | 'har';

export function sample(id: SampleId): { name: string; text: string } {
  if (id === 'access')
    return {
      name: 'sample-shop-access.log',
      text: `${(shopAccessLog({ lines: 8000, diurnal: true }) as string[]).join('\n')}\n`,
    };
  if (id === 'errors')
    return { name: 'sample-php-error.log', text: `${(phpErrorLog() as string[]).join('\n')}\n` };
  return { name: 'sample-shop.har', text: JSON.stringify(shopHar(), null, 2) };
}
