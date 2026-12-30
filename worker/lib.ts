import { ROLE_PRESETS } from '../shared/platforms';
export interface Env {
  DB: D1Database;
  ENGINE: DurableObjectNamespace;
  MEDIA: DurableObjectNamespace;
  API: DurableObjectNamespace;
  ASSETS: Fetcher;
  AI?: any;
  MASTER_KEY: string;
  APP_URL?: string;
  SIGNUP_MODE?: string;
  SETUP_CODE?: string;
  ALLOW_PRIVATE_HOSTS?: string;
  API_BASES?: string;
  TIME_SCALE?: string;
  MAX_UPLOAD_MB?: string;
}
export interface Actor {
  userId: string;
  workspaceId: string;
  permissions: string[];
  accountIds: string[] | null;
  via: 'session' | 'key' | 'system';
  name: string;
}
export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = 'error',
  ) {
    super(message);
  }
}
export const bad = (m: string) => new AppError(400, m, 'invalid');
export const notFound = (what = 'Item') => new AppError(404, `${what} not found.`, 'not_found');

export const id = (p: string) => p + '_' + b64u(crypto.getRandomValues(new Uint8Array(12)));
export const now = () => Date.now();
export const J = <T = any>(s: string | null | undefined, d: T): T => {
  if (s == null) return d;
  try {
    return JSON.parse(s);
  } catch {
    return d;
  }
};
const enc = new TextEncoder(),
  dec = new TextDecoder();
export function b64u(b: ArrayBuffer | Uint8Array) {
  let s = '';
  for (const x of b instanceof Uint8Array ? b : new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s: string) {
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}
export const sha256 = async (s: string) => b64u(await crypto.subtle.digest('SHA-256', enc.encode(s)));

const keyCache = new Map<string, Promise<CryptoKey>>();
function derived(env: Env, purpose: string): Promise<CryptoKey> {
  if (!env.MASTER_KEY || env.MASTER_KEY.length < 32)
    throw new AppError(500, 'MASTER_KEY is missing or shorter than 32 characters.', 'config');
  const k = purpose + env.MASTER_KEY;
  let p = keyCache.get(k);
  if (!p) {
    p = (async () => {
      const base = await crypto.subtle.importKey('raw', enc.encode(env.MASTER_KEY), 'HKDF', false, ['deriveKey']);
      const algo = { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('thira'), info: enc.encode(purpose) };
      return purpose === 'enc'
        ? crypto.subtle.deriveKey(algo, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
        : crypto.subtle.deriveKey(algo, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
    })();
    keyCache.set(k, p);
  }
  return p;
}
/** AES-256-GCM. `aad` binds the ciphertext to its owner so rows cannot be swapped. */
export async function seal(env: Env, value: unknown, aad: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(aad) },
    await derived(env, 'enc'),
    enc.encode(JSON.stringify(value)),
  );
  return b64u(iv) + '.' + b64u(c);
}
export async function open<T = any>(env: Env, sealed: string, aad: string): Promise<T> {
  const [iv, c] = sealed.split('.');
  try {
    return JSON.parse(
      dec.decode(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: unb64u(iv), additionalData: enc.encode(aad) },
          await derived(env, 'enc'),
          unb64u(c),
        ),
      ),
    );
  } catch {
    throw new AppError(500, 'Stored credentials could not be decrypted. Reconnect the account.', 'decrypt');
  }
}
export async function hmac(env: Env, msg: string) {
  return b64u(await crypto.subtle.sign('HMAC', await derived(env, 'mac'), enc.encode(msg)));
}
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
export async function hmacWith(secret: string, msg: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)))].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// ---- database helpers (always parameterised)
export const all = async <T = any>(env: Env, sql: string, ...a: any[]) =>
  (
    await env.DB.prepare(sql)
      .bind(...a)
      .all<T>()
  ).results;
export const one = async <T = any>(env: Env, sql: string, ...a: any[]) =>
  env.DB.prepare(sql)
    .bind(...a)
    .first<T>();
