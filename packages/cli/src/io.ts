import {
  closeSync,
  createReadStream,
  existsSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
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

/** The first bytes of a file as text, for recognising its kind without reading it all. */
export function readHead(path: string, bytes = 512): string {
  const buffer = Buffer.alloc(bytes);
  const fd = openSync(path, 'r');
  try {
    return buffer.subarray(0, readSync(fd, buffer, 0, bytes, 0)).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** Device and inode identify a file whatever name, case or link reaches it. */
function sameFile(a: string, b: string): boolean {
  try {
    const x = statSync(a, { bigint: true });
    const y = statSync(b, { bigint: true });
    return x.dev === y.dev && x.ino === y.ino && x.ino !== 0n;
  } catch {
    return false;
  }
}

export interface Output {
  write(text: string | Uint8Array): Promise<void>;
  /** Completes the output; a file appears under its name only now. */
  finish(): Promise<void>;
  /** Discards a file that was being written. */
  abort(): Promise<void>;
}

/**
 * Opens where results go. Output never replaces an input file, and an existing file is only
 * replaced with --force, so a typo cannot destroy the original log. Files are written under a
 * temporary name and renamed when complete, so a failure leaves no partial file behind.
 */
export async function openOutput(
  output: string | undefined,
  inputs: InputFile[],
  force: boolean,
  stdout: NodeJS.WriteStream,
): Promise<Output> {
  if (!output || output === '-') {
    return {
      write: (text) =>
        new Promise<void>((done, fail) =>
          stdout.write(text, (error) => (error ? fail(error) : done())),
        ),
      finish: async () => undefined,
      abort: async () => undefined,
    };
  }
  const target = resolve(output);
  const exists = existsSync(target);
  if (exists) {
    const real = realpathSync.native(target);
    for (const input of inputs) {
      if (input.path && (realpathSync.native(input.path) === real || sameFile(input.path, target)))
        throw new UsageError(
          'The output file is one of the input files. SupportKit never modifies its input; choose another name.',
        );
    }
    if (!force) throw new UsageError(`${output} already exists. Use --force to replace it.`);
  }
  const temporary = `${target}.${process.pid}.tmp`;
  const handle = await open(temporary, 'wx');
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await handle.close();
  };
  return {
    write: async (text) => {
      if (typeof text === 'string') await handle.write(text);
      else await handle.write(text);
    },
    finish: async () => {
      await close();
      await rename(temporary, target);
    },
    abort: async () => {
      await close();
      await rm(temporary, { force: true });
    },
  };
}

/** Writes a complete result in one go (see `openOutput`). */
export async function writeOutput(
  text: string | Uint8Array,
  output: string | undefined,
  inputs: InputFile[],
  force: boolean,
  stdout: NodeJS.WriteStream,
): Promise<void> {
  const out = await openOutput(output, inputs, force, stdout);
  try {
    await out.write(text);
    await out.finish();
  } catch (error) {
    await out.abort();
    throw error;
  }
}
