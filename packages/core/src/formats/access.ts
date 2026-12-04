import { compileAccessPattern } from './access-pattern.js';
import type { AccessFormat } from './types.js';

const COMBINED = '%h %l %u %t "%r" %>s %b "%{Referer}i" "%{User-Agent}i"';

/**
 * Built-in access-log formats. nginx's default `combined` is identical to Apache's, so one parser
 * covers both. Order matters only for display; detection ranks by match rate, then specificity.
 */
export const ACCESS_FORMATS: readonly AccessFormat[] = [
  compileAccessPattern(COMBINED, {
    id: 'combined',
    label: 'Combined Log Format (Apache, nginx)',
    allowTail: true,
    specificity: 20,
  }),
  compileAccessPattern(
    '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent "$http_referer" "$http_user_agent" "$http_x_forwarded_for"',
    {
      id: 'nginx-main',
      label: 'nginx "main" (combined + X-Forwarded-For)',
      allowTail: true,
      specificity: 21,
    },
  ),
  compileAccessPattern(`%v:%p ${COMBINED.replace('%b', '%O')}`, {
    id: 'vhost-combined',
    label: 'Apache vhost_combined',
    allowTail: true,
    specificity: 22,
  }),
  compileAccessPattern('%h %l %u %t "%r" %>s %b', {
    id: 'common',
    label: 'Common Log Format',
    allowTail: true,
    specificity: 10,
  }),
];

export function accessFormat(id: string): AccessFormat {
  const format = ACCESS_FORMATS.find((f) => f.id === id);
  if (!format) throw new RangeError(`Unknown access-log format: ${id}`);
  return format;
}
