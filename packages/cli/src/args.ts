import { parseArgs, type ParseArgsConfig } from 'node:util';

export const COMMANDS = [
  'logs',
  'errors',
  'crawlers',
  'har',
  'report',
  'prompt',
  'sanitize',
  'formats',
  'ranges',
  'verify-dns',
] as const;
export type Command = (typeof COMMANDS)[number];

export class UsageError extends Error {
  override readonly name = 'UsageError';
}

const OPTIONS = {
  format: { type: 'string', short: 'f' },
  output: { type: 'string', short: 'o' },
  force: { type: 'boolean' },
  lang: { type: 'string' },
  'input-format': { type: 'string' },
  'log-pattern': { type: 'string' },
  map: { type: 'string', multiple: true },
  timezone: { type: 'string' },
  since: { type: 'string' },
  until: { type: 'string' },
  status: { type: 'string', multiple: true },
  path: { type: 'string' },
  method: { type: 'string', multiple: true },
  host: { type: 'string', multiple: true },
  client: { type: 'string', multiple: true },
  crawler: { type: 'string', multiple: true },
  identity: { type: 'string', multiple: true },
  level: { type: 'string', multiple: true },
  'min-duration': { type: 'string' },
  split: { type: 'string' },
  window: { type: 'string', multiple: true },
  top: { type: 'string' },
  'group-ids': { type: 'boolean' },
  ip: { type: 'string' },
  email: { type: 'string' },
  'keep-query': { type: 'string', multiple: true },
  'include-samples': { type: 'boolean' },
  'keep-bodies': { type: 'boolean' },
  table: { type: 'string' },
  bom: { type: 'boolean' },
  ranges: { type: 'string' },
  'no-ranges': { type: 'boolean' },
  update: { type: 'boolean' },
  yes: { type: 'boolean' },
  'max-lookups': { type: 'string' },
  'max-line-length': { type: 'string' },
  'max-decompressed': { type: 'string' },
  'max-har-size': { type: 'string' },
  'fail-on': { type: 'string' },
  scenario: { type: 'string' },
  assistant: { type: 'string' },
  context: { type: 'string' },
  focus: { type: 'string' },
  title: { type: 'string' },
  progress: { type: 'boolean' },
  quiet: { type: 'boolean', short: 'q' },
  'no-color': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} satisfies ParseArgsConfig['options'];

export type Options = {
  [K in keyof typeof OPTIONS]?: (typeof OPTIONS)[K] extends { type: 'boolean' }
    ? boolean
    : (typeof OPTIONS)[K] extends { multiple: true }
      ? string[]
      : string;
};

export interface Parsed {
  command?: Command;
  files: string[];
  options: Options;
}

export function parse(argv: string[]): Parsed {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    }));
  } catch (error) {
    throw new UsageError((error as Error).message.replace(/^TypeError \[[A-Z_]+\]: /, ''));
  }
  const [first, ...rest] = positionals;
  if (first === undefined) return { files: [], options: values as Options };
  if (!(COMMANDS as readonly string[]).includes(first)) {
    throw new UsageError(
      `Unknown command "${first}". Run "supportkit --help" for the list of commands.`,
    );
  }
  return { command: first as Command, files: rest, options: values as Options };
}

/** `--status 5xx,404 --status 499` → ['5xx', '404', '499']. */
export function list(values: string[] | undefined): string[] | undefined {
  const out = values
    ?.flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean);
  return out?.length ? out : undefined;
}

export function positiveInt(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0)
    throw new UsageError(`--${name} must be a positive whole number.`);
  return n;
}

/** Accepts 200MB, 2GiB, 1.5G, or plain bytes. */
export function byteSize(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*(b|k|kb|kib|m|mb|mib|g|gb|gib|t|tb|tib)?$/i.exec(value.trim());
  if (!m) throw new UsageError(`--${name} must be a size such as 500MB or 2GB.`);
  const unit = (m[2] ?? 'b').toLowerCase()[0]!;
  const factor = { b: 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4 }[unit]!;
  return Math.round(Number(m[1]) * factor);
}

export function oneOf<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  name: string,
): T | undefined {
  if (value === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(value))
    throw new UsageError(`--${name} must be one of: ${allowed.join(', ')}.`);
  return value as T;
}

