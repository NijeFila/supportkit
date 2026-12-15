import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  detectFormat,
  InputError,
  openLog,
  type AccessRecord,
  type EventRecord,
} from '../src/index.js';

const combined = (i: number, extra = '') =>
  `198.51.100.${i % 250} - - [05/Mar/2024:10:${String(i % 60).padStart(2, '0')}:00 +0100] "GET /p/${i} HTTP/1.1" 200 ${i} "-" "Mozilla/5.0"${extra}`;

async function drain<R>(input: { records(): AsyncIterable<R[]> }): Promise<R[]> {
  const out: R[] = [];
  for await (const batch of input.records()) out.push(...batch);
  return out;
}

describe('detectFormat', () => {
  it('ranks formats by how many sample lines they parse', () => {
    const sample = Array.from({ length: 40 }, (_, i) => combined(i));
    const detection = detectFormat(sample);
    expect(detection.format.id).toBe('combined');
    expect(detection.ratio).toBe(1);
    expect(detection.candidates[0]).toMatchObject({ id: 'combined', ratio: 1 });
  });

  it('prefers the more specific format when both parse everything', () => {
    const sample = Array.from({ length: 10 }, (_, i) => combined(i, ' "203.0.113.1"'));
    expect(detectFormat(sample).format.id).toBe('nginx-main');
    const errors = [
      '2024/03/05 10:11:12 [error] 1#1: *1 open() "/x" failed (2: No such file or directory)',
    ];
    expect(detectFormat(errors).format.id).toBe('nginx-error');
  });

  it('reports an unsupported format with the closest candidate', () => {
    const sample = ['hello there', 'this is not a log', 'neither is this'];
    expect(() => detectFormat(sample)).toThrowError(InputError);
    try {
      detectFormat(sample);
    } catch (error) {
      expect((error as InputError).code).toBe('unsupported-format');
    }
  });
});

describe('openLog', () => {
  it('streams access records and counts invalid lines with samples', async () => {
    const lines = Array.from({ length: 5000 }, (_, i) => combined(i));
    lines.splice(100, 0, 'garbage line one');
    lines.splice(4000, 0, '');
    const input = await openLog(lines.join('\n'), { batchSize: 256 });
    expect(input.format.id).toBe('combined');
    const records = (await drain(input)) as AccessRecord[];
    expect(records).toHaveLength(5000);
    const coverage = input.coverage();
    expect(coverage).toMatchObject({
      kind: 'access',
      records: 5000,
      invalidLines: 1,
      blankLines: 1,
      lines: 5002,
      detected: true,
      formatId: 'combined',
    });
    expect(coverage.invalidSamples).toEqual([{ line: 101, text: 'garbage line one' }]);
    expect(coverage.fields.durationMs).toBe(0);
    expect(coverage.fields.userAgent).toBe(5000);
  });

  it('reads gzip-compressed logs', async () => {
    const gz = gzipSync(Array.from({ length: 300 }, (_, i) => combined(i)).join('\n'));
    const input = await openLog(gz);
    expect(await drain(input)).toHaveLength(300);
    expect(input.coverage().compression).toBe('gzip');
  });

  it('assembles multi-line entries across batch boundaries', async () => {
    const entries: string[] = [];
    for (let i = 0; i < 50; i++) {
      entries.push(
        `[05-Mar-2024 10:11:${String(i).padStart(2, '0')} UTC] PHP Fatal error:  Uncaught Exception: e${i} in /a.php:${i}`,
      );
      entries.push('Stack trace:', '#0 {main}', '  thrown in /a.php on line 1');
    }
    const input = await openLog(entries.join('\n'), { batchSize: 7 });
    const records = (await drain(input)) as EventRecord[];
    expect(records).toHaveLength(50);
    expect(records.every((r) => r.detail?.length === 3)).toBe(true);
    expect(input.coverage()).toMatchObject({
      kind: 'events',
      continuationLines: 150,
      invalidLines: 0,
    });
  });

  it('applies an assumed time zone to floating timestamps and records the assumption', async () => {
    const input = await openLog(
      '2024/07/01 12:00:00 [error] 1#1: *1 boom, client: 192.0.2.1, server: x',
      {
        timezone: 'Europe/Belgrade',
      },
    );
    const [record] = (await drain(input)) as EventRecord[];
    expect(record?.time).toEqual({
      ms: Date.UTC(2024, 6, 1, 10, 0, 0),
      zone: 'assumed',
      offset: 120,
    });
    expect(input.coverage().timeBasis).toMatchObject({
      kind: 'assumed',
      assumedZone: 'Europe/Belgrade',
    });
  });

  it('refuses an unknown time zone without reading the input', async () => {
    let pulled = 0;
    let cancelled = false;
    const source = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled++;
          controller.enqueue(new TextEncoder().encode(`${combined(pulled)}\n`));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    await expect(openLog(source, { timezone: 'Mars/Olympus_Mons' })).rejects.toThrow(/time zone/);
    expect(pulled === 0 || cancelled).toBe(true);
  });

  it('keeps floating timestamps floating without an assumption', async () => {
    const input = await openLog('2024/07/01 12:00:00 [error] 1#1: *1 boom');
    await drain(input);
    expect(input.coverage().timeBasis.kind).toBe('floating');
  });

  it('reports distinct offsets across a DST change', async () => {
    const text = [
      combined(1).replace('+0100', '+0100'),
      combined(2).replace('05/Mar', '05/Apr').replace('+0100', '+0200'),
    ].join('\n');
    const input = await openLog(text);
    await drain(input);
    expect(input.coverage().timeBasis.offsets).toEqual(['+01:00', '+02:00']);
  });

  it('honours an explicit format and refuses one that matches nothing', async () => {
    const lines = Array.from({ length: 20 }, (_, i) => combined(i)).join('\n');
    const input = await openLog(lines, { format: 'common' });
    expect(input.format.id).toBe('common');
    expect(input.coverage().detected).toBe(false);
    await expect(
      openLog('2024/07/01 12:00:00 [error] 1#1: x', { format: 'combined' }),
    ).rejects.toMatchObject({
      code: 'unsupported-format',
    });
  });

  it('accepts a custom log pattern', async () => {
    const input = await openLog('192.0.2.1 GET /x 503 0.250', {
      pattern: '$remote_addr $request_method $uri $status $request_time',
    });
    const [record] = (await drain(input)) as AccessRecord[];
    expect(record).toMatchObject({ status: 503, durationMs: 250 });
    expect(input.format.id).toBe('custom');
  });

  it('rejects empty input', async () => {
    await expect(openLog('')).rejects.toMatchObject({ code: 'empty-input' });
    await expect(openLog('\n\n')).rejects.toMatchObject({ code: 'empty-input' });
  });

  it('counts unmapped trailing fields', async () => {
    const input = await openLog(
      Array.from({ length: 5 }, (_, i) => combined(i, ' 0.123')).join('\n'),
    );
    await drain(input);
    expect(input.coverage()).toMatchObject({ unmappedTailLines: 5, unmappedTailSample: '0.123' });
  });
});