export const run = async (env: Env, sql: string, ...a: any[]) =>
  (
    await env.DB.prepare(sql)
      .bind(...a)
      .run()
  ).meta;
const IDENT = /^[a-z][a-z0-9_]*$/;
export function insertStmt(env: Env, table: string, row: Record<string, any>, suffix = '') {
  const k = Object.keys(row);
  if (![table, ...k].every((x) => IDENT.test(x))) throw new Error('bad identifier');
  return env.DB.prepare(`INSERT INTO ${table}(${k.join(',')}) VALUES(${k.map(() => '?').join(',')}) ${suffix}`).bind(
    ...k.map((x) => (row[x] === undefined ? null : typeof row[x] === 'boolean' ? +row[x] : row[x])),
  );
}
export const insert = (env: Env, table: string, row: Record<string, any>, suffix = '') => insertStmt(env, table, row, suffix).run();
export async function update(env: Env, table: string, where: Record<string, any>, row: Record<string, any>) {
  const k = Object.keys(row).filter((x) => row[x] !== undefined),
    w = Object.keys(where);
  if (!k.length) return { changes: 0 } as any;
  if (![table, ...k, ...w].every((x) => IDENT.test(x))) throw new Error('bad identifier');
  return run(
    env,
    `UPDATE ${table} SET ${k.map((x) => x + '=?').join(',')} WHERE ${w.map((x) => x + '=?').join(' AND ')}`,
    ...k.map((x) => (typeof row[x] === 'boolean' ? +row[x] : row[x])),
    ...w.map((x) => where[x]),
  );
}
export const marks = (a: any[]) => a.map(() => '?').join(',');
export async function rateLimit(env: Env, key: string, max: number, windowMs: number) {
  const w = Math.floor(now() / windowMs);
  const r = await one(
    env,
    `INSERT INTO rate_limits(k,window,n) VALUES(?,?,1) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN window=excluded.window THEN n+1 ELSE 1 END, window=excluded.window RETURNING n`,
    key,
    w,
  );
  if (r.n > max) throw new AppError(429, 'Too many attempts. Wait a moment and try again.', 'rate_limited');
}
export const audit = (env: Env, a: Pick<Actor, 'workspaceId' | 'userId'>, action: string, subject?: string, detail?: string) =>
  insert(env, 'audit', { workspace_id: a.workspaceId, user_id: a.userId, action, subject, detail: detail?.slice(0, 500), at: now() });
export function need(a: Actor, perm: string) {
  if (!a.permissions.includes(perm)) throw new AppError(403, 'Your role does not allow this.', 'forbidden');
}
export function needAccount(a: Actor, accountId: string) {
  if (a.accountIds && !a.accountIds.includes(accountId)) throw new AppError(403, 'You do not have access to this account.', 'forbidden');
}

