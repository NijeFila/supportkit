import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained HTML file: scripts, styles, fonts and the analysis worker are all inlined,
// so the page works offline, from disk, and with a CSP that forbids every network request.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  oxc: {
    jsx: { runtime: 'automatic', importSource: 'preact' },
  },
  // A classic worker: module workers from blob: URLs are refused when the page is opened from
  // disk (file:// has an opaque origin), and opening the saved file offline must work.
  worker: { format: 'iife' },
  build: {
    target: 'es2022',
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    reportCompressedSize: false,
    sourcemap: false,
  },
  server: { port: 5178, strictPort: true },
  preview: { port: 5179, strictPort: true },
});
