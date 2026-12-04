import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const core = (path: string) =>
  fileURLToPath(new URL(`./packages/core/src/${path}`, import.meta.url));

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  resolve: {
    // Tests run against the sources, so `pnpm test` does not depend on a prior build.
    alias: [
      {
        find: /^@nijefila\/supportkit-core\/crawler-ranges$/,
        replacement: core('crawlers/ranges-snapshot.ts'),
      },
      { find: /^@nijefila\/supportkit-core$/, replacement: core('index.ts') },
    ],
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/web/test/unit/**/*.test.{ts,tsx}'],
    environment: 'node',
    testTimeout: 20_000,
  },
});