export const HELP = `SupportKit: local diagnostics for web-server logs, error logs, crawlers and HAR files.
Nothing is uploaded. Input files are never modified.

Usage: supportkit <command> [options] [file ...]

Commands
  logs <file>         Requests, status codes, paths, timing and findings from an access log
                      (error and application logs are handed to "errors")
  errors <file>       Group error-log entries and match them to documented diagnostic rules
  crawlers <file>     Crawler traffic, verified against operators' published IP ranges
  har <file>          Waterfall summary, failures, redirects and transfer issues from a HAR file
  report <file ...>   Redacted support report from access, error and HAR files together
  prompt <file ...>   Prompt for an AI assistant, built from the redacted report
  sanitize <file>     Write a redacted copy of a HAR file or log (requires --output or stdout)
  formats             List supported input formats
  ranges              Show the crawler IP-range datasets in use; --update fetches the official files
  verify-dns <file>   Check crawler addresses with forward-confirmed reverse DNS (sends DNS queries)

Input
  -                        Read standard input (also used when no file is given and input is piped)
  --input-format <id>      Use this format instead of detecting it (see "supportkit formats")
  --log-pattern <pattern>  Apache LogFormat or nginx log_format describing a custom access log
  --map <field=path[:unit]> JSON log field mapping, e.g. --map duration=timing.total:ms
  --timezone <zone>        Zone for timestamps without one: Europe/Belgrade, +01:00, UTC

Filters (times without a zone use the log's own clock, or --timezone when given)
  --since <time>  --until <time>   2024-03-05T10:00, 2024-03-05 10:00:00+01:00
  --status <spec>                  404, 5xx, 400-499 (repeatable, comma-separated)
  --path <pattern>                 /api/ (prefix), /api/*/orders (glob), checkout (substring)
  --method <m>  --host <h>  --level <level>
  --client <type>                  browser, crawler, tool, scanner, monitoring, unknown-bot, empty, other
  --crawler <id>  --identity <verified|mismatch|unverified>
  --min-duration <ms>

Comparison
  --split <time>                   Compare before and after a moment (a deploy, an incident)
  --window <from..to> (twice)      Compare two explicit windows

Output
  -f, --format <fmt>    text (terminal), json, markdown, html, csv. Default: text; markdown for report
  -o, --output <file>   Write to a file instead of standard output (refuses to overwrite the input)
  --force               Allow replacing an existing output file
  --lang <en|sr>        Language of reports and prompts (default en)
  --top <n>             Rows per table
  --table <id>          Table for CSV output: status-codes, top-paths, error-paths, crawlers, error-groups, har-requests
  --bom                 Start CSV with a byte-order mark (helps Excel with non-ASCII text)

Redaction (report, prompt, sanitize)
  --ip <mode>           pseudonymize (default), truncate, remove, keep
  --email <mode>        remove (default), mask, keep
  --keep-query <name>   Keep values of this query parameter (repeatable)
  --include-samples     Include redacted example entries for error groups
  --keep-bodies         sanitize: keep request/response bodies after text redaction

Prompt
  --scenario <id>       server-errors, slow-endpoint, after-deploy, crawler-access, failed-request, hosting-support
  --assistant <name>    claude, codex, generic (default)
  --context <text>      What you know (redacted and marked as unverified)
  --focus <path>        Path or URL to focus on

Crawler data
  --ranges <file>       Use IP-range datasets from this file
  --no-ranges           Do not verify crawler identities
  --update              ranges: download the official datasets into the local cache
  --yes                 verify-dns: confirm that DNS queries may be sent
  --max-lookups <n>     verify-dns: at most n addresses (default 50)

Limits
  --max-line-length <n>  --max-decompressed <size>  --max-har-size <size>

Other
  --fail-on <critical|warning>  Exit with status 5 when a finding of this severity or higher exists
  --progress  --quiet  --no-color  -h, --help  -v, --version

Exit status: 0 done, 1 unexpected error, 2 usage error, 3 input not supported or invalid,
4 resource limit reached, 5 --fail-on threshold met, 130 interrupted.
`;
