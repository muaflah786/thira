import type { Context } from 'hono';
import {
  Actor,
  AppError,
  Env,
  J,
  b64u,
  hmac,
  id,
  insert,
  now,
  one,
  rateLimit,
  run,
  safeEqual,
  sha256,
  createWorkspace,
  bad,
  update,
} from './lib';
const TTL = 30 * 864e5;
/** PBKDF2-SHA256, 600,000 rounds. Workers caps one call at 100,000, so six are chained; an HMAC with the server key is the pepper. */
export async function hashPassword(env: Env, pw: string, salt: string) {
  let k: Uint8Array = new TextEncoder().encode(pw.normalize('NFKC'));
  const s = new TextEncoder().encode(salt);
  for (let i = 0; i < 6; i++)
    k = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: s, iterations: 100_000 },
        await crypto.subtle.importKey('raw', k as any, 'PBKDF2', false, ['deriveBits']),
        256,
      ),
    );
  return hmac(env, `pw:${salt}:${b64u(k)}`);
}
export const token = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
const cookieName = (u: URL) => (u.protocol === 'https:' ? '__Host-thira' : 'thira');
export function readCookie(req: Request) {
  const u = new URL(req.url),
    n = cookieName(u);
  return (
    (req.headers.get('cookie') ?? '')
      .split(/;\s*/)
      .find((c) => c.startsWith(n + '='))
      ?.slice(n.length + 1) ?? null
  );
}
function setCookie(c: Context, v: string, age: number) {
  const u = new URL(c.req.url);
  c.header(
    'set-cookie',
    `${cookieName(u)}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${u.protocol === 'https:' ? '; Secure' : ''}`,
  );
}
async function startSession(c: Context<any>, uid: string) {
  const t = token();
  await insert(c.env, 'sessions', {
    id_hash: await sha256(t),
    user_id: uid,
    created_at: now(),
    expires_at: now() + TTL,
    agent: (c.req.header('user-agent') ?? '').slice(0, 200),
  });
  setCookie(c, t, TTL / 1000);
}
export async function sessionUser(env: Env, req: Request) {
  const t = readCookie(req);
  if (!t) return null;
  return one(
    env,
    'SELECT u.id,u.email,u.name,s.id_hash,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id_hash=? AND s.expires_at>?',
    await sha256(t),
    now(),
  );
}
export async function register(
  c: Context<any>,
  i: { email: string; name: string; password: string; timezone: string; code?: string; invite?: string },
) {
  const env = c.env,
    email = i.email.trim().toLowerCase();
  await rateLimit(env, `reg:${c.req.header('cf-connecting-ip') ?? 'local'}`, 20, 36e5);
  const inv = i.invite
    ? await one(env, 'SELECT * FROM invites WHERE token_hash=? AND accepted_at IS NULL AND expires_at>?', await sha256(i.invite), now())
    : null;
  if (i.invite && (!inv || inv.email !== email))
    throw new AppError(403, 'This invitation is not valid for that email address.', 'forbidden');
  if (
    !inv &&
    env.SIGNUP_MODE !== 'open' &&
    !(env.SETUP_CODE && i.code && safeEqual(await sha256(i.code.trim()), await sha256(env.SETUP_CODE)))
  )
    throw new AppError(403, 'Enter the setup code, or ask for an invitation.', 'forbidden');
  if (await one(env, 'SELECT 1 x FROM users WHERE email=?', email))
    throw new AppError(409, 'An account with this email already exists. Sign in instead.', 'exists');
  const uid = id('usr'),
    salt = token();
  await insert(env, 'users', {
    id: uid,
    email,
    name: i.name.trim(),
    pw_salt: salt,
    pw_hash: await hashPassword(env, i.password, salt),
    created_at: now(),
  });
  let ws;
  if (inv) {
    ws = inv.workspace_id;
    await joinByInvite(env, uid, inv);
  } else ws = await createWorkspace(env, uid, `${i.name.trim()}’s workspace`, i.timezone);
  await startSession(c, uid);
  return ws;
}
export async function joinByInvite(env: Env, uid: string, inv: any) {
  const r = await run(env, 'UPDATE invites SET accepted_at=? WHERE id=? AND accepted_at IS NULL', now(), inv.id);
  if (!r.changes) throw bad('This invitation was already used.');
  await insert(
    env,
    'members',
    { workspace_id: inv.workspace_id, user_id: uid, role_id: inv.role_id, created_at: now() },
    'ON CONFLICT DO NOTHING',
  );
}
export async function login(c: Context<any>, i: { email: string; password: string }) {
  const env = c.env,
    email = i.email.trim().toLowerCase();
  await rateLimit(env, `login:${email}`, 8, 6e5);
  await rateLimit(env, `loginip:${c.req.header('cf-connecting-ip') ?? 'local'}`, 40, 6e5);
  const u = await one(env, 'SELECT * FROM users WHERE email=?', email),
    h = await hashPassword(env, i.password, u?.pw_salt ?? 'absent');
  if (!u || !safeEqual(h, u.pw_hash)) throw new AppError(401, 'The email or password is not correct.', 'unauthenticated');
  await startSession(c, u.id);
}
export async function changePassword(c: Context<any>, uid: string, cur: string, next: string) {
  const env = c.env,
    u = (await one(env, 'SELECT * FROM users WHERE id=?', uid))!;
  await rateLimit(env, `login:${u.email}`, 8, 6e5);
  if (!safeEqual(await hashPassword(env, cur, u.pw_salt), u.pw_hash))
    throw new AppError(401, 'The current password is not correct.', 'wrong_password');
  const salt = token();
  await update(env, 'users', { id: uid }, { pw_salt: salt, pw_hash: await hashPassword(env, next, salt) });
  await run(env, 'DELETE FROM sessions WHERE user_id=?', uid);
  await startSession(c, uid);
}
export async function logout(c: Context<any>) {
  const t = readCookie(c.req.raw);
  if (t) await run(c.env, 'DELETE FROM sessions WHERE id_hash=?', await sha256(t));
  setCookie(c, '', 0);
}
/** Session cookie or `Authorization: Bearer thira_…`. Permissions are read fresh on every request. */
export async function actorOf(env: Env, req: Request): Promise<Actor> {
  const bearer = /^Bearer (thira_[\w-]+)$/.exec(req.headers.get('authorization') ?? '')?.[1];
  const member = async (ws: string, uid: string) =>
    one(
      env,
      'SELECT r.permissions,m.account_ids,u.name FROM members m JOIN roles r ON r.id=m.role_id JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id=?',
      ws,
      uid,
    );
  if (bearer) {
    const h = await sha256(bearer),
      k = await one(env, 'SELECT * FROM api_keys WHERE key_hash=?', h);
    if (!k) throw new AppError(401, 'This API key is not valid.', 'unauthenticated');
    await rateLimit(env, `key:${k.id}`, 240, 6e4);
    const m = await member(k.workspace_id, k.user_id);
    if (!m) throw new AppError(401, 'This API key’s owner has left the workspace.', 'unauthenticated');
    if (!k.last_used_at || k.last_used_at < now() - 6e4) await update(env, 'api_keys', { id: k.id }, { last_used_at: now() });
    const own: string[] = J(m.permissions, []),
      lim: string[] = J(k.permissions, []);
    return {
      userId: k.user_id,
      workspaceId: k.workspace_id,
      permissions: own.filter((p) => lim.includes(p)),
      accountIds: J(m.account_ids, null),
      via: 'key',
      name: m.name,
    };
  }
  const u = await sessionUser(env, req);
  if (!u) throw new AppError(401, 'Sign in to continue.', 'unauthenticated');
  const ws = req.headers.get('x-workspace') ?? new URL(req.url).searchParams.get('ws') ?? '';
  const m = await member(ws, u.id);
  if (!m) throw new AppError(403, 'You are not a member of this workspace.', 'no_workspace');
  return {
    userId: u.id,
    workspaceId: ws,
    permissions: J(m.permissions, []),
    accountIds: J(m.account_ids, null),
    via: 'session',
    name: m.name,
  };
}
