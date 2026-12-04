# Benchmarks

These are measurements, not estimates. They come from `bench/run.mjs` (Node.js) and `bench/browser.mjs` (the browser app in Chromium), and the raw results are in [`bench/results/`](../bench/results/). Run them yourself:

```sh
pnpm install && pnpm build
node bench/run.mjs        # generates the inputs on first run (about 1 GB in bench/.data)
node bench/browser.mjs
```

## Environment

|         |                                                                                         |
| ------- | --------------------------------------------------------------------------------------- |
| Machine | Laptop, AMD Ryzen 7 6800H (8 cores, 16 threads), 31 GiB of memory as reported by the OS |
| OS      | Windows 11 (build 26300), x64                                                           |
| Node.js | 24.13.0                                                                                 |
| Browser | Chromium 159.0.8154.6 through Playwright 1.65.2                                         |
| Commit  | `efd4c12`                                                                               |
| Date    | 4 December 2026                                                                         |

## Inputs

All inputs are synthetic, generated with the seeded generators in `scripts/fixtures-lib.mjs`: a shop's access log in Combined Log Format (about 200 bytes per line, browsers, verified and spoofed crawlers, scanners, 4xx and 5xx), a PHP error log with multi-line stack traces, and a HAR file built by repeating a 15-request page load with distinct URLs. Crawler verification against the bundled IP-range snapshot is on for access logs, as it is by default.

## Command line and library (Node.js)

Each case runs three times, each time in a fresh process. The table shows the median time and the highest peak resident memory of the three runs. Throughput is decompressed bytes per second.

| Input                             | File size |         Records | Median time | Throughput | Peak memory (RSS) |
| --------------------------------- | --------: | --------------: | ----------: | ---------: | ----------------: |
| Access log, 1,000,000 lines       |  196.9 MB |       1,000,000 |      3.48 s |  56.5 MB/s |            200 MB |
| Access log, 1,000,000 lines, gzip |   13.9 MB |       1,000,000 |      4.16 s |  47.3 MB/s |            273 MB |
| Access log, 4,000,000 lines       |  787.6 MB |       4,000,000 |     13.63 s |  57.8 MB/s |            205 MB |
| PHP error log                     |   93.9 MB | 480,000 entries |      2.91 s |  32.3 MB/s |            144 MB |
| HAR file                          |   17.1 MB |  20,000 entries |      1.25 s |  13.6 MB/s |            321 MB |

Going from 1 million to 4 million lines (four times the data) took 3.9 times as long and 5 MB more memory. Logs are streamed, and memory is set by the table limits (paths, clients, user agents, error groups), not by the size of the file. A log with many more distinct paths or clients than this one uses more memory, up to the limits in [formats.md](formats.md#limits).

The gzip case needs about 70 MB more memory than the plain file. Decompression runs in JavaScript ([fflate](https://github.com/101arrowz/fflate)) rather than the runtime's `DecompressionStream`, because runtimes disagree on whether `DecompressionStream` reads past the first gzip member, and logs made of several members (`cat access.log.2.gz access.log.1.gz`) are common.

HAR files are the exception: a HAR is one JSON document, so it is parsed whole, and memory grows with its size. The default limit is 400 MB per HAR file.

## Browser app

The built `index.html` opened from disk in Chromium, the 1,000,000-line log (196.9 MB) picked through the file input. Time is as reported by the analysis worker, median of three runs, each in a fresh browser context.

| Input                       | Median time | Throughput | Longest main-thread task |
| --------------------------- | ----------: | ---------: | -----------------------: |
| Access log, 1,000,000 lines |      2.51 s |  78.4 MB/s |          none over 50 ms |

The browser was faster than Node.js on the same code. It runs a newer V8, and the gap was the same when Node.js read the file as a `Blob` or with larger read buffers. Parsing runs in a Web Worker, so the page stayed responsive: the Long Tasks API recorded no task of 50 ms or more on the main thread during the analysis. The end-to-end tests check the same thing on a 40 MB file, with a 250 ms ceiling.

## What these numbers do not cover

- Other machines, operating systems and Node.js versions. Expect a slower CPU to be proportionally slower.
- Logs much larger than 800 MB. The design streams without a size limit (32 GiB of decompressed input by default), and memory stayed flat between 200 MB and 800 MB, but only sizes up to 800 MB were measured.
- Firefox and Safari. The browser app uses only standard APIs (`Blob.stream()`, Web Workers), but only Chromium was measured.
- Phones. On devices that report 4 GB of memory or less, the app lowers its table and HAR limits; the throughput there was not measured.
