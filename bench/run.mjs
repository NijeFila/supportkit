#!/usr/bin/env node
// Measures the core library on generated inputs and writes bench/results/<date>.json plus a
// Markdown table. Every figure in docs/benchmarks.md comes from a run of this script.
//
//   pnpm build && node bench/run.mjs            # 1M and 4M line access logs, gzip, errors, HARs
//   node bench/run.mjs --quick                  # 200k lines, for a smoke run
//
// Each case runs in a fresh child process so peak memory is measured per case, not per script.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  statSync,
  writeFileSync,
  createWriteStream,
} from 'node:fs';
import { cpus, platform, release, totalmem, arch } from 'node:os';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'bench', '.data');
const quick = process.argv.includes('--quick');

if (process.argv[2] === '--case') {
  await runCase(process.argv[3], process.argv[4]);
} else {
  await main();
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  const sizes = quick ? [200_000] : [1_000_000, 4_000_000];
  const cases = [];
  for (const lines of sizes) {
    const file = await ensureAccessLog(lines);
    cases.push({ name: `access log, ${fmt(lines)} lines`, kind: 'access', file });
    if (lines === sizes[0]) {
      const gz = await ensureGzip(file);
      cases.push({ name: `access log, ${fmt(lines)} lines, gzip`, kind: 'access', file: gz });
    }
  }
  cases.push({
    name: 'PHP error log',
    kind: 'errors',
    file: await ensureErrorLog(quick ? 50 : 400),
  });
  cases.push({ name: 'HAR file', kind: 'har', file: await ensureHar(quick ? 2000 : 20_000) });
  if (!quick) cases.push({ name: 'HAR file', kind: 'har', file: await ensureHar(200_000) });

  const results = [];
  for (const c of cases) {
    const runs = [];
    for (let i = 0; i < (quick ? 1 : 3); i++) {
      const child = spawnSync(
        process.execPath,
        ['--expose-gc', fileURLToPath(import.meta.url), '--case', c.kind, c.file],
        { encoding: 'utf8', maxBuffer: 1 << 24 },
      );
      if (child.status !== 0) throw new Error(`${c.name} failed:\n${child.stderr}`);
      runs.push(JSON.parse(child.stdout.trim().split('\n').at(-1)));
    }
    runs.sort((a, b) => a.ms - b.ms);
    const median = runs[Math.floor(runs.length / 2)];
    const bytes = statSync(c.file).size;
    const row = {
      case:
        c.kind === 'access'
          ? c.name
          : `${c.name}, ${fmt(median.records)} ${c.kind === 'har' ? 'entries' : 'entries'}`,
      fileBytes: bytes,
      records: median.records,
      medianMs: median.ms,
      runsMs: runs.map((r) => r.ms),
      mbPerSecond: Math.round((median.bytesProcessed / 1024 ** 2 / (median.ms / 1000)) * 10) / 10,
      recordsPerSecond: Math.round(median.records / (median.ms / 1000)),
      peakRssMb: Math.max(...runs.map((r) => r.peakRssMb)),
    };
    results.push(row);
    console.log(
      `${row.case.padEnd(36)} ${String(row.medianMs).padStart(7)} ms  ${String(row.mbPerSecond).padStart(6)} MB/s  peak RSS ${row.peakRssMb} MB`,
    );
  }

  const environment = {
    date: new Date().toISOString(),
    node: process.version,
    os: `${platform()} ${release()} ${arch()}`,
    cpu: cpus()[0]?.model.trim(),
    cores: cpus().length,
    memoryGb: Math.round(totalmem() / 1024 ** 3),
    commit: tryGit(),
  };
  const out = join(ROOT, 'bench', 'results');
  mkdirSync(out, { recursive: true });
  const stamp = environment.date.slice(0, 10);
  writeFileSync(
    join(out, `${stamp}${quick ? '-quick' : ''}.json`),
    `${JSON.stringify({ environment, results }, null, 2)}\n`,
  );
  const table = [
    '| Input | File size | Records | Median time | Throughput | Peak RSS |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...results.map(
      (r) =>
        `| ${r.case} | ${mb(r.fileBytes)} | ${fmt(r.records)} | ${(r.medianMs / 1000).toFixed(2)} s | ${r.mbPerSecond} MB/s | ${r.peakRssMb} MB |`,
    ),
  ].join('\n');
  writeFileSync(
    join(out, `${stamp}${quick ? '-quick' : ''}.md`),
    `${table}\n\n${Object.entries(environment)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join('\n')}\n`,
  );
  console.log(`\n${table}`);
}