/** Blocks requests to private networks when the address comes from a user. */
export function safeUrl(env: Env, raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw bad('That address is not valid.');
  }
  if (env.ALLOW_PRIVATE_HOSTS === '1') return u;
  const h = u.hostname.toLowerCase();
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    (u.port && u.port !== '443') ||
    !h.includes('.') ||
    /^[\d.]+$/.test(h) ||
    h.includes(':') ||
    /(^|\.)(localhost|local|internal|home|lan|arpa|test)$/.test(h)
  )
    throw bad('Use a public https:// address.');
  return u;
}
export async function safeFetch(
  env: Env,
  raw: string,
  init: RequestInit = {},
  maxBytes = 2_000_000,
): Promise<{ status: number; text: string; headers: Headers }> {
  let u = safeUrl(env, raw);
  for (let i = 0; ; i++) {
    const r = await fetch(u, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location') && (!init.method || init.method === 'GET')) {
      if (i >= 4) throw bad('Too many redirects.');
      u = safeUrl(env, new URL(r.headers.get('location')!, u).href);
      await r.body?.cancel();
      continue;
    }
    const chunks: Uint8Array[] = [];
    let n = 0;
    const rd = r.body?.getReader();
    while (rd) {
      const { done, value } = await rd.read();
      if (done) break;
      n += value.length;
      if (n > maxBytes) {
        await rd.cancel();
        throw bad('The response is too large.');
      }
      chunks.push(value);
    }
    return { status: r.status, headers: r.headers, text: await new Blob(chunks as any).text() };
  }
}
export async function kick(env: Env) {
  try {
    await Promise.all(['publish', 'work'].map((l) => env.ENGINE.get(env.ENGINE.idFromName(l)).fetch('https://engine/kick?lane=' + l)));
  } catch (e) {
    console.error('engine kick failed', e);
  }
}
export async function enqueue(
  env: Env,
  j: { kind: string; ref?: string; ws?: string; payload?: any; at?: number; dedupe?: string; max?: number },
) {
  await insert(
    env,
    'jobs',
    {
      id: id('job'),
      workspace_id: j.ws,
      kind: j.kind,
      ref_id: j.ref,
      payload: JSON.stringify(j.payload ?? {}),
      run_at: j.at ?? now(),
      max_attempts: j.max ?? 5,
      dedupe: j.dedupe,
      created_at: now(),
    },
    'ON CONFLICT(dedupe) DO NOTHING',
  );
}
export async function mediaUrl(env: Env, base: string, mediaId: string, ttl = 6 * 36e5) {
  const exp = Math.ceil((now() + ttl) / 36e5) * 36e5;
  return `${base}/m/${mediaId}?e=${exp}&s=${await hmac(env, `media:${mediaId}:${exp}`)}`;
}
export async function notify(env: Env, ws: string, n: { kind: string; title: string; body?: string; link?: string; users?: string[] }) {
  const users = n.users ?? (await all(env, 'SELECT user_id FROM members WHERE workspace_id=?', ws)).map((x) => x.user_id);
  if (users.length)
    await env.DB.batch(
      users.map((u) =>
        insertStmt(env, 'notifications', {
          id: id('ntf'),
          workspace_id: ws,
          user_id: u,
          kind: n.kind,
          title: n.title,
          body: n.body ?? '',
          link: n.link,
          at: now(),
        }),
      ),
    );
}
/** Fan an event out to enabled automations and outgoing webhooks. */
export async function emit(env: Env, ws: string, type: string, data: Record<string, any>) {
  const flows = (await all(env, 'SELECT id,trigger FROM workflows WHERE workspace_id=? AND enabled=1', ws)).filter(
    (w) => J(w.trigger, {} as any).type === type,
  );
  for (const w of flows) await enqueue(env, { kind: 'workflow', ws, ref: w.id, payload: { type, data }, max: 1 });
  const hooks = (await all(env, 'SELECT id,events FROM webhooks WHERE workspace_id=? AND active=1', ws)).filter((h) =>
    J(h.events, [] as string[]).includes(type),
  );
  for (const h of hooks) await enqueue(env, { kind: 'webhook', ws, ref: h.id, payload: { id: id('evt'), type, at: now(), data } });
  if (flows.length || hooks.length) await kick(env);
}
export async function createWorkspace(env: Env, userId: string, name: string, timezone: string) {
  const ws = id('ws'),
    t = now();
  const roles = Object.entries(ROLE_PRESETS).map(([n, p]) => ({
    id: id('role'),
    workspace_id: ws,
    name: n,
    permissions: JSON.stringify(p),
    builtin: 1,
  }));
  await env.DB.batch([
    insertStmt(env, 'workspaces', {
      id: ws,
      name,
      timezone,
      settings: JSON.stringify({ requireApproval: false, agentsCanSchedule: false }),
      created_at: t,
    }),
    ...roles.map((r) => insertStmt(env, 'roles', r)),
    insertStmt(env, 'members', { workspace_id: ws, user_id: userId, role_id: roles[0].id, created_at: t }),
    insertStmt(env, 'brands', { id: id('brd'), workspace_id: ws, name, created_at: t }),
  ]);
  return ws;
}
