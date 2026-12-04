#!/usr/bin/env node
// Copies the license files into a package directory before `npm pack`/`npm publish`, so every
// published package carries LICENSE and NOTICE without keeping duplicates in git.
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
for (const name of ['LICENSE', 'NOTICE']) copyFileSync(join(root, name), join(process.cwd(), name));
