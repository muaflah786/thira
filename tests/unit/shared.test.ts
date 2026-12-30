import { describe, expect, it } from 'vitest';
import { countText, PLATFORMS, validateTarget } from '../../shared/platforms';
import { nextOccurrence, nextSlot, utcToZoned, zonedToUtc } from '../../shared/time';
const iso = (n: number | null) => (n === null ? null : new Date(n).toISOString());
const errs = (p: string, t: string, m: any[] = [], o: any = {}) =>
  validateTarget(p, t, m, o)
    .filter((i) => i.level === 'error')
    .map((i) => i.message);
const img = (x: any = {}) => ({
    id: 'm',
    name: 'a.jpg',
    kind: 'image',
    mime: 'image/jpeg',
    size: 1e5,
    width: 1000,
    height: 1000,
    duration: null,
    ...x,
  }),
  vid = (x: any = {}) => ({ ...img(), name: 'v.mp4', kind: 'video', mime: 'video/mp4', duration: 20, ...x });
describe('time zones', () => {
  it('converts wall-clock time', () => {
    expect(iso(zonedToUtc('2027-01-15T10:00', 'Asia/Kolkata'))).toBe('2027-01-15T04:30:00.000Z');
    expect(utcToZoned(Date.parse('2027-01-15T04:30Z'), 'Asia/Kolkata')).toBe('2027-01-15T10:00');
  });
  it('moves times skipped by daylight saving forward', () =>
    expect(iso(zonedToUtc('2027-03-14T02:30', 'America/New_York'))).toBe('2027-03-14T07:30:00.000Z'));
  it('resolves repeated times', () =>
    expect(utcToZoned(zonedToUtc('2027-11-07T01:30', 'America/New_York'), 'America/New_York')).toBe('2027-11-07T01:30'));
  it('rejects impossible dates', () => {
    expect(zonedToUtc('2027-02-31T10:00', 'UTC')).toBeNaN();
    expect(zonedToUtc('nonsense', 'UTC')).toBeNaN();
  });
});
describe('recurrence', () => {
  const NY = 'America/New_York';
  it('keeps the local hour across a clock change', () =>
    expect(utcToZoned(nextOccurrence(zonedToUtc('2027-03-13T09:00', NY), { every: 'day', interval: 1 }, NY)!, NY)).toBe(
      '2027-03-14T09:00',
    ));
  it('follows weekdays', () =>
    expect(
      utcToZoned(nextOccurrence(zonedToUtc('2027-01-01T09:00', 'UTC'), { every: 'week', interval: 1, weekdays: [1, 5] }, 'UTC')!, 'UTC'),
    ).toBe('2027-01-04T09:00'));
  it('skips whole weeks', () =>
    expect(
      utcToZoned(nextOccurrence(zonedToUtc('2027-01-04T09:00', 'UTC'), { every: 'week', interval: 2, weekdays: [1] }, 'UTC')!, 'UTC'),
    ).toBe('2027-01-18T09:00'));
  it('clamps month ends', () =>
    expect(utcToZoned(nextOccurrence(zonedToUtc('2027-01-31T09:00', 'UTC'), { every: 'month', interval: 1 }, 'UTC')!, 'UTC')).toBe(
      '2027-02-28T09:00',
    ));
  it('stops at the end date', () =>
    expect(nextOccurrence(zonedToUtc('2027-01-01T09:00', 'UTC'), { every: 'day', interval: 1, until: '2027-01-01' }, 'UTC')).toBeNull());
  it('finds the next free queue slot', () => {
    const f = zonedToUtc('2027-01-04T09:30', 'UTC'),
      s = [
        { weekday: 1, minute: 540 },
        { weekday: 1, minute: 600 },
      ];
    expect(iso(nextSlot(s, new Set(), f, 'UTC'))).toBe('2027-01-04T10:00:00.000Z');
    expect(iso(nextSlot(s, new Set([zonedToUtc('2027-01-04T10:00', 'UTC')]), f, 'UTC'))).toBe('2027-01-11T09:00:00.000Z');
    expect(nextSlot([], new Set(), f, 'UTC')).toBeNull();
  });
});
describe('platform rules', () => {
  it('counts the way each network does', () => {
    expect(countText('👨‍👩‍👧 hi', 'grapheme')).toBe(4);
    expect(countText('see https://example.com/a/very/long/path', 'x')).toBe(27);
    expect(countText('日本', 'x')).toBe(4);
    expect(countText('👍🏽', 'x')).toBe(2);
  });
  it('blocks text that is too long', () => {
    expect(errs('bluesky', 'a'.repeat(301))[0]).toMatch(/1 characters over/);
    expect(errs('bluesky', 'a'.repeat(300))).toEqual([]);
  });
  it('requires media where the network does', () => {
    expect(errs('instagram', 'hi')).toHaveLength(1);
    expect(errs('youtube', 'd', [vid()], {})).toEqual(['Title is required.']);
    expect(errs('youtube', 'd', [vid()], { title: 'T' })).toEqual([]);
  });
  it('rejects unsupported media', () => {
    expect(errs('instagram', '', [img({ mime: 'image/png' })])[0]).toMatch(/JPEG/);
    expect(errs('bluesky', '', [img(), vid()])[0]).toMatch(/cannot be combined/);
    expect(errs('pinterest', 'x', [vid()], { board: 'b' }).length).toBeGreaterThan(0);
  });
  it('requires a TikTok audience to be chosen', () =>
    expect(errs('tiktok', 'x', [vid()], { privacy: '' })).toEqual(['Who can view is required.']));
  it('checks thread parts', () => expect(errs('bluesky', 'ok', [], { thread: ['b'.repeat(301)] })).toEqual(['Thread part 2 is too long.']));
  it('never accepts posts for analytics-only networks', () => expect(errs('twitch', 'x')[0]).toMatch(/cannot receive/));
  it('describes every network completely', () => {
    for (const p of PLATFORMS) {
      expect(p.setup.length, p.id).toBeGreaterThan(1);
      expect(Object.keys(p.caps)).toHaveLength(9);
      expect(p.note).toBeTruthy();
    }
  });
});
