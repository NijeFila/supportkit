import { w3cFieldNames } from '../formats/w3c.js';
import type { Redactor } from './redactor.js';

/**
 * Redacts W3C extended log lines (IIS, CloudFront) column by column. Columns are named by the
 * `#Fields:` directives as they appear, so a restart with other fields is followed. A line that
 * does not match the current directive is redacted as free text.
 *
 * Columns that free text would miss: the user name (`cs-username`), the query string in its own
 * column (`cs-uri-query`), and request or response headers such as `cs(Cookie)`, which follow
 * the header rules used for HAR files.
 */
export function w3cLineSanitizer(redactor: Redactor): (line: string) => string {
  let names: string[] | undefined;
  return (line) => {
    if (line.startsWith('#')) {
      const fields = w3cFieldNames(line);
      if (!fields) return redactor.text(line);
      names = fields;
      return line;
    }
    const separator = line.includes('\t') ? '\t' : ' ';
    const values = (separator === '\t' ? line : line.trimEnd()).split(separator);
    if (!names || values.length !== names.length) return redactor.text(line);
    const current = names;
    return values
      .map((value, i) =>
        value === '-' || value === '' ? value : column(redactor, current[i]!, value),
      )
      .join(separator);
  };
}

function column(r: Redactor, name: string, value: string): string {
  switch (name) {
    case 'cs-username':
      r.note('user');
      return '[user]';
    case 'cs-uri-stem':
      return r.target(value);
    case 'cs-uri':
      return r.url(value);
    case 'cs-uri-query':
      return r.target(`?${value}`).slice(1);
    case 'x-forwarded-for':
      return r.header(name, value);
    default: {
      const header = /^(?:cs|sc|rs|sr)\((.+)\)$/.exec(name)?.[1];
      if (header === 'user-agent') return r.userAgent(value);
      return header ? r.header(header, value) : r.text(value);
    }
  }
}