/** One measured analysis in this process; prints a JSON line for the parent. */
async function runCase(kind, file) {
  const core = await import('../packages/core/dist/index.js');
  const { bundledRanges } = await import('../packages/core/dist/crawlers/ranges-snapshot.js');
  let peak = process.memoryUsage().rss;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 20);
  const ranges = bundledRanges();
  const start = performance.now();
  let records;
  let bytesProcessed;
  if (kind === 'har') {
    const analysis = await core.analyzeHar(createReadStream(file));
    records = analysis.summary.requests;
    bytesProcessed = statSync(file).size;
  } else {
    const analysis =
      kind === 'access'
        ? await core.analyzeAccessLog(createReadStream(file), { ranges })
        : await core.analyzeErrorLog(createReadStream(file));
    records = analysis.coverage.records;
    // Throughput is counted on decompressed bytes, the work the parser actually does.
    bytesProcessed = analysis.coverage.bytesDecompressed || analysis.coverage.bytesRead;
  }
  const ms = Math.round(performance.now() - start);
  clearInterval(timer);
  peak = Math.max(peak, process.memoryUsage().rss);
  console.log(
    JSON.stringify({ ms, records, bytesProcessed, peakRssMb: Math.round(peak / 1024 ** 2) }),
  );
}

async function ensureAccessLog(lines) {
  const file = join(DATA, `access-${lines}.log`);
  if (!existsSync(file))
    execFileSync(
      process.execPath,
      [join(ROOT, 'scripts', 'generate-fixtures.mjs'), '--bench', String(lines)],
      { stdio: 'inherit' },
    );
  return file;
}

async function ensureGzip(file) {
  const gz = `${file}.gz`;
  if (!existsSync(gz))
    await pipeline(createReadStream(file), createGzip({ level: 6 }), createWriteStream(gz));
  return gz;
}

async function ensureErrorLog(copies) {
  const file = join(DATA, `php-error-${copies}.log`);
  if (!existsSync(file)) {
    const { phpErrorLog } = await import('../scripts/fixtures-lib.mjs');
    const out = createWriteStream(file);
    for (let i = 0; i < copies; i++) out.write(`${phpErrorLog(1000 + i).join('\n')}\n`);
    await new Promise((resolve) => out.end(resolve));
  }
  return file;
}

async function ensureHar(entries) {
  const file = join(DATA, `har-${entries}.har`);
  if (!existsSync(file)) {
    const { shopHar } = await import('../scripts/fixtures-lib.mjs');
    const base = shopHar();
    const list = [];
    for (let i = 0; list.length < entries; i++) {
      for (const e of base.log.entries) {
        const shifted = {
          ...e,
          startedDateTime: new Date(Date.parse(e.startedDateTime) + i * 6000).toISOString(),
        };
        shifted.request = {
          ...e.request,
          url: `${e.request.url}${e.request.url.includes('?') ? '&' : '?'}n=${i}`,
        };
        list.push(shifted);
        if (list.length >= entries) break;
      }
    }
    writeFileSync(file, JSON.stringify({ log: { ...base.log, entries: list } }));
  }
  return file;
}

function tryGit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
    }).trim();
  } catch {
    return undefined;
  }
}

function fmt(n) {
  return n.toLocaleString('en');
}

function mb(bytes) {
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
