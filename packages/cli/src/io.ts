import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { UsageError } from './args.js';

export interface InputFile {
  /** What the user typed, or "stdin". */
  name: string;
  path?: string;
  size?: number;
  /** Opens a fresh stream; analysis commands that need two passes call it twice. */
  open(): Readable;
}

export function resolveInputs(files: string[], stdin: NodeJS.ReadStream): InputFile[] {
  const names = files.length ? files : stdin.isTTY ? [] : ['-'];
  if (!names.length) throw new UsageError('No input. Give a file name, or pipe data and use "-".');
  let stdinUsed = false;
  return names.map((name) => {
    if (name === '-') {
      if (stdinUsed) throw new UsageError('Standard input can only be read once.');
      stdinUsed = true;
      let consumed = false;
      return {
        name: 'stdin',
        open() {
          if (consumed)
            throw new UsageError('Standard input cannot be read twice; save it to a file first.');
          consumed = true;
          return stdin;
        },
      };
    }
    const path = resolve(name);
    if (!existsSync(path)) throw new UsageError(`File not found: ${name}`);
    const stat = statSync(path);
    if (!stat.isFile()) throw new UsageError(`Not a file: ${name}`);
    return {
      name,
      path,
      size: stat.size,
      open: () => createReadStream(path, { highWaterMark: 256 * 1024 }),
    };
  });
}

/**
 * Writes the result. Output never replaces an input file, and an existing file is only replaced
 * with --force, so a typo cannot destroy the original log.
 */
export async function writeOutput(
  text: string | Uint8Array,
  output: string | undefined,
  inputs: InputFile[],
  force: boolean,
  stdout: NodeJS.WriteStream,
): Promise<void> {
  if (!output || output === '-') {
    await new Promise<void>((done, fail) =>
      stdout.write(text, (error) => (error ? fail(error) : done())),
    );
    return;
  }
  const target = resolve(output);
  const real = existsSync(target) ? realpathSync(target) : target;
  for (const input of inputs) {
    if (input.path && realpathSync(input.path) === real) {
      throw new UsageError(
        'The output file is one of the input files. SupportKit never modifies its input; choose another name.',
      );
    }
  }
  const handle = await open(target, force ? 'w' : 'wx').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST')
      throw new UsageError(`${output} already exists. Use --force to replace it.`);
    throw error;
  });
  try {
    await handle.writeFile(text);
  } finally {
    await handle.close();
  }
}
