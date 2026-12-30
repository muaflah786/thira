/** Offset of `tz` from UTC, in ms, at the given instant. */
export function tzOffset(ts: number, tz: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(ts)
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ts / 1000) * 1000;
}
/** Wall-clock "YYYY-MM-DDTHH:mm" in `tz` → instant. Times skipped by DST move forward. */
export function zonedToUtc(local: string, tz: string): number {
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/.exec(local);
  if (!m) return NaN;
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  if (new Date(naive).getUTCDate() !== +m[3]) return NaN;
  const a = naive - tzOffset(naive - tzOffset(naive, tz), tz);
  if (utcToZoned(a, tz) === local.slice(0, 16).replace(' ', 'T')) return a;
  const b = naive - tzOffset(naive - 864e5, tz); // offset before the change: lands after the gap
  return b;
}
export function utcToZoned(ts: number, tz: string): string {
  return new Date(ts + tzOffset(ts, tz)).toISOString().slice(0, 16);
}
export const dayKey = (ts: number, tz = 'UTC') => utcToZoned(ts, tz).slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export interface Recurrence {
  every: 'day' | 'week' | 'month' | 'hours';
  interval: number;
  weekdays?: number[];
  until?: string;
}
/** Next occurrence strictly after `ts`, keeping the same wall-clock time in `tz`. */
export function nextOccurrence(ts: number, r: Recurrence, tz: string): number | null {
  const n = Math.max(1, Math.floor(r.interval || 1));
  let next: number;
  if (r.every === 'hours') next = ts + n * 36e5;
  else {
    const local = utcToZoned(ts, tz),
      time = local.slice(11),
      day = local.slice(0, 10);
    if (r.every === 'day') next = zonedToUtc(addDays(day, n) + 'T' + time, tz);
    else if (r.every === 'week') {
      const days = r.weekdays?.length ? r.weekdays : [new Date(day + 'T00:00:00Z').getUTCDay()];
      let d = day;
      for (let i = 0; ; i++) {
        d = addDays(d, 1);
        const wd = new Date(d + 'T00:00:00Z').getUTCDay();
        if (wd === 1 && n > 1) d = addDays(d, 7 * (n - 1));
        if (days.includes(new Date(d + 'T00:00:00Z').getUTCDay()) || i > 14) break;
      }
      next = zonedToUtc(d + 'T' + time, tz);
    } else {
      const [y, m, dd] = day.split('-').map(Number);
      const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
      next = zonedToUtc(new Date(Date.UTC(y, m - 1 + n, Math.min(dd, last))).toISOString().slice(0, 10) + 'T' + time, tz);
    }
  }
  if (r.until && dayKey(next, tz) > r.until) return null;
  return next;
}
/** Next free weekly queue slot after `from`. Slots are weekday (0 = Sunday) and minute of day in `tz`. */
export function nextSlot(slots: { weekday: number; minute: number }[], taken: Set<number>, from: number, tz: string): number | null {
  if (!slots.length) return null;
  const start = dayKey(from, tz);
  for (let i = 0; i < 366; i++) {
    const d = addDays(start, i),
      wd = new Date(d + 'T00:00:00Z').getUTCDay();
    for (const s of slots.filter((x) => x.weekday === wd).sort((a, b) => a.minute - b.minute)) {
      const t = zonedToUtc(`${d}T${String(Math.floor(s.minute / 60)).padStart(2, '0')}:${String(s.minute % 60).padStart(2, '0')}`, tz);
      if (t > from && !taken.has(t)) return t;
    }
  }
  return null;
}
