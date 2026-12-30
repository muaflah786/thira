import type { Env } from '../lib';
export type ErrKind = 'auth' | 'rate' | 'transient' | 'invalid';
export class ProviderError extends Error {
  constructor(
    public kind: ErrKind,
    message: string,
    public retryAfter?: number,
  ) {
    super(message);
  }
}
export interface MediaRow {
  id: string;
  name: string;
  kind: 'image' | 'video';
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  alt: string;
}
export interface Ctx {
  env: Env;
  base: string;
  account: { id: string; remote_id: string; username: string | null; workspace_id: string };
  creds: any;
  meta: any;
}
export interface PubCtx extends Ctx {
  targetId: string;
  text: string;
  media: MediaRow[];
  options: any;
  state: any;
  /** Persist progress so a restart resumes instead of repeating work. */
  save(): Promise<void>;
  /** Call immediately before the request that makes a post public. */
  commit(): Promise<void>;
  read(m: MediaRow, start?: number, end?: number): Promise<ReadableStream>;
  bytes(m: MediaRow): Promise<ArrayBuffer>;
  url(m: MediaRow): Promise<string>;
  mediaById(id: string): Promise<MediaRow | null>;
  log(m: string): Promise<void>;
}
export type PubResult = { done: { id: string; url?: string } } | { wait: number };
export interface Profile {
  remoteId: string;
  name: string;
  username?: string;
  avatar?: string;
  type?: string;
  creds: any;
  meta?: any;
  expiresAt?: number;
  scopes?: string[];
}
export interface Metrics {
  followers?: number | null;
  following?: number | null;
  posts?: number | null;
  reach?: number | null;
  impressions?: number | null;
  views?: number | null;
  profile_visits?: number | null;
  link_clicks?: number | null;
}
export interface RemotePost {
  id: string;
  text: string;
  url?: string;
  format: string;
  thumb?: string;
  at: number;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  saves?: number | null;
  views?: number | null;
  reach?: number | null;
  impressions?: number | null;
  watch?: number | null;
}
export interface InboxItem {
  id: string;
  thread: string;
  kind: 'comment' | 'mention' | 'reply' | 'review';
  author: string;
  handle?: string;
  avatar?: string;
  text: string;
  at: number;
  url?: string;
  context?: string;
  mine?: boolean;
  ref: any;
}
export interface App {
  clientId: string;
  secret: string;
  extra: any;
}
export interface Provider {
  connect?(env: Env, f: Record<string, string>): Promise<Profile>;
  oauth?: {
    url: string;
    token: string;
    scopes: string[];
    pkce?: boolean;
    clientKey?: string;
    basic?: boolean;
    sep?: string;
    params?: Record<string, string>;
    configId?: boolean;
    profiles(env: Env, token: any, app: App): Promise<Profile[]>;
  };
  refresh?(env: Env, app: App | null, creds: any): Promise<{ creds: any; expiresAt?: number }>;
  publish?(c: PubCtx): Promise<PubResult>;
  metrics?(c: Ctx): Promise<Metrics>;
  posts?(c: Ctx): Promise<RemotePost[]>;
  inbox?(c: Ctx): Promise<InboxItem[]>;
  reply?(c: Ctx, ref: any, text: string): Promise<{ id: string }>;
  /** Public profile lookup. `c` is a connected account when the network needs one. */
  competitor?(
    env: Env,
    handle: string,
    c: Ctx | null,
  ): Promise<{ id: string; name: string; avatar?: string; url: string; metrics: Metrics; posts: RemotePost[] }>;
  competitorNeedsAccount?: boolean;
}
/** Test hook: API_BASES redirects API hosts to a local protocol double. Unset in production. */
export function host(env: Env, url: string) {
  if (!env.API_BASES || env.ALLOW_PRIVATE_HOSTS !== '1') return url;
  const m: Record<string, string> = JSON.parse(env.API_BASES);
  for (const k in m) if (url.startsWith(k)) return m[k] + url.slice(k.length);
  return url;
}
export function describe(body: any, status: number): string {
  const e = body?.error,
    m =
      typeof e === 'string'
        ? body.error_description || body.message || e
        : e?.error_user_msg ||
          e?.message ||
          body?.message ||
          body?.detail ||
          body?.description ||
          body?.errors?.[0]?.message ||
          body?.title;
  return (m ? String(m) : `The platform answered with status ${status}.`).slice(0, 400);
}
export async function raw(env: Env, url: string, init: RequestInit = {}): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(host(env, url), { ...init, signal: init.signal ?? AbortSignal.timeout(120000) });
  } catch (e: any) {
    throw new ProviderError('transient', `Could not reach the platform (${e?.name === 'TimeoutError' ? 'timed out' : 'network error'}).`);
  }
  if (r.ok || r.status === 308) return r;
  const t = await r.text();
  let b: any = null;
  try {
    b = JSON.parse(t);
  } catch {
    /* not JSON */
  }
  const msg = describe(b, r.status),
    code = b?.error?.code;
  const ra =
    Number(r.headers.get('retry-after')) ||
    Number(b?.parameters?.retry_after) ||
    (Number(r.headers.get('x-rate-limit-reset')) ? Number(r.headers.get('x-rate-limit-reset')) - Date.now() / 1000 : 0);
  if (r.status === 429 || [4, 17, 32, 613].includes(code) || /quotaExceeded|rateLimitExceeded/.test(t))
    throw new ProviderError('rate', msg, Math.max(60, ra || 900));
  if (r.status === 401 || code === 190 || b?.error === 'ExpiredToken' || b?.error === 'InvalidToken') throw new ProviderError('auth', msg);
  if (r.status >= 500 || r.status === 408) throw new ProviderError('transient', msg);
  throw new ProviderError('invalid', msg);
}
export async function json(
  env: Env,
  url: string,
  init: Omit<RequestInit, 'body'> & { token?: string; body?: any; form?: Record<string, any> } = {},
): Promise<any> {
  const h = new Headers(init.headers);
  let body = init.body;
  if (init.token) h.set('authorization', 'Bearer ' + init.token);
  if (init.form) {
    body = new URLSearchParams(
      Object.entries(init.form)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => [k, String(v)]),
    );
  } else if (body && typeof body === 'object' && Object.getPrototypeOf(body) === Object.prototype) {
    body = JSON.stringify(body);
    if (!h.has('content-type')) h.set('content-type', 'application/json');
  }
  const r = await raw(env, url, { method: init.method ?? (body ? 'POST' : 'GET'), headers: h, body });
  const t = await r.text();
  try {
    return t ? JSON.parse(t) : {};
  } catch {
    throw new ProviderError('transient', 'The platform sent an unreadable answer.');
  }
}
export const qs = (o: Record<string, any>) =>
  new URLSearchParams(
    Object.entries(o)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => [k, String(v)]),
  ).toString();
export const num = (v: any): number | null => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
/** Optional data: a missing permission yields null rather than failing the whole sync. */
export async function soft<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof ProviderError && e.kind === 'invalid') return null;
    throw e;
  }
}
