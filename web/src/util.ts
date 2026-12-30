import { createContext, useContext } from 'react';
import { utcToZoned } from '../../shared/time';
export interface Workspace {
  id: string;
  name: string;
  timezone: string;
  settings: any;
  role: string;
  permissions: string[];
  account_ids: string[] | null;
}
export interface Session {
  user: { id: string; name: string; email: string };
  workspaces: Workspace[];
  ws: Workspace;
  can: (p: string) => boolean;
  reload: () => Promise<void>;
}
export const SessionCtx = createContext<Session>(null as any);
export const useSession = () => useContext(SessionCtx);
export const NA = '—';
export const num = (n: number | null | undefined) => (n === null || n === undefined ? NA : n.toLocaleString());
export const short = (n: number | null | undefined) =>
  n === null || n === undefined
    ? NA
    : Math.abs(n) < 10000
      ? n.toLocaleString()
      : Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const signed = (n: number | null | undefined) => (n === null || n === undefined ? NA : (n > 0 ? '+' : '') + n.toLocaleString());
export const bytes = (n: number) =>
  n > 1073741824
    ? (n / 1073741824).toFixed(2) + ' GB'
    : n > 1048576
      ? (n / 1048576).toFixed(1) + ' MB'
      : Math.max(1, Math.round(n / 1024)) + ' KB';
export const secs = (n: number | null) => (n ? `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, '0')}` : '');
export const fmt = (
  ts: number | null | undefined,
  tz: string,
  o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' },
) => (ts ? new Intl.DateTimeFormat(undefined, { timeZone: tz, ...o }).format(ts) : NA);
export const timeOf = (ts: number, tz: string) => fmt(ts, tz, { hour: 'numeric', minute: '2-digit' });
export const dayLabel = (day: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o }).format(Date.parse(day + 'T00:00Z'));
export const localInput = (ts: number, tz: string) => utcToZoned(ts, tz);
export function ago(ts: number | null | undefined) {
  if (!ts) return 'never';
  const s = (Date.now() - ts) / 1000,
    f = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (Math.abs(s) < 60) return 'just now';
  if (Math.abs(s) < 3600) return f.format(-Math.round(s / 60), 'minute');
  if (Math.abs(s) < 86400) return f.format(-Math.round(s / 3600), 'hour');
  return f.format(-Math.round(s / 86400), 'day');
}
export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');
export function download(name: string, data: Blob | string, type = 'text/plain') {
  const u = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data),
    a = document.createElement('a');
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}
export const zones = (): string[] => {
  try {
    const z = (Intl as any).supportedValuesOf('timeZone');
    return z.includes('UTC') ? z : ['UTC', ...z];
  } catch {
    return ['UTC'];
  }
};
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const FORMAT: Record<string, string> = {
  text: 'Text',
  image: 'Image',
  video: 'Video',
  link: 'Link',
  short: 'Short',
  reel: 'Reel',
  carousel: 'Carousel',
  story: 'Story',
  other: 'Other',
};
