import { describe, expect, it } from 'vitest';
import {
  formatOffset,
  parseAssumedZone,
  parseClfTime,
  parseIsoLikeTime,
  parseNamedZoneTime,
  resolveFloating,
  TimeBasisTracker,
  wallClockToUtc,
} from '../src/index.js';

describe('timestamps', () => {
  it('keeps the explicit offset of Common Log Format times', () => {
    const t = parseClfTime('10/Oct/2000:13:55:36 -0700');
    expect(t).toEqual({ ms: Date.UTC(2000, 9, 10, 20, 55, 36), zone: 'offset', offset: -420 });
  });

  it('rejects impossible CLF dates', () => {
    expect(parseClfTime('31/Feb/2024:10:00:00 +0000')).toBeUndefined();
    expect(parseClfTime('10/Foo/2024:10:00:00 +0000')).toBeUndefined();
    expect(parseClfTime('10/Oct/2000:25:55:36 -0700')).toBeUndefined();
  });

  it('parses ISO-like times with and without zone information', () => {
    expect(parseIsoLikeTime('2024-03-05T10:11:12.345Z')).toEqual({
      ms: Date.UTC(2024, 2, 5, 10, 11, 12, 345),
      zone: 'offset',
      offset: 0,
    });
    expect(parseIsoLikeTime('2024-03-05 10:11:12,5+0130')).toEqual({
      ms: Date.UTC(2024, 2, 5, 8, 41, 12, 500),
      zone: 'offset',
      offset: 90,
    });
    // No zone: the wall-clock time is kept as recorded and marked floating, never treated as UTC.
    expect(parseIsoLikeTime('2024/03/05 10:11:12')).toEqual({
      ms: Date.UTC(2024, 2, 5, 10, 11, 12),
      zone: 'floating',
    });
  });

  it('converts IANA zone names with daylight saving time', () => {
    expect(parseNamedZoneTime(Date.UTC(2024, 0, 2, 13, 55, 36), 'Europe/Belgrade')).toEqual({
      ms: Date.UTC(2024, 0, 2, 12, 55, 36),
      zone: 'named',
      offset: 60,
    });
    expect(parseNamedZoneTime(Date.UTC(2024, 6, 15, 13, 55, 36), 'Europe/Belgrade')?.offset).toBe(
      120,
    );
    expect(parseNamedZoneTime(Date.UTC(2024, 6, 15, 13, 55, 36), 'UTC')?.offset).toBe(0);
  });

  it('converts wall-clock times next to daylight-saving transitions', () => {
    const at = (zone: string, wall: string) => {
      const { ms, offset } = wallClockToUtc(zone, Date.parse(`${wall}Z`));
      return { utc: new Date(ms).toISOString().slice(0, 16), offset };
    };
    // Belgrade springs forward from 02:00 to 03:00 local on 31 March 2024.
    expect(at('Europe/Belgrade', '2024-03-31T01:30')).toEqual({
      utc: '2024-03-31T00:30',
      offset: 60,
    });
    expect(at('Europe/Belgrade', '2024-03-31T03:30')).toEqual({
      utc: '2024-03-31T01:30',
      offset: 120,
    });
    // 02:30 never happened: read with the offset before the gap, which lands on 03:30 +02:00.
    expect(at('Europe/Belgrade', '2024-03-31T02:30')).toEqual({
      utc: '2024-03-31T01:30',
      offset: 120,
    });
    // 02:30 happened twice on 27 October 2024: the first occurrence is still on +02:00.
    expect(at('Europe/Belgrade', '2024-10-27T02:30')).toEqual({
      utc: '2024-10-27T00:30',
      offset: 120,
    });
    expect(at('Europe/Belgrade', '2024-10-27T03:30')).toEqual({
      utc: '2024-10-27T02:30',
      offset: 60,
    });
    expect(at('America/New_York', '2024-03-10T02:30')).toEqual({
      utc: '2024-03-10T07:30',
      offset: -240,
    });
    expect(at('America/New_York', '2024-11-03T01:30')).toEqual({
      utc: '2024-11-03T05:30',
      offset: -240,
    });
    // Lord Howe Island moves by 30 minutes.
    expect(at('Australia/Lord_Howe', '2024-10-06T01:45')).toEqual({
      utc: '2024-10-05T15:15',
      offset: 630,
    });
    expect(at('Australia/Lord_Howe', '2024-04-07T01:45')).toEqual({
      utc: '2024-04-06T14:45',
      offset: 660,
    });
  });

  it('leaves unknown zone names floating rather than guessing', () => {
    const wall = Date.UTC(2024, 0, 2, 13, 55, 36);
    expect(parseNamedZoneTime(wall, 'Mars/Olympus_Mons')).toEqual({ ms: wall, zone: 'floating' });
  });

  it('applies a user-assumed zone only to floating times', () => {
    const zone = parseAssumedZone('Europe/Belgrade');
    const floating = { ms: Date.UTC(2024, 6, 1, 12, 0, 0), zone: 'floating' as const };
    expect(resolveFloating(floating, zone)).toEqual({
      ms: Date.UTC(2024, 6, 1, 10, 0, 0),
      zone: 'assumed',
      offset: 120,
    });
    const fixed = parseAssumedZone('-05:00');
    expect(resolveFloating(floating, fixed)).toMatchObject({
      ms: Date.UTC(2024, 6, 1, 17, 0, 0),
      offset: -300,
    });
    const explicit = { ms: 1, zone: 'offset' as const, offset: 0 };
    expect(resolveFloating(explicit, zone)).toBe(explicit);
    expect(() => parseAssumedZone('Nowhere/Special')).toThrow(/time zone/);
  });

  it('formats offsets', () => {
    expect(formatOffset(0)).toBe('+00:00');
    expect(formatOffset(-420)).toBe('-07:00');
    expect(formatOffset(330)).toBe('+05:30');
  });

  it('summarizes the time basis of a dataset', () => {
    const tracker = new TimeBasisTracker();
    tracker.add({ ms: 0, zone: 'offset', offset: 60 });
    tracker.add({ ms: 0, zone: 'offset', offset: 120 });
    tracker.add({ ms: 0, zone: 'offset', offset: 60 });
    tracker.add(undefined);
    expect(tracker.summary()).toEqual({
      kind: 'explicit',
      withTime: 3,
      withoutTime: 1,
      floating: 0,
      assumed: 0,
      offsets: ['+01:00', '+02:00'],
      zoneNames: [],
    });
    tracker.add({ ms: 0, zone: 'floating' });
    expect(tracker.summary().kind).toBe('mixed');
  });
});
