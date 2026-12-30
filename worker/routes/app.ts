import { Hono } from 'hono';
import { z } from 'zod';
import {
  Actor,
  AppError,
  Env,
  J,
  all,
  audit,
  bad,
  createWorkspace,
  emit,
  enqueue,
  id,
  insert,
  insertStmt,
  kick,
  marks,
  need,
  needAccount,
  notFound,
  notify,
  now,
  one,
  open,
  rateLimit,
  run,
  safeUrl,
  seal,
  sha256,
  update,
} from '../lib';
import { actorOf, changePassword, joinByInvite, login, logout, register, sessionUser, token } from '../auth';
import { PERMISSIONS, PLATFORMS, TRIGGERS, ACTIONS, platform } from '../../shared/platforms';
import { addDays, dayKey, nextSlot, utcToZoned, zonedToUtc } from '../../shared/time';
import * as P from '../posts';
import { accountCtx, credAad, getApp, mustProvider, providers } from '../providers';
import { host, json as pjson, Profile, ProviderError } from '../providers/types';
import { CHUNK, deleteMedia, mediaStatus, putChunk, readMedia } from '../media-store';
import { analytics, bestTimes, competitorData, facts, today } from '../analytics';
import { AI_PROVIDERS, TOOLS, adapt, aiConfig, complete, completeJson, generate, image, transcribe, GUARD } from '../ai';
import { AGENTS, PIPELINES, startRun } from '../agents';
import { buildReport } from '../reports';
import { base } from '../engine';
import { mcp } from '../mcp';
import { THEMES } from './public';

type V = { Bindings: Env; Variables: { a: Actor } };
export const app = new Hono<V>();
const s = (max: number, min = 0) =>
  z
    .string()
    .max(max)
    .refine((v) => v.trim().length >= min, 'is required');
const body = async <T extends z.ZodTypeAny>(c: any, sch: T): Promise<z.infer<T>> => {
  let j;
  try {
    j = await c.req.json();
  } catch {
    throw bad('The request is not valid JSON.');
  }
  const r = sch.safeParse(j);
  if (!r.success) {
    const i = r.error.issues[0];
    throw bad(`${i.path.join('.') || 'Request'}: ${i.message}`);
  }
  return r.data;
};
const httpUrl = z
  .string()
  .max(2000)
  .refine((v) => {
    try {
      return ['https:', 'http:'].includes(new URL(v).protocol);
    } catch {
      return false;
    }
  }, 'must be a full web address');
app.onError((e, c) => {
  if (e instanceof AppError) return c.json({ error: { message: e.message, code: e.code } }, e.status as any);
  if (e instanceof ProviderError) return c.json({ error: { message: e.message, code: 'platform_' + e.kind } }, 502);
  if (/UNIQUE constraint/.test(String(e.message))) return c.json({ error: { message: 'That already exists.', code: 'exists' } }, 409);
  console.error('api', c.req.method, c.req.path, e);
  return c.json({ error: { message: 'Something went wrong on our side. Try again.', code: 'server' } }, 500);
});
app.notFound((c) => c.json({ error: { message: 'Not found.', code: 'not_found' } }, 404));
app.use('*', async (c, next) => {
  await next();
  if (!c.res.headers.has('cache-control')) c.res.headers.set('cache-control', 'no-store');
});
// Cookie-authenticated writes must come from our own pages.
app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD'].includes(c.req.method) && !c.req.header('authorization')) {
    const o = c.req.header('origin');
    if ((o && o !== new URL(c.req.url).origin) || c.req.header('x-thira') !== '1')
      throw new AppError(403, 'This request did not come from Thira.', 'csrf');
  }
  await next();
});

// ---- public
app.get('/api/health', async (c) => {
  const r = await one(c.env, 'SELECT COUNT(*) n FROM jobs WHERE status=? AND run_at<?', 'pending', now() - 5 * 6e4);
  return c.json({ ok: true, database: 'ok', overdueJobs: r!.n, time: now() });
});
app.get('/api/config', async (c) => c.json({ signup: c.env.SIGNUP_MODE === 'open' ? 'open' : 'code', aiHosted: !!c.env.AI }));
const pw = z.string().min(10, 'must have at least 10 characters').max(200);
app.post('/api/auth/register', async (c) => {
  const i = await body(
    c,
    z.object({
      email: z.string().email().max(200),
      name: s(80, 1),
      password: pw,
      timezone: s(60).default('UTC'),
      code: s(200).optional(),
      invite: s(200).optional(),
    }),
  );
  tz(i.timezone);
  return c.json({ workspaceId: await register(c, i) });
});
app.post('/api/auth/login', async (c) => {
  await login(c, await body(c, z.object({ email: s(200, 1), password: s(200, 1) })));
  return c.json({ ok: true });
});
app.post('/api/auth/logout', async (c) => {
  await logout(c);
  return c.json({ ok: true });
});
app.get('/api/me', async (c) => {
  const u = await sessionUser(c.env, c.req.raw);
  if (!u) return c.json({ user: null });
  const w = await all(
    c.env,
    'SELECT w.id,w.name,w.timezone,w.settings,r.name role,r.permissions,m.account_ids FROM members m JOIN workspaces w ON w.id=m.workspace_id JOIN roles r ON r.id=m.role_id WHERE m.user_id=? ORDER BY w.created_at',
    u.id,
  );
  return c.json({
    user: { id: u.id, name: u.name, email: u.email },
    workspaces: w.map((x) => ({
      ...x,
      settings: J(x.settings, {}),
      permissions: J(x.permissions, []),
      account_ids: J(x.account_ids, null),
    })),
  });
});
const needUser = async (c: any) => {
  const u = await sessionUser(c.env, c.req.raw);
  if (!u) throw new AppError(401, 'Sign in to continue.', 'unauthenticated');
  return u;
};
const tz = (t: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: t });
    return t;
  } catch {
    throw bad('Unknown time zone.');
  }
};
app.post('/api/me', async (c) => {
  const u = await needUser(c),
    i = await body(c, z.object({ name: s(80, 1) }));
  await update(c.env, 'users', { id: u.id }, { name: i.name.trim() });
  return c.json({ ok: true });
});
app.post('/api/me/password', async (c) => {
  const u = await needUser(c),
    i = await body(c, z.object({ current: s(200, 1), next: pw }));
  await changePassword(c, u.id, i.current, i.next);
  return c.json({ ok: true });
});
app.post('/api/workspaces', async (c) => {
  const u = await needUser(c),
    i = await body(c, z.object({ name: s(80, 1), timezone: s(60) }));
  if ((await one(c.env, 'SELECT COUNT(*) n FROM members WHERE user_id=?', u.id))!.n >= 20) throw bad('You have reached 20 workspaces.');
  return c.json({ id: await createWorkspace(c.env, u.id, i.name.trim(), tz(i.timezone)) });
});
app.get('/api/invites/:t', async (c) => {
  const r = await one(
    c.env,
    'SELECT i.email,w.name FROM invites i JOIN workspaces w ON w.id=i.workspace_id WHERE i.token_hash=? AND i.accepted_at IS NULL AND i.expires_at>?',
    await sha256(c.req.param('t')),
    now(),
  );
  if (!r) throw notFound('Invitation');
  return c.json({ email: r.email, workspace: r.name });
});
app.post('/api/invites/:t/accept', async (c) => {
  const u = await needUser(c),
    r = await one(
      c.env,
      'SELECT * FROM invites WHERE token_hash=? AND accepted_at IS NULL AND expires_at>?',
      await sha256(c.req.param('t')),
      now(),
    );
  if (!r || r.email !== u.email) throw new AppError(403, 'This invitation is for a different email address.', 'forbidden');
  await joinByInvite(c.env, u.id, r);
  return c.json({ workspaceId: r.workspace_id });
});
app.post('/hooks/:token', async (c) => {
  const w = await one(c.env, 'SELECT id,workspace_id,enabled FROM workflows WHERE hook_token=?', c.req.param('token'));
  if (!w) throw notFound('Webhook');
  await rateLimit(c.env, 'hook:' + w.id, 60, 6e4);
  const t = (await c.req.text()).slice(0, 20000),
    d = J(t, null as any);
  if (!w.enabled) return c.json({ accepted: false, reason: 'The automation is switched off.' });
  await enqueue(c.env, {
    kind: 'workflow',
    ws: w.workspace_id,
    ref: w.id,
    payload: { type: 'webhook.received', data: d && typeof d === 'object' && !Array.isArray(d) ? d : { text: t } },
    max: 1,
  });
  await kick(c.env);
  return c.json({ accepted: true }, 202);
});

/** OAuth return address. The state is single-use and tied to the signed-in person who started it. */
app.get('/api/oauth/callback', async (c) => {
  const q = c.req.query(),
    home = (x: Record<string, string>) => c.redirect('/integrations?' + new URLSearchParams(x));
  if (!q.state) return home({ error: 'The sign-in response was incomplete.' });
  const u = await sessionUser(c.env, c.req.raw),
    h = await sha256(q.state),
    r = await one(c.env, 'DELETE FROM oauth_states WHERE state_hash=? RETURNING *', h);
  if (!r || r.expires_at < now() || !u || u.id !== r.user_id)
    return home({ error: 'This sign-in has expired or was started by someone else. Try again.' });
  if (q.error || !q.code) return home({ error: q.error_description || 'The sign-in was cancelled.' });
  try {
    const o = providers[r.platform].oauth!,
      ap = (await getApp(c.env, r.workspace_id, r.platform))!,
      { ver } = await open(c.env, r.verifier, 'oauth:' + q.state),
      actor = await P.systemActor(c.env, r.workspace_id, u.id, { via: 'session' });
    need(actor, 'account.manage');
    const t = await pjson(c.env, o.token, {
      headers: o.basic ? { authorization: 'Basic ' + btoa(`${ap.clientId}:${ap.secret}`) } : {},
      form: {
        grant_type: 'authorization_code',
        code: q.code,
        redirect_uri: (await base(c.env)) + '/api/oauth/callback',
        [o.clientKey ?? 'client_id']: ap.clientId,
        client_secret: o.basic ? undefined : ap.secret,
        code_verifier: o.pkce ? ver : undefined,
      },
    });
    if (!t.access_token) throw new ProviderError('invalid', t.error_description || 'The network did not return an access token.');
    const ps = await o.profiles(c.env, t, ap);
    if (!ps.length) throw new ProviderError('invalid', 'No account that can be managed was found.');
    const scopes = (Array.isArray(t.scope) ? t.scope : String(t.scope ?? o.scopes.join(' ')).split(/[ ,]+/)).filter(Boolean);
    if (ps.length === 1) {
      await saveProfiles(c.env, actor, r.platform, r.brand_id, ps, scopes);
      return home({ connected: r.platform });
    }
    const k = token();
    await insert(c.env, 'oauth_states', {
      state_hash: await sha256('choose:' + k),
      workspace_id: r.workspace_id,
      user_id: u.id,
      platform: r.platform,
      brand_id: r.brand_id,
      verifier: await seal(c.env, { profiles: ps, scopes }, 'choose:' + k),
      expires_at: now() + 9e5,
    });
    return home({ choose: k });
  } catch (e: any) {
    if (!(e instanceof ProviderError || e instanceof AppError)) console.error('oauth', e);
    return home({ error: e instanceof ProviderError || e instanceof AppError ? e.message : 'The account could not be connected.' });
  }
});

// ---- everything below needs a workspace
app.use('/mcp', async (c, next) => {
  const o = c.req.header('origin');
  if (o && o !== new URL(c.req.url).origin) throw new AppError(403, 'Origin not allowed.', 'forbidden');
  c.set('a', await actorOf(c.env, c.req.raw));
  if (c.get('a').via !== 'key') throw new AppError(401, 'Use an API key.', 'unauthenticated');
  await next();
});
app.all('/mcp', (c) => mcp(c.env, c.get('a'), c.req.raw));
const w = new Hono<V>();
w.use('*', async (c, next) => {
  c.set('a', await actorOf(c.env, c.req.raw));
  await next();
});
const guardPost = async (c: any, next: any) => {
  await P.guardPost(c.env, c.get('a'), c.req.param('id'), c.req.method === 'GET' || /duplicate$/.test(c.req.path));
  return next();
};
w.use('/posts/:id', guardPost);
w.use('/posts/:id/*', guardPost);
w.use('/targets/:id/*', guardPost);
const vis = (a: Actor, r: any[], k = 'account_id') => (a.accountIds ? r.filter((x) => a.accountIds!.includes(x[k])) : r);
const pubAcc = ({ creds_enc, ...x }: any) => ({
  ...x,
  scopes: J(x.scopes, []),
  meta: (({ boards }) => ({ boards }))(J(x.meta, {} as any)),
});
const mine = async (c: any, table: string, what: string) => {
  const r = await one(c.env, `SELECT * FROM ${table} WHERE id=? AND workspace_id=?`, c.req.param('id'), c.get('a').workspaceId);
  if (!r) throw notFound(what);
  return r;
};

w.get('/overview', async (c) => {
  const a = c.get('a'),
    e = c.env,
    W = a.workspaceId;
  const [st, up, fail, act, tasks, appr] = await Promise.all([
    all(e, 'SELECT status,COUNT(*) n FROM posts WHERE workspace_id=? GROUP BY status', W),
    all(e, "SELECT * FROM posts WHERE workspace_id=? AND status='scheduled' ORDER BY scheduled_at LIMIT 60", W),
    all(
      e,
      "SELECT t.id,t.post_id,t.account_id,t.platform,t.status,t.error,p.title,p.body FROM targets t JOIN posts p ON p.id=t.post_id WHERE t.workspace_id=? AND t.status IN ('failed','manual') ORDER BY t.scheduled_at DESC LIMIT 60",
      W,
    ),
    all(
      e,
      'SELECT x.action,x.subject,x.at,u.name FROM audit x LEFT JOIN users u ON u.id=x.user_id WHERE x.workspace_id=? ORDER BY x.at DESC LIMIT 10',
      W,
    ),
    all(e, 'SELECT * FROM tasks WHERE workspace_id=? AND done=0 ORDER BY due_at IS NULL,due_at LIMIT 8', W),
    one(e, "SELECT COUNT(*) n FROM posts WHERE workspace_id=? AND approval='pending'", W),
  ]);
  return c.json({
    counts: Object.fromEntries(st.map((x) => [x.status, x.n])),
    upcoming: P.visiblePosts(a, await P.hydrate(e, W, up)).slice(0, 8),
    failures: vis(a, fail).slice(0, 6),
    activity: act,
    tasks,
    approvals: appr!.n,
  });
});
// ---- accounts and integrations
w.get('/accounts', async (c) =>
  c.json(
    vis(c.get('a'), await all(c.env, 'SELECT * FROM accounts WHERE workspace_id=? ORDER BY created_at', c.get('a').workspaceId), 'id').map(
      pubAcc,
    ),
  ),
);
w.get('/integrations', async (c) => {
  const a = c.get('a');
  const apps = await all(c.env, 'SELECT platform,client_id,extra FROM oauth_apps WHERE workspace_id=?', a.workspaceId);
  return c.json({
    redirect: (await base(c.env)) + '/api/oauth/callback',
    apps: apps.map((x) => ({ platform: x.platform, clientId: x.client_id, extra: J(x.extra, {}) })),
  });
});
w.put('/integrations/:p/app', async (c) => {
  const a = c.get('a');
  need(a, 'account.manage');
  need(a, 'settings.manage');
  const p = platform(mustProvider(c.req.param('p')) && c.req.param('p'));
  if (p.auth !== 'oauth') throw bad('This network does not need a developer app.');
  const i = await body(
    c,
    z.object({ clientId: s(300, 1), secret: s(500, 1), extra: z.record(z.string(), z.string().max(300)).default({}) }),
  );
  for (const f of p.extraAppFields ?? []) if (f.required && !i.extra[f.key]?.trim()) throw bad(f.label + ' is required.');
  await run(
    c.env,
    'INSERT INTO oauth_apps(workspace_id,platform,client_id,secret_enc,extra) VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET client_id=excluded.client_id,secret_enc=excluded.secret_enc,extra=excluded.extra',
    a.workspaceId,
    p.id,
    i.clientId.trim(),
    await seal(c.env, i.secret.trim(), `app:${a.workspaceId}:${p.id}`),
    JSON.stringify(i.extra),
  );
  await audit(c.env, a, 'integration.configure', p.id);
  return c.json({ ok: true });
});
w.delete('/integrations/:p/app', async (c) => {
  const a = c.get('a');
  need(a, 'account.manage');
  need(a, 'settings.manage');
  await run(c.env, 'DELETE FROM oauth_apps WHERE workspace_id=? AND platform=?', a.workspaceId, c.req.param('p'));
  return c.json({ ok: true });
});
async function saveProfiles(env: Env, a: Actor, pid: string, brand: string | null, ps: Profile[], scopes: string[]) {
  const out = [];
  for (const p of ps) {
    const r = await one(
      env,
      `INSERT INTO accounts(id,workspace_id,brand_id,platform,remote_id,name,username,avatar_url,account_type,scopes,creds_enc,token_expires_at,meta,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace_id,platform,remote_id) DO UPDATE SET name=excluded.name,username=excluded.username,avatar_url=excluded.avatar_url,scopes=excluded.scopes,creds_enc=excluded.creds_enc,token_expires_at=excluded.token_expires_at,meta=excluded.meta,status='connected',last_error=NULL RETURNING *`,
      id('acc'),
      a.workspaceId,
      brand,
      pid,
      p.remoteId,
      p.name,
      p.username ?? null,
      p.avatar ?? null,
      p.type ?? null,
      JSON.stringify(p.scopes ?? scopes),
      await seal(env, p.creds, credAad(a.workspaceId, pid, p.remoteId)),
      p.expiresAt ?? null,
      JSON.stringify(p.meta ?? {}),
      now(),
    );
    await audit(env, a, 'account.connect', r.id, `${pid} ${p.name}`);
    await enqueue(env, { kind: 'sync', ws: a.workspaceId, ref: r.id, dedupe: 'sync:' + r.id, max: 3 });
    out.push(pubAcc(r));
  }
  await kick(env);
  return out;
}
const brandOf = async (env: Env, a: Actor, b?: string | null) =>
  b ? ((await one(env, 'SELECT id FROM brands WHERE id=? AND workspace_id=?', b, a.workspaceId)) ?? bad2())!.id : null;
const bad2 = (): never => {
  throw notFound('Brand');
};
w.post('/accounts/connect', async (c) => {
  const a = c.get('a');
  need(a, 'account.manage');
  const i = await body(
      c,
      z.object({ platform: s(30, 1), brandId: z.string().nullish(), fields: z.record(z.string(), z.string().max(1000)) }),
    ),
    p = platform(mustProvider(i.platform) && i.platform);
  if (!providers[p.id].connect) throw bad('Use the sign-in button for this network.');
  for (const f of p.credentialFields ?? []) if (f.required && !i.fields[f.key]?.trim()) throw bad(f.label + ' is required.');
  await rateLimit(c.env, 'connect:' + a.userId, 20, 6e5);
  return c.json(
    (await saveProfiles(c.env, a, p.id, await brandOf(c.env, a, i.brandId), [await providers[p.id].connect!(c.env, i.fields)], []))[0],
  );
});
w.post('/oauth/:p/start', async (c) => {
  const a = c.get('a');
  need(a, 'account.manage');
  if (a.via !== 'session') throw bad('Sign in to connect accounts.');
  const pid = c.req.param('p'),
    o = mustProvider(pid).oauth;
  if (!o) throw bad('This network does not use a sign-in page.');
  const i = await body(c, z.object({ brandId: z.string().nullish() })),
    ap = await getApp(c.env, a.workspaceId, pid);
  if (!ap) throw new AppError(409, 'Add the developer app details first.', 'app_required');
  const st = token(),
    ver = token();
  await insert(c.env, 'oauth_states', {
    state_hash: await sha256(st),
    workspace_id: a.workspaceId,
    user_id: a.userId,
    platform: pid,
    brand_id: await brandOf(c.env, a, i.brandId),
    verifier: await seal(c.env, { ver }, 'oauth:' + st),
    expires_at: now() + 9e5,
  });
  const q = new URLSearchParams({
    [o.clientKey ?? 'client_id']: ap.clientId,
    redirect_uri: (await base(c.env)) + '/api/oauth/callback',
    response_type: 'code',
    state: st,
    ...o.params,
  });
  if (o.configId && ap.extra.config_id) q.set('config_id', ap.extra.config_id);
  else q.set('scope', o.scopes.join(o.sep ?? ' '));
  if (o.pkce) {
    q.set('code_challenge', await sha256(ver));
    q.set('code_challenge_method', 'S256');
  }
  return c.json({ url: `${host(c.env, o.url)}?${q}` });
});
w.get('/oauth/pending/:t', async (c) => {
  const r = await pending(c);
  return c.json({
    platform: r.platform,
    profiles: r.profiles.map((p: Profile) => ({ id: p.remoteId, name: p.name, username: p.username, avatar: p.avatar })),
  });
});
async function pending(c: any) {
  const t = c.req.param('t'),
    a = c.get('a'),
    r = await one(
      c.env,
      'SELECT * FROM oauth_states WHERE state_hash=? AND user_id=? AND workspace_id=? AND expires_at>?',
      await sha256('choose:' + t),
      a.userId,
      a.workspaceId,
      now(),
    );
  if (!r) throw new AppError(410, 'This sign-in has expired. Start again.', 'expired');
  return { ...r, ...(await open(c.env, r.verifier, 'choose:' + t)) };
}
w.post('/oauth/pending/:t', async (c) => {
  const a = c.get('a');
  need(a, 'account.manage');
  const i = await body(c, z.object({ ids: z.array(z.string()).min(1).max(100) })),
    r = await pending(c),
    out = await saveProfiles(
      c.env,
      a,
      r.platform,
      r.brand_id,
      r.profiles.filter((p: Profile) => i.ids.includes(p.remoteId)),
      r.scopes,
    );
  await run(c.env, 'DELETE FROM oauth_states WHERE state_hash=?', r.state_hash);
  return c.json(out);
});
w.post('/accounts/:id/sync', async (c) => {
  const a = c.get('a'),
    r = await mine(c, 'accounts', 'Account');
  needAccount(a, r.id);
  await rateLimit(c.env, 'sync:' + r.id, 6, 6e5);
  await run(c.env, "UPDATE jobs SET run_at=? WHERE dedupe=? AND status='pending'", now(), 'sync:' + r.id);
  await enqueue(c.env, { kind: 'sync', ws: a.workspaceId, ref: r.id, dedupe: 'sync:' + r.id, max: 3 });
  await kick(c.env);
  return c.json({ ok: true });
});
/** Connection check: every step is a real call to the network. */
w.post('/accounts/:id/diagnose', async (c) => {
  const a = c.get('a');
  need(a, 'account.manage');
  const r = await mine(c, 'accounts', 'Account'),
    out: any[] = [];
  const step = async (n: string, f: () => Promise<string>) => {
    try {
      out.push({ name: n, ok: true, message: await f() });
      return true;
    } catch (e: any) {
      out.push({ name: n, ok: false, message: e.message });
      return false;
    }
  };
  let ctx: any;
  if (
    await step('Stored credentials', async () => {
      ctx = await accountCtx(c.env, r, await base(c.env), !!providers[r.platform].refresh && !!r.token_expires_at);
      return r.token_expires_at ? 'Decrypted and refreshed.' : 'Decrypted.';
    })
  ) {
    const p = providers[r.platform];
    if (p.metrics)
      await step('Read profile', async () => {
        const m = await p.metrics!(ctx);
        return m.followers != null ? `${m.followers} followers.` : 'Reachable; follower count is not provided.';
      });
    if (p.posts) await step('Read posts', async () => `${(await p.posts!(ctx)).length} posts readable.`);
    if (p.inbox) await step('Read comments', async () => `${(await p.inbox!(ctx)).length} interactions readable.`);
  }
  if (r.status === 'expired' && out.every((x) => x.ok))
    await update(c.env, 'accounts', { id: r.id }, { status: 'connected', last_error: null });
  return c.json(out);
});
w.patch('/accounts/:id', async (c) => {
  const a = c.get('a');
  need(a, 'account.manage');
  await mine(c, 'accounts', 'Account');
  const i = await body(c, z.object({ brandId: z.string().nullable() }));
  await update(c.env, 'accounts', { id: c.req.param('id') }, { brand_id: await brandOf(c.env, a, i.brandId) });
  return c.json({ ok: true });
});
w.delete('/accounts/:id', async (c) => {
  const a = c.get('a');
  need(a, 'account.manage');
  const r = await mine(c, 'accounts', 'Account');
  const ps = await all(c.env, 'SELECT DISTINCT post_id FROM targets WHERE account_id=?', r.id);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE jobs SET status='cancelled' WHERE status='pending' AND (ref_id=? OR ref_id IN (SELECT id FROM targets WHERE account_id=?))",
    ).bind(r.id, r.id),
    c.env.DB.prepare('DELETE FROM accounts WHERE id=?').bind(r.id),
  ]);
  for (const p of ps.slice(0, 200)) await P.syncStatus(c.env, p.post_id);
  await audit(c.env, a, 'account.disconnect', r.id, `${r.platform} ${r.name}`);
  return c.json({ ok: true });
});

// ---- posts
const Rec = z
  .object({
    every: z.enum(['day', 'week', 'month', 'hours']),
    interval: z.number().int().min(1).max(365),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    until: z
      .string()
      .regex(/^\d{4}-\d\d-\d\d$/)
      .optional(),
  })
  .nullable();
const Tgt = z.object({
  accountId: z.string(),
  body: z.string().max(70000).nullish(),
  media: z.array(z.string()).max(20).nullish(),
  options: z
    .record(z.string(), z.any())
    .refine((v) => JSON.stringify(v).length < 20000, 'is too large')
    .default({}),
});
const Post = z.object({
  title: s(200).optional(),
  body: s(70000).optional(),
  media: z.array(z.string()).max(20).optional(),
  campaignId: z.string().nullish(),
  timezone: s(60).optional(),
  recurrence: Rec.optional(),
  targets: z.array(Tgt).max(50).optional(),
});
w.get('/posts', async (c) => {
  const q = c.req.query(),
    a = c.get('a'),
    cond = ['workspace_id=?'],
    v: any[] = [a.workspaceId];
  if (q.status) {
    const st = q.status.split(',').slice(0, 10);
    cond.push(`status IN (${marks(st)})`);
    v.push(...st);
  }
  if (q.campaign) {
    cond.push('campaign_id=?');
    v.push(q.campaign);
  }
  if (q.approval) {
    cond.push('approval=?');
    v.push(q.approval);
  }
  if (q.from) {
    cond.push('scheduled_at>=?');
    v.push(+q.from);
  }
  if (q.to) {
    cond.push('scheduled_at<?');
    v.push(+q.to);
  }
  if (q.q) {
    cond.push("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')");
    const l = '%' + q.q.slice(0, 100).replace(/[\\%_]/g, '\\$&') + '%';
    v.push(l, l);
  }
  const rows = await P.hydrate(
    c.env,
    a.workspaceId,
    await all(
      c.env,
      `SELECT * FROM posts WHERE ${cond.join(' AND ')} ORDER BY ${q.from ? 'scheduled_at' : 'updated_at DESC'} LIMIT ${Math.min(500, Number(q.limit) || 200)}`,
      ...v,
    ),
  );
  return c.json(P.visiblePosts(a, rows));
});
w.post('/posts', async (c) => {
  const i = await body(c, Post);
  if (i.timezone) tz(i.timezone);
  return c.json(await P.createPost(c.env, c.get('a'), i as any));
});
w.get('/posts/:id', async (c) => {
  const p = await P.getPost(c.env, c.get('a').workspaceId, c.req.param('id'));
  return c.json({
    ...p,
    log: await all(
      c.env,
      `SELECT target_id,at,level,message FROM publish_log WHERE target_id IN (${p.targets.length ? marks(p.targets) : "''"}) ORDER BY at,id`,
      ...p.targets.map((t: any) => t.id),
    ),
    comments: await all(
      c.env,
      'SELECT k.id,k.body,k.at,u.name FROM comments k JOIN users u ON u.id=k.user_id WHERE k.subject_id=? ORDER BY k.at',
      p.id,
    ),
  });
});
w.patch('/posts/:id', async (c) => {
  const i = await body(c, Post);
  if (i.timezone) tz(i.timezone);
  return c.json(await P.updatePost(c.env, c.get('a'), c.req.param('id'), i as any));
});
w.delete('/posts/:id', async (c) => {
  await P.deletePost(c.env, c.get('a'), c.req.param('id'));
  return c.json({ ok: true });
});
w.get('/posts/:id/validate', async (c) =>
  c.json(await P.validatePost(c.env, await P.getPost(c.env, c.get('a').workspaceId, c.req.param('id')))),
);
w.post('/posts/:id/schedule', async (c) => {
  const i = await body(c, z.object({ at: z.number() }));
  return c.json(await P.schedulePost(c.env, c.get('a'), c.req.param('id'), i.at));
});
w.post('/posts/:id/publish', async (c) => c.json(await P.schedulePost(c.env, c.get('a'), c.req.param('id'), now())));
w.post('/posts/:id/queue', async (c) => {
  const a = c.get('a'),
    ws = (await one(c.env, 'SELECT timezone FROM workspaces WHERE id=?', a.workspaceId))!,
    sl = await all(c.env, 'SELECT weekday,minute FROM queue_slots WHERE workspace_id=?', a.workspaceId);
  if (!sl.length) throw bad('Add posting times to your queue first.');
  const taken = new Set(
      (
        await all(
          c.env,
          "SELECT scheduled_at t FROM posts WHERE workspace_id=? AND status='scheduled' AND scheduled_at>?",
          a.workspaceId,
          now(),
        )
      ).map((x) => x.t),
    ),
    at = nextSlot(sl as any, taken, now() + 12e4, ws.timezone);
  if (!at) throw bad('There is no free posting time in the next year.');
  return c.json(await P.schedulePost(c.env, a, c.req.param('id'), at));
});
w.post('/posts/:id/cancel', async (c) => c.json(await P.cancelPost(c.env, c.get('a'), c.req.param('id'), 'cancelled')));
w.post('/posts/:id/unschedule', async (c) => c.json(await P.cancelPost(c.env, c.get('a'), c.req.param('id'), 'draft')));
w.post('/posts/:id/ready', async (c) => c.json(await P.markReady(c.env, c.get('a'), c.req.param('id'))));
w.post('/posts/:id/submit', async (c) => c.json(await P.submitPost(c.env, c.get('a'), c.req.param('id'))));
w.post('/posts/:id/decide', async (c) => {
  const i = await body(c, z.object({ approve: z.boolean(), note: s(2000).optional() }));
  return c.json(await P.decidePost(c.env, c.get('a'), c.req.param('id'), i.approve, i.note));
});
w.post('/posts/:id/duplicate', async (c) => c.json(await P.duplicatePost(c.env, c.get('a'), c.req.param('id'))));
w.post('/targets/:id/retry', async (c) => c.json(await P.retryTarget(c.env, c.get('a'), c.req.param('id'))));
w.post('/targets/:id/confirm', async (c) => {
  const i = await body(c, z.object({ url: s(1000).optional() }));
  return c.json(await P.confirmManual(c.env, c.get('a'), c.req.param('id'), i.url || undefined));
});
w.post('/posts/bulk', async (c) => {
  const a = c.get('a'),
    i = await body(
      c,
      z.object({
        ids: z.array(z.string()).min(1).max(100),
        action: z.enum(['delete', 'cancel', 'unschedule', 'shift', 'campaign', 'duplicate', 'ready']),
        minutes: z.number().int().optional(),
        campaignId: z.string().nullish(),
      }),
    ),
    out: any[] = [];
  for (const x of i.ids)
    try {
      if (
        a.accountIds &&
        (await all(c.env, 'SELECT account_id FROM targets WHERE post_id=?', x)).some((t) => !a.accountIds!.includes(t.account_id))
      )
        throw new AppError(403, 'This post uses an account you do not have access to.', 'forbidden');
      if (i.action === 'delete') await P.deletePost(c.env, a, x);
      else if (i.action === 'cancel') await P.cancelPost(c.env, a, x, 'cancelled');
      else if (i.action === 'unschedule') await P.cancelPost(c.env, a, x, 'draft');
      else if (i.action === 'duplicate') await P.duplicatePost(c.env, a, x);
      else if (i.action === 'ready') await P.markReady(c.env, a, x);
      else if (i.action === 'campaign') await P.updatePost(c.env, a, x, { campaignId: i.campaignId ?? null });
      else {
        const p = await P.getPost(c.env, a.workspaceId, x);
        if (p.status !== 'scheduled') throw bad('Only scheduled posts can be moved.');
        await P.schedulePost(c.env, a, x, p.scheduled_at + (i.minutes ?? 0) * 6e4);
      }
      out.push({ id: x, ok: true });
    } catch (e: any) {
      out.push({ id: x, ok: false, error: e instanceof AppError ? e.message : 'Failed.' });
    }
  return c.json(out);
});
/** CSV import. Rows are checked one by one; good rows are kept and problems are listed. */
w.post('/posts/import', async (c) => {
  const a = c.get('a'),
    i = await body(
      c,
      z.object({
        timezone: s(60, 1),
        schedule: z.boolean(),
        rows: z
          .array(
            z.object({
              text: s(70000).default(''),
              date: s(40).default(''),
              time: s(20).default(''),
              accounts: s(1000).default(''),
              title: s(200).default(''),
              media: s(2000).default(''),
              campaign: s(200).default(''),
            }),
          )
          .min(1)
          .max(100),
      }),
    );
  tz(i.timezone);
  if (i.schedule) need(a, 'post.publish');
  const acc = vis(a, await all(c.env, 'SELECT id,platform,name,username FROM accounts WHERE workspace_id=?', a.workspaceId), 'id'),
    camp = await all(c.env, 'SELECT id,name FROM campaigns WHERE workspace_id=?', a.workspaceId),
    out: any[] = [];
  for (const [n, r] of i.rows.entries())
    try {
      const ids = r.accounts
          .split(/[;|]/)
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean)
          .flatMap((x) => {
            const m = acc.filter((y) =>
              [
                y.id.toLowerCase(),
                y.platform,
                y.name.toLowerCase(),
                (y.username ?? '').toLowerCase(),
                '@' + (y.username ?? '').toLowerCase(),
              ].includes(x),
            );
            if (!m.length) throw bad(`No connected account matches “${x}”.`);
            return m.map((y) => y.id);
          }),
        names = r.media
          .split(/[;|]/)
          .map((x) => x.trim())
          .filter(Boolean),
        md: string[] = [];
      for (const x of names) {
        const m = await one(
          c.env,
          "SELECT id FROM media WHERE workspace_id=? AND status='ready' AND (id=? OR name=?) ORDER BY created_at DESC",
          a.workspaceId,
          x,
          x,
        );
        if (!m) throw bad(`No media file is named “${x}”.`);
        md.push(m.id);
      }
      const k = r.campaign && camp.find((x) => x.name.toLowerCase() === r.campaign.toLowerCase());
      if (r.campaign && !k) throw bad(`There is no campaign named “${r.campaign}”.`);
      let at = NaN;
      if (r.date) {
        at = zonedToUtc(`${r.date.trim()}T${(r.time.trim() || '09:00').padStart(5, '0')}`, i.timezone);
        if (Number.isNaN(at)) throw bad('Write the date as YYYY-MM-DD and the time as HH:MM.');
      }
      if (i.schedule && Number.isNaN(at)) throw bad('A date is required to schedule.');
      const p = await P.createPost(c.env, a, {
        title: r.title,
        body: r.text,
        media: md,
        campaignId: k ? k.id : null,
        timezone: i.timezone,
        source: 'import',
        targets: [...new Set(ids)].map((x) => ({ accountId: x, options: r.title ? { title: r.title } : {} })),
      });
      if (i.schedule)
        try {
          await P.schedulePost(c.env, a, p.id, at);
        } catch (e: any) {
          out.push({ row: n + 1, ok: false, id: p.id, error: `Saved as a draft: ${e.message}` });
          continue;
        }
      out.push({ row: n + 1, ok: true, id: p.id });
    } catch (e: any) {
      out.push({ row: n + 1, ok: false, error: e instanceof AppError ? e.message : 'This row could not be read.' });
    }
  return c.json(out);
});
w.get('/jobs', async (c) => {
  const a = c.get('a'),
    r = await all(
      c.env,
      "SELECT j.id,j.kind,j.ref_id,j.run_at,j.status,j.attempts,j.max_attempts,j.last_error,j.finished_at,t.platform,t.post_id,t.account_id,p.title,p.body FROM jobs j LEFT JOIN targets t ON t.id=j.ref_id LEFT JOIN posts p ON p.id=t.post_id WHERE j.workspace_id=? AND j.status<>'cancelled' ORDER BY CASE j.status WHEN 'running' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, CASE WHEN j.status IN ('running','pending') THEN j.run_at ELSE -j.finished_at END LIMIT 150",
      a.workspaceId,
    );
  return c.json(a.accountIds ? r.filter((x) => !x.account_id || a.accountIds!.includes(x.account_id)) : r);
});
w.get('/queue', async (c) =>
  c.json(await all(c.env, 'SELECT * FROM queue_slots WHERE workspace_id=? ORDER BY weekday,minute', c.get('a').workspaceId)),
);
w.put('/queue', async (c) => {
  const a = c.get('a');
  need(a, 'post.publish');
  const i = await body(
    c,
    z.array(z.object({ weekday: z.number().int().min(0).max(6), minute: z.number().int().min(0).max(1439) })).max(100),
  );
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM queue_slots WHERE workspace_id=?').bind(a.workspaceId),
    ...i.map((x) => insertStmt(c.env, 'queue_slots', { id: id('slt'), workspace_id: a.workspaceId, ...x }, 'ON CONFLICT DO NOTHING')),
  ]);
  return c.json({ ok: true });
});

// ---- media
const MIME: Record<string, 'image' | 'video'> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/webm': 'video',
};
const thumb = z
  .string()
  .max(120000)
  .regex(/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/)
  .nullish();
const pubMedia = (m: any) => ({ ...m, tags: J(m.tags, []) });
w.get('/media', async (c) => {
  const a = c.get('a'),
    q = c.req.query(),
    cond = ['m.workspace_id=?', "m.status='ready'"],
    v: any[] = [a.workspaceId];
  if (q.kind) {
    cond.push('m.kind=?');
    v.push(q.kind);
  }
  if (q.folder) {
    cond.push('m.folder_id=?');
    v.push(q.folder);
  }
  if (q.collection) {
    cond.push('m.id IN (SELECT media_id FROM collection_items WHERE collection_id=?)');
    v.push(q.collection);
  }
  if (q.favorite) cond.push('m.favorite=1');
  if (q.ids) {
    const x = q.ids.split(',').slice(0, 100);
    cond.push(`m.id IN (${marks(x)})`);
    v.push(...x);
  }
  if (q.q) {
    const l = '%' + q.q.slice(0, 80).replace(/[\\%_]/g, '\\$&') + '%';
    cond.push("(m.name LIKE ? ESCAPE '\\' OR m.tags LIKE ? ESCAPE '\\' OR m.alt LIKE ? ESCAPE '\\')");
    v.push(l, l, l);
  }
  const r = await all(c.env, `SELECT m.* FROM media m WHERE ${cond.join(' AND ')} ORDER BY m.created_at DESC LIMIT 200`, ...v),
    u = await one(c.env, "SELECT COALESCE(SUM(size),0) s FROM media WHERE workspace_id=? AND status='ready'", a.workspaceId);
  return c.json({ items: r.map(pubMedia), used: u!.s });
});
w.post('/media', async (c) => {
  const a = c.get('a');
  need(a, 'media.manage');
  const max = Number(c.env.MAX_UPLOAD_MB || 200) * 1048576,
    i = await body(
      c,
      z.object({
        name: s(200, 1),
        mime: z.string(),
        size: z.number().int().positive(),
        width: z.number().int().nullish(),
        height: z.number().int().nullish(),
        duration: z.number().nullish(),
        sha256: z.string().max(64).nullish(),
        thumb,
        folderId: z.string().nullish(),
        alt: s(1500).default(''),
      }),
    );
  const kind = MIME[i.mime];
  if (!kind) throw bad('Use a JPEG, PNG, WebP, GIF, MP4, MOV or WebM file.');
  if (i.size > max) throw bad(`The file is larger than ${max / 1048576} MB.`);
  const dup =
    i.sha256 &&
    (await one(
      c.env,
      "SELECT * FROM media WHERE workspace_id=? AND sha256=? AND size=? AND status='ready'",
      a.workspaceId,
      i.sha256,
      i.size,
    ));
  if (dup) return c.json({ duplicate: true, media: pubMedia(dup) });
  const used = (await one(c.env, 'SELECT COALESCE(SUM(size),0) s FROM media'))!.s;
  if (used + i.size > 4.5 * 1073741824)
    throw new AppError(507, 'The free storage of 5 GB is nearly full. Delete some media first.', 'storage_full');
  const mid = id('med');
  await insert(c.env, 'media', {
    id: mid,
    workspace_id: a.workspaceId,
    name: i.name.replace(/[\\/\0-\x1f]/g, '_'),
    kind,
    mime: i.mime,
    size: i.size,
    width: i.width,
    height: i.height,
    duration: i.duration,
    sha256: i.sha256,
    thumb: i.thumb,
    folder_id: i.folderId,
    alt: i.alt,
    created_by: a.userId,
    created_at: now(),
  });
  return c.json({ id: mid, chunk: CHUNK, chunks: Math.ceil(i.size / CHUNK) });
});
w.get('/media/:id/upload', async (c) => {
  await mine(c, 'media', 'File');
  return c.json(await mediaStatus(c.env, c.req.param('id')));
});
w.put('/media/:id/chunks/:n', async (c) => {
  need(c.get('a'), 'media.manage');
  const m = await mine(c, 'media', 'File'),
    n = Number(c.req.param('n'));
  if (m.status !== 'uploading') throw bad('This file is already complete.');
  const last = Math.ceil(m.size / CHUNK) - 1,
    b = await c.req.arrayBuffer();
  if (!Number.isInteger(n) || n < 0 || n > last || b.byteLength !== (n === last ? m.size - last * CHUNK : CHUNK))
    throw bad('This part has the wrong size.');
  const r = await putChunk(c.env, m.id, n, b);
  if (!r.ok) throw new AppError(500, 'The part could not be stored.');
  return c.json({ ok: true });
});
/** The first bytes must match the declared type, so a renamed file cannot pose as an image. */
function sniff(b: Uint8Array): string {
  const h = [...b.slice(0, 12)].map((x) => x.toString(16).padStart(2, '0')).join(''),
    t = String.fromCharCode(...b.slice(0, 12));
  if (h.startsWith('ffd8ff')) return 'image/jpeg';
  if (h.startsWith('89504e47')) return 'image/png';
  if (t.startsWith('GIF8')) return 'image/gif';
  if (t.startsWith('RIFF') && t.slice(8) === 'WEBP') return 'image/webp';
  if (h.startsWith('1a45dfa3')) return 'video/webm';
  if (t.slice(4, 8) === 'ftyp') return t.slice(8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  return '';
}
w.post('/media/:id/complete', async (c) => {
  const a = c.get('a');
  need(a, 'media.manage');
  const m = await mine(c, 'media', 'File');
  if (m.status === 'ready') return c.json(pubMedia(m));
  const st = await mediaStatus(c.env, m.id);
  if (st.size !== m.size) throw new AppError(409, 'The upload is not complete.', 'incomplete');
  const t = sniff(new Uint8Array(await new Response(await readMedia(c.env, m.id, 0, Math.min(63, m.size - 1))).arrayBuffer()));
  if (!t || MIME[t] !== m.kind) {
    await deleteMedia(c.env, m.id);
    await run(c.env, 'DELETE FROM media WHERE id=?', m.id);
    throw bad('The file’s contents do not match its type.');
  }
  await update(c.env, 'media', { id: m.id }, { status: 'ready', mime: t });
  await emit(c.env, a.workspaceId, 'media.uploaded', {
    mediaId: m.id,
    name: m.name,
    kind: m.kind,
    folderId: m.folder_id,
    folder: m.folder_id ? (await one(c.env, 'SELECT name FROM folders WHERE id=?', m.folder_id))?.name : null,
    text: m.name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' '),
  });
  return c.json(pubMedia({ ...m, status: 'ready', mime: t }));
});
w.patch('/media/:id', async (c) => {
  const a = c.get('a');
  need(a, 'media.manage');
  await mine(c, 'media', 'File');
  const i = await body(
    c,
    z.object({
      name: s(200, 1).optional(),
      alt: s(1500).optional(),
      tags: z.array(s(40, 1)).max(30).optional(),
      favorite: z.boolean().optional(),
      folderId: z.string().nullable().optional(),
      thumb,
      transcript: s(200000).optional(),
    }),
  );
  if (i.folderId && !(await one(c.env, 'SELECT 1 x FROM folders WHERE id=? AND workspace_id=?', i.folderId, a.workspaceId)))
    throw notFound('Folder');
  await update(
    c.env,
    'media',
    { id: c.req.param('id') },
    {
      name: i.name,
      alt: i.alt,
      tags: i.tags && JSON.stringify(i.tags),
      favorite: i.favorite,
      folder_id: i.folderId,
      thumb: i.thumb ?? undefined,
      transcript: i.transcript,
    },
  );
  return c.json(pubMedia(await mine(c, 'media', 'File')));
});
w.delete('/media/:id', async (c) => {
  const a = c.get('a');
  need(a, 'media.manage');
  const m = await mine(c, 'media', 'File'),
    l = `%"${m.id}"%`,
    u = await one(
      c.env,
      "SELECT 1 x FROM posts p LEFT JOIN targets t ON t.post_id=p.id WHERE p.workspace_id=? AND p.status IN ('scheduled','processing','publishing') AND (p.media LIKE ? OR t.media LIKE ? OR t.options LIKE ?) LIMIT 1",
      a.workspaceId,
      l,
      l,
      l,
    );
  if (u) throw new AppError(409, 'A scheduled post uses this file. Remove it from the post first.', 'in_use');
  await run(c.env, 'DELETE FROM media WHERE id=?', m.id);
  await run(c.env, 'DELETE FROM collection_items WHERE media_id=?', m.id);
  await deleteMedia(c.env, m.id);
  return c.json({ ok: true });
});
w.get('/folders', async (c) =>
  c.json(await all(c.env, 'SELECT * FROM folders WHERE workspace_id=? ORDER BY name', c.get('a').workspaceId)),
);
w.post('/folders', async (c) => {
  const a = c.get('a');
  need(a, 'media.manage');
  const i = await body(c, z.object({ name: s(80, 1), kind: z.enum(['folder', 'collection']).default('folder') })),
    r = { id: id('fld'), workspace_id: a.workspaceId, ...i };
  await insert(c.env, 'folders', r);
  return c.json(r);
});
w.delete('/folders/:id', async (c) => {
  need(c.get('a'), 'media.manage');
  await mine(c, 'folders', 'Folder');
  await run(c.env, 'DELETE FROM folders WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});
w.post('/folders/:id/items', async (c) => {
  const a = c.get('a');
  need(a, 'media.manage');
  await mine(c, 'folders', 'Collection');
  const i = await body(c, z.object({ mediaIds: z.array(z.string()).max(200), remove: z.boolean().default(false) }));
  const ok = (await P.mediaRows(c.env, a.workspaceId, i.mediaIds)).map((m) => m.id);
  if (ok.length)
    await c.env.DB.batch(
      ok.map((m) =>
        c.env.DB.prepare(
          i.remove
            ? 'DELETE FROM collection_items WHERE collection_id=? AND media_id=?'
            : 'INSERT OR IGNORE INTO collection_items(collection_id,media_id) VALUES(?,?)',
        ).bind(c.req.param('id'), m),
      ),
    );
  return c.json({ ok: true });
});

// ---- campaigns, brands, templates, tasks
const Camp = z.object({
  name: s(100, 1),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .default('#257de0'),
  goal: s(1000).default(''),
  ownerId: z.string().nullish(),
  startsAt: z.number().nullish(),
  endsAt: z.number().nullish(),
  utm: z.record(z.string(), z.string().max(200)).default({}),
});
const campRow = (i: any) => ({
  name: i.name,
  color: i.color,
  goal: i.goal,
  owner_id: i.ownerId ?? null,
  starts_at: i.startsAt ?? null,
  ends_at: i.endsAt ?? null,
  utm: JSON.stringify(i.utm),
});
w.get('/campaigns', async (c) =>
  c.json(
    (
      await all(
        c.env,
        "SELECT c.*,u.name owner,(SELECT COUNT(*) FROM posts p WHERE p.campaign_id=c.id) posts,(SELECT COUNT(*) FROM posts p WHERE p.campaign_id=c.id AND p.status='published') published,(SELECT COUNT(*) FROM posts p WHERE p.campaign_id=c.id AND p.status='scheduled') scheduled FROM campaigns c LEFT JOIN users u ON u.id=c.owner_id WHERE c.workspace_id=? ORDER BY c.created_at DESC",
        c.get('a').workspaceId,
      )
    ).map((x) => ({ ...x, utm: J(x.utm, {}) })),
  ),
);
w.post('/campaigns', async (c) => {
  const a = c.get('a');
  need(a, 'campaign.manage');
  const r = { id: id('cmp'), workspace_id: a.workspaceId, ...campRow(await body(c, Camp)), created_at: now() };
  await insert(c.env, 'campaigns', { ...r, owner_id: r.owner_id ?? a.userId });
  return c.json(r);
});
w.patch('/campaigns/:id', async (c) => {
  need(c.get('a'), 'campaign.manage');
  const o = await mine(c, 'campaigns', 'Campaign'),
    r = campRow(await body(c, Camp));
  await update(c.env, 'campaigns', { id: o.id }, { ...r, started: r.starts_at && r.starts_at > now() ? 0 : o.started });
  return c.json({ ok: true });
});
w.delete('/campaigns/:id', async (c) => {
  need(c.get('a'), 'campaign.manage');
  await mine(c, 'campaigns', 'Campaign');
  await run(c.env, 'DELETE FROM campaigns WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});
/** Small resources share one definition: table, permission, fields. */
function crud(
  path: string,
  table: string,
  perm: string,
  what: string,
  sch: z.ZodObject<any>,
  order = 'created_at DESC',
  extra: (a: Actor) => any = () => ({}),
) {
  const enc = (o: any) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v && typeof v === 'object' ? JSON.stringify(v) : v])),
    dec = (r: any) =>
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [
          k,
          typeof v === 'string' && /^[[{]/.test(v) && k !== 'body' && k !== 'name' && k !== 'template' ? J(v, v) : v,
        ]),
      );
  w.get(path, async (c) =>
    c.json((await all(c.env, `SELECT * FROM ${table} WHERE workspace_id=? ORDER BY ${order} LIMIT 500`, c.get('a').workspaceId)).map(dec)),
  );
  w.post(path, async (c) => {
    const a = c.get('a');
    need(a, perm);
    const r = { id: id(table.slice(0, 3)), workspace_id: a.workspaceId, ...enc(await body(c, sch)), ...extra(a) };
    await insert(c.env, table, r);
    return c.json(dec(r));
  });
  w.patch(`${path}/:id`, async (c) => {
    need(c.get('a'), perm);
    await mine(c, table, what);
    await update(c.env, table, { id: c.req.param('id') }, enc(await body(c, sch.partial())));
    return c.json(dec(await mine(c, table, what)));
  });
  w.delete(`${path}/:id`, async (c) => {
    need(c.get('a'), perm);
    await mine(c, table, what);
    await run(c.env, `DELETE FROM ${table} WHERE id=?`, c.req.param('id'));
    return c.json({ ok: true });
  });
}
crud(
  '/brands',
  'brands',
  'settings.manage',
  'Brand',
  z.object({ name: s(80, 1), color: z.string().regex(/^#[0-9a-f]{6}$/i), voice: s(2000) }),
  'created_at',
  () => ({ created_at: now() }),
);
crud(
  '/templates',
  'templates',
  'post.create',
  'Template',
  z.object({ kind: z.enum(['caption', 'hashtags', 'post']), name: s(100, 1), body: s(20000, 1) }),
  'name',
  () => ({ created_at: now() }),
);
crud(
  '/tasks',
  'tasks',
  'post.create',
  'Task',
  z
    .object({
      title: s(200, 1),
      assignee: z.string().nullable(),
      post_id: z.string().nullable(),
      due_at: z.number().nullable(),
      done: z.boolean(),
    })
    .partial({ assignee: true, post_id: true, due_at: true, done: true }),
  'done,due_at IS NULL,due_at',
  (a) => ({ created_by: a.userId, created_at: now() }),
);
crud(
  '/report-templates',
  'report_templates',
  'analytics.view',
  'Template',
  z.object({ name: s(100, 1), config: z.record(z.string(), z.any()) }),
  'name',
);
w.post('/comments', async (c) => {
  const a = c.get('a'),
    i = await body(c, z.object({ type: z.enum(['post', 'conversation']), id: z.string(), body: s(2000, 1) }));
  if (
    !(await one(
      c.env,
      `SELECT 1 x FROM ${i.type === 'post' ? 'posts' : 'conversations'} WHERE id=? AND workspace_id=?`,
      i.id,
      a.workspaceId,
    ))
  )
    throw notFound();
  if (i.type === 'post') await P.guardPost(c.env, a, i.id, true);
  else if (a.accountIds) needAccount(a, (await one(c.env, 'SELECT account_id FROM conversations WHERE id=?', i.id))!.account_id);
  const r = {
    id: id('cmt'),
    workspace_id: a.workspaceId,
    subject_type: i.type,
    subject_id: i.id,
    user_id: a.userId,
    body: i.body.trim(),
    at: now(),
  };
  await insert(c.env, 'comments', r);
  if (i.type === 'post') {
    const p = (await one(c.env, 'SELECT created_by FROM posts WHERE id=?', i.id))!;
    if (p.created_by && p.created_by !== a.userId)
      await notify(c.env, a.workspaceId, {
        kind: 'comment',
        title: `${a.name} commented on your post`,
        body: i.body.slice(0, 120),
        link: '/compose/' + i.id,
        users: [p.created_by],
      });
  }
  return c.json({ ...r, name: a.name });
});

// ---- analytics, competitors, reports
const range = async (c: any) => {
  const q = c.req.query(),
    D = /^\d{4}-\d\d-\d\d$/,
    to = D.test(q.to ?? '') ? q.to : await today(c.env, c.get('a').workspaceId),
    from = D.test(q.from ?? '') ? q.from : addDays(to, -29);
  if (from > to) throw bad('The start date is after the end date.');
  const a: Actor = c.get('a'),
    sel = q.accounts ? q.accounts.split(',') : null;
  return { from, to, accounts: a.accountIds ? (sel ?? a.accountIds).filter((x: string) => a.accountIds!.includes(x)) : sel };
};
w.get('/analytics', async (c) => {
  need(c.get('a'), 'analytics.view');
  return c.json(await analytics(c.env, c.get('a').workspaceId, await range(c)));
});
w.get('/analytics/best-times', async (c) => c.json(await bestTimes(c.env, c.get('a').workspaceId, (await range(c)).accounts)));
w.get('/competitors', async (c) => {
  need(c.get('a'), 'analytics.view');
  return c.json(await competitorData(c.env, c.get('a').workspaceId));
});
w.post('/competitors', async (c) => {
  const a = c.get('a');
  need(a, 'competitor.manage');
  const i = await body(c, z.object({ platform: s(30, 1), handle: s(200, 1), group: s(60).default('') }));
  if (!mustProvider(i.platform).competitor) throw bad(`${platform(i.platform).name} does not share other accounts’ data.`);
  const r = {
    id: id('cpt'),
    workspace_id: a.workspaceId,
    platform: i.platform,
    handle: i.handle.trim(),
    group_name: i.group.trim(),
    created_at: now(),
  };
  await insert(c.env, 'competitors', r);
  await enqueue(c.env, { kind: 'competitor', ws: a.workspaceId, ref: r.id, dedupe: 'comp:' + r.id, max: 2 });
  await kick(c.env);
  return c.json(r);
});
w.patch('/competitors/:id', async (c) => {
  need(c.get('a'), 'competitor.manage');
  await mine(c, 'competitors', 'Competitor');
  const i = await body(c, z.object({ group: s(60) }));
  await update(c.env, 'competitors', { id: c.req.param('id') }, { group_name: i.group.trim() });
  return c.json({ ok: true });
});
w.post('/competitors/:id/sync', async (c) => {
  const a = c.get('a');
  need(a, 'competitor.manage');
  await mine(c, 'competitors', 'Competitor');
  await rateLimit(c.env, 'comp:' + c.req.param('id'), 6, 6e5);
  await enqueue(c.env, { kind: 'competitor', ws: a.workspaceId, ref: c.req.param('id'), dedupe: 'comp:' + c.req.param('id'), max: 2 });
  await kick(c.env);
  return c.json({ ok: true });
});
w.delete('/competitors/:id', async (c) => {
  need(c.get('a'), 'competitor.manage');
  await mine(c, 'competitors', 'Competitor');
  await run(c.env, 'DELETE FROM competitors WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});
w.get('/reports', async (c) => {
  need(c.get('a'), 'analytics.view');
  return c.json(
    await all(
      c.env,
      'SELECT r.id,r.name,r.created_at,u.name author FROM reports r LEFT JOIN users u ON u.id=r.created_by WHERE r.workspace_id=? ORDER BY r.created_at DESC LIMIT 200',
      c.get('a').workspaceId,
    ),
  );
});
w.post('/reports', async (c) => {
  const i = await body(
    c,
    z.object({
      name: s(120, 1),
      kind: z.enum(['overview', 'platforms', 'content', 'competitors', 'campaign']),
      from: s(10).optional(),
      to: s(10).optional(),
      accounts: z.array(z.string()).nullish(),
      campaignId: z.string().nullish(),
      sections: z.array(z.string()).optional(),
      note: s(3000).optional(),
    }),
  );
  return c.json(await buildReport(c.env, c.get('a'), i));
});
w.get('/reports/:id', async (c) => {
  need(c.get('a'), 'analytics.view');
  const r = await mine(c, 'reports', 'Report');
  return c.json({ ...r, data: J(r.data, {}), config: J(r.config, {}) });
});
w.delete('/reports/:id', async (c) => {
  need(c.get('a'), 'analytics.view');
  await mine(c, 'reports', 'Report');
  await run(c.env, 'DELETE FROM reports WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});

// ---- inbox
const pubConv = (x: any) => {
  const { reply_ref, ...r } = x;
  return { ...r, labels: J(x.labels, []) };
};
w.get('/inbox', async (c) => {
  const a = c.get('a'),
    q = c.req.query(),
    cond = ['v.workspace_id=?'],
    v: any[] = [a.workspaceId];
  for (const [k, col] of [
    ['status', 'v.status'],
    ['account', 'v.account_id'],
    ['platform', 'a.platform'],
    ['kind', 'v.kind'],
    ['priority', 'v.priority'],
    ['assignee', 'v.assignee'],
  ])
    if (q[k]) {
      cond.push(col + '=?');
      v.push(q[k]);
    }
  if (q.unread) cond.push('v.unread=1');
  if (q.q) {
    const l = '%' + q.q.slice(0, 80).replace(/[\\%_]/g, '\\$&') + '%';
    cond.push("(v.snippet LIKE ? ESCAPE '\\' OR v.author LIKE ? ESCAPE '\\')");
    v.push(l, l);
  }
  return c.json(
    vis(
      a,
      await all(
        c.env,
        `SELECT v.*,a.platform,a.name account_name,u.name assignee_name FROM conversations v JOIN accounts a ON a.id=v.account_id LEFT JOIN users u ON u.id=v.assignee WHERE ${cond.join(' AND ')} ORDER BY v.last_at DESC LIMIT 200`,
        ...v,
      ),
    ).map(pubConv),
  );
});
w.get('/inbox/:id', async (c) => {
  const r = await mine(c, 'conversations', 'Conversation');
  needAccount(c.get('a'), r.account_id);
  if (r.unread) await update(c.env, 'conversations', { id: r.id }, { unread: 0 });
  return c.json({
    ...pubConv({ ...r, unread: 0 }),
    messages: await all(c.env, 'SELECT * FROM messages WHERE conversation_id=? ORDER BY at', r.id),
    notes: await all(
      c.env,
      'SELECT k.id,k.body,k.at,u.name FROM comments k JOIN users u ON u.id=k.user_id WHERE k.subject_id=? ORDER BY k.at',
      r.id,
    ),
  });
});
w.patch('/inbox/:id', async (c) => {
  const a = c.get('a');
  need(a, 'inbox.reply');
  const r = await mine(c, 'conversations', 'Conversation');
  needAccount(a, r.account_id);
  const i = await body(
    c,
    z.object({
      status: z.enum(['open', 'done']).optional(),
      unread: z.boolean().optional(),
      assignee: z.string().nullable().optional(),
      labels: z.array(s(40, 1)).max(20).optional(),
      priority: z.enum(['low', 'normal', 'high']).optional(),
    }),
  );
  if (i.assignee && !(await one(c.env, 'SELECT 1 x FROM members WHERE workspace_id=? AND user_id=?', a.workspaceId, i.assignee)))
    throw notFound('Member');
  await update(c.env, 'conversations', { id: r.id }, { ...i, labels: i.labels && JSON.stringify(i.labels) });
  if (i.assignee && i.assignee !== a.userId)
    await notify(c.env, a.workspaceId, {
      kind: 'inbox',
      title: `${a.name} assigned you a conversation`,
      body: r.snippet.slice(0, 120),
      link: '/inbox',
      users: [i.assignee],
    });
  return c.json({ ok: true });
});
w.post('/inbox/:id/reply', async (c) => {
  const a = c.get('a');
  need(a, 'inbox.reply');
  const r = await mine(c, 'conversations', 'Conversation');
  needAccount(a, r.account_id);
  const i = await body(c, z.object({ text: s(5000, 1) })),
    acc = (await one(c.env, 'SELECT * FROM accounts WHERE id=?', r.account_id))!,
    p = providers[acc.platform];
  if (!p.reply) throw bad('This network does not allow replies through its API.');
  const o = await p.reply(await accountCtx(c.env, acc, await base(c.env)), J(r.reply_ref, {}), i.text.trim());
  const m = { id: id('msg'), conversation_id: r.id, remote_id: o.id, direction: 'out', author: a.name, text: i.text.trim(), at: now() };
  await insert(c.env, 'messages', m);
  await update(c.env, 'conversations', { id: r.id }, { unread: 0 });
  await audit(c.env, a, 'inbox.reply', r.id);
  return c.json(m);
});
w.post('/inbox/:id/suggest', async (c) => {
  const a = c.get('a');
  need(a, 'ai.use');
  const r = await mine(c, 'conversations', 'Conversation'),
    m = await all(c.env, 'SELECT direction,author,text FROM messages WHERE conversation_id=? ORDER BY at', r.id);
  return c.json(
    await completeJson(
      c.env,
      a.workspaceId,
      GUARD,
      `Suggest 3 short replies the brand could send, and classify the sender's sentiment. JSON object {"replies": [3 strings], "sentiment": "positive"|"neutral"|"negative"}.\n<data>${JSON.stringify({ post: r.context, conversation: m })}</data>`,
      (v) => {
        if (!Array.isArray(v?.replies) || !['positive', 'neutral', 'negative'].includes(v.sentiment)) throw new Error('missing fields');
        return { replies: v.replies.map(String).slice(0, 3), sentiment: v.sentiment };
      },
    ).then(async (v) => {
      await update(c.env, 'conversations', { id: r.id }, { sentiment: v.sentiment });
      return v;
    }),
  );
});

// ---- AI
w.get('/ai', async (c) => {
  const a = c.get('a'),
    k = await aiConfig(c.env, a.workspaceId),
    u = await one(c.env, 'SELECT calls FROM ai_usage WHERE workspace_id=? AND day=?', a.workspaceId, dayKey(now()));
  return c.json({
    configured: !!k,
    provider: k?.provider ?? null,
    model: k?.model ?? null,
    base: k?.base ?? null,
    hasKey: !!k?.key,
    callsToday: u?.calls ?? 0,
    hosted: !!c.env.AI,
    providers: AI_PROVIDERS,
    tools: Object.entries(TOOLS).map(([i, t]) => ({ id: i, name: t.name, hint: t.hint })),
    agents: AGENTS.map(({ run: _r, ...g }) => g),
    pipelines: PIPELINES,
  });
});
w.put('/ai', async (c) => {
  const a = c.get('a');
  need(a, 'settings.manage');
  const i = await body(
    c,
    z.object({
      provider: z.enum(['workers', 'openai', 'anthropic', 'ollama']),
      model: s(200, 1),
      base: s(500).default(''),
      key: s(500).optional(),
    }),
  );
  if (i.base) safeUrl(c.env, i.base);
  if (['openai', 'ollama'].includes(i.provider) && !i.base) throw bad('Enter the service address.');
  const old = await one(c.env, 'SELECT provider,base_url,key_enc FROM ai_settings WHERE workspace_id=?', a.workspaceId),
    keep = !i.key && old?.provider === i.provider && (old?.base_url ?? '') === i.base;
  /* never send a saved key to a new address */ await run(
    c.env,
    'INSERT INTO ai_settings(workspace_id,provider,base_url,model,key_enc) VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET provider=excluded.provider,base_url=excluded.base_url,model=excluded.model,key_enc=excluded.key_enc',
    a.workspaceId,
    i.provider,
    i.base || null,
    i.model.trim(),
    i.key ? await seal(c.env, i.key.trim(), 'ai:' + a.workspaceId) : keep ? old!.key_enc : null,
  );
  await audit(c.env, a, 'ai.configure', i.provider);
  return c.json({ ok: true });
});
w.post('/ai/test', async (c) => {
  need(c.get('a'), 'settings.manage');
  return c.json({
    answer: await complete(
      c.env,
      c.get('a').workspaceId,
      'Reply with the single word: ready',
      [{ role: 'user', content: 'Are you there?' }],
      200,
    ),
  });
});
w.post('/ai/generate', async (c) => {
  const a = c.get('a');
  need(a, 'ai.use');
  return c.json(
    await generate(
      c.env,
      a,
      await body(
        c,
        z.object({ tool: s(30, 1), prompt: s(24000, 1), tone: s(100).optional(), language: s(60).optional(), platform: s(30).optional() }),
      ),
    ),
  );
});
w.post('/ai/adapt', async (c) => {
  const a = c.get('a');
  need(a, 'ai.use');
  const i = await body(c, z.object({ text: s(12000, 1), platforms: z.array(z.string()).min(1).max(14) }));
  return c.json(await adapt(c.env, a.workspaceId, i.text, i.platforms));
});
w.post('/ai/transcribe', async (c) => {
  const a = c.get('a');
  need(a, 'ai.use');
  await rateLimit(c.env, 'tr:' + a.workspaceId, 60, 36e5);
  const b = await c.req.arrayBuffer();
  if (b.byteLength > 6e6 || b.byteLength < 100) throw bad('Send up to three minutes of audio at a time.');
  return c.json(await transcribe(c.env, b));
});
w.post('/ai/image', async (c) => {
  const a = c.get('a');
  need(a, 'ai.use');
  await rateLimit(c.env, 'img:' + a.workspaceId, 20, 36e5);
  const i = await body(c, z.object({ prompt: s(2000, 1) }));
  return new Response((await image(c.env, i.prompt)) as any, { headers: { 'content-type': 'image/jpeg' } });
});
/** The assistant sees computed facts and the schedule. It can propose actions; only the person can run them. */
w.post('/ai/assistant', async (c) => {
  const a = c.get('a');
  need(a, 'ai.use');
  const i = await body(
      c,
      z.object({
        messages: z
          .array(z.object({ role: z.enum(['user', 'assistant']), content: s(6000, 1) }))
          .min(1)
          .max(20),
      }),
    ),
    f = a.permissions.includes('analytics.view') ? await facts(c.env, a.workspaceId, a.accountIds) : null,
    W = (await one(c.env, 'SELECT timezone FROM workspaces WHERE id=?', a.workspaceId))!;
  const up = await all(
      c.env,
      "SELECT id,title,body,status,scheduled_at FROM posts WHERE workspace_id=? AND ((status='scheduled' AND scheduled_at>?) OR status IN ('draft','ready')) ORDER BY scheduled_at IS NULL,scheduled_at LIMIT 25",
      a.workspaceId,
      now(),
    ),
    sched = up.map(
      (p) =>
        `${p.status}${p.scheduled_at && p.status === 'scheduled' ? ' ' + utcToZoned(p.scheduled_at, W.timezone) : ''}: ${(p.title || p.body).slice(0, 80)}`,
    ),
    lines = f?.lines ?? ['This person may not view analytics.'];
  const camp = (await all(c.env, 'SELECT name,goal FROM campaigns WHERE workspace_id=? LIMIT 10', a.workspaceId)).map(
    (x) => `${x.name}: ${x.goal}`,
  );
  if (!(await aiConfig(c.env, a.workspaceId)))
    return c.json({
      answer: 'No AI model is set up, so here are the computed findings without commentary.',
      facts: lines,
      actions: [],
      computedOnly: true,
    });
  const r = await completeJson(
    c.env,
    a.workspaceId,
    `${GUARD}\nYou are the assistant inside a social media workspace. Base every statement about performance on FACTS, quote the figures, and say when something is not available. Today is ${utcToZoned(now(), W.timezone).replace('T', ' ')} (${W.timezone}). You cannot publish or change anything; you may propose drafts for the person to create.\nFACTS:\n${lines.join('\n')}\nSCHEDULE AND DRAFTS:\n${sched.join('\n') || 'empty'}\nCAMPAIGNS:\n${camp.join('\n') || 'none'}`,
    `Conversation:\n<data>${i.messages.map((m) => `${m.role}: ${m.content}`).join('\n')}</data>\nReturn a JSON object {"answer": string, "drafts": array of up to 5 {"title": string, "text": string}}. Leave drafts empty unless the person asked for content.`,
    (v) => {
      if (typeof v?.answer !== 'string') throw new Error('"answer" must be text');
      return {
        answer: v.answer,
        actions: (Array.isArray(v.drafts) ? v.drafts : [])
          .filter((d: any) => typeof d?.text === 'string')
          .slice(0, 5)
          .map((d: any) => ({ type: 'create_draft', title: String(d.title ?? '').slice(0, 100), text: d.text })),
      };
    },
    2500,
  );
  return c.json({ ...r, facts: lines });
});
w.get('/agent-runs', async (c) =>
  c.json(
    (await all(c.env, 'SELECT * FROM agent_runs WHERE workspace_id=? ORDER BY created_at DESC LIMIT 30', c.get('a').workspaceId)).map(
      (r) => ({ ...r, plan: J(r.plan, []), log: J(r.log, []), context: J(r.context, {}) }),
    ),
  ),
);
w.post('/agent-runs', async (c) => {
  const a = c.get('a');
  need(a, 'ai.use');
  return c.json({
    id: await startRun(
      c.env,
      a,
      await body(
        c,
        z.object({
          goal: s(4000, 1),
          pipeline: s(30).optional(),
          agents: z.array(z.string()).max(12).optional(),
          accounts: z.array(z.string()).max(30).optional(),
          campaignId: z.string().optional(),
          count: z.number().int().min(1).max(7).optional(),
        }),
      ),
    ),
  });
});
w.post('/agent-runs/:id/:act{approve|cancel|retry}', async (c) => {
  const a = c.get('a');
  need(a, 'ai.use');
  const r = await mine(c, 'agent_runs', 'Run'),
    act = c.req.param('act'),
    plan = J(r.plan, [] as any[]),
    x = J(r.context, {} as any);
  if (act === 'cancel') {
    await update(c.env, 'agent_runs', { id: r.id }, { status: 'cancelled', updated_at: now() });
    return c.json({ ok: true });
  }
  if (act === 'approve') {
    need(a, 'post.publish');
    if (r.status !== 'waiting') throw bad('This run is not waiting for approval.');
    x.approved = true;
  } else if (r.status !== 'failed') throw bad('Only failed runs can be retried.');
  plan[r.cursor].status = 'pending';
  await update(
    c.env,
    'agent_runs',
    { id: r.id },
    { status: 'running', plan: JSON.stringify(plan), context: JSON.stringify(x), updated_at: now() },
  );
  await enqueue(c.env, { kind: 'agent', ws: a.workspaceId, ref: r.id, max: 3 });
  await kick(c.env);
  return c.json({ ok: true });
});

// ---- automation
const Flow = z.object({
  name: s(100, 1),
  enabled: z.boolean().default(false),
  trigger: z.object({ type: z.enum(TRIGGERS.map((t) => t[0]) as any) }).passthrough(),
  conditions: z
    .array(z.object({ field: s(40, 1), op: z.enum(['is', 'is_not', 'contains', 'not_contains', 'gte', 'lte']), value: s(300) }))
    .max(10)
    .default([]),
  actions: z
    .array(z.object({ type: z.enum(ACTIONS.map((t) => t[0]) as any) }).passthrough())
    .min(1, 'add at least one action')
    .max(10),
  retries: z.number().int().min(0).max(3).default(2),
});
const pubFlow = (x: any) => ({ ...x, trigger: J(x.trigger, {}), conditions: J(x.conditions, []), actions: J(x.actions, []) });
const flowRow = (env: Env, a: Actor, i: z.infer<typeof Flow>) => {
  for (const x of i.actions as any[]) {
    if (x.type === 'call_webhook') safeUrl(env, String(x.url ?? ''));
    if (x.type === 'schedule_post') {
      need(a, 'post.publish');
      if (!x.accounts?.length) throw bad('Choose accounts for the scheduled post.');
    }
    (x.accounts ?? []).forEach((y: string) => needAccount(a, y));
    if (x.type === 'label_conversation' && !String(x.label ?? '').trim()) throw bad('Enter a label.');
  }
  if (['metric.threshold'].includes(i.trigger.type as any) && !(Number((i.trigger as any).value) > 0))
    throw bad('Enter the number of interactions.');
  return {
    name: i.name,
    enabled: i.enabled,
    trigger: JSON.stringify(i.trigger),
    conditions: JSON.stringify(i.conditions),
    actions: JSON.stringify(i.actions),
    retries: i.retries,
    updated_at: now(),
  };
};
w.get('/workflows', async (c) =>
  c.json(
    (
      await all(
        c.env,
        'SELECT w.*,(SELECT COUNT(*) FROM workflow_runs r WHERE r.workflow_id=w.id) runs FROM workflows w WHERE workspace_id=? ORDER BY created_at DESC',
        c.get('a').workspaceId,
      )
    ).map(pubFlow),
  ),
);
w.post('/workflows', async (c) => {
  const a = c.get('a');
  need(a, 'automation.manage');
  const r = {
    id: id('wfl'),
    workspace_id: a.workspaceId,
    ...flowRow(c.env, a, await body(c, Flow)),
    hook_token: token(),
    created_by: a.userId,
    created_at: now(),
  };
  await insert(c.env, 'workflows', r);
  return c.json(pubFlow(r));
});
w.put('/workflows/:id', async (c) => {
  const a = c.get('a');
  need(a, 'automation.manage');
  const o = await mine(c, 'workflows', 'Automation');
  await update(
    c.env,
    'workflows',
    { id: o.id },
    { ...flowRow(c.env, a, await body(c, Flow)), created_by: a.userId, hook_token: o.hook_token ?? token() },
  );
  return c.json(pubFlow(await mine(c, 'workflows', 'Automation')));
});
w.post('/workflows/:id/toggle', async (c) => {
  need(c.get('a'), 'automation.manage');
  const o = await mine(c, 'workflows', 'Automation');
  await update(c.env, 'workflows', { id: o.id }, { enabled: o.enabled ? 0 : 1, updated_at: now() });
  return c.json({ enabled: !o.enabled });
});
w.delete('/workflows/:id', async (c) => {
  need(c.get('a'), 'automation.manage');
  await mine(c, 'workflows', 'Automation');
  await run(c.env, 'DELETE FROM workflows WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});
w.get('/workflows/:id/runs', async (c) => {
  await mine(c, 'workflows', 'Automation');
  return c.json(
    (await all(c.env, 'SELECT * FROM workflow_runs WHERE workflow_id=? ORDER BY started_at DESC LIMIT 50', c.req.param('id'))).map((r) => ({
      ...r,
      log: J(r.log, []),
      event: J(r.event, {}),
    })),
  );
});
const Feed = z.object({
  url: httpUrl,
  name: s(100).default(''),
  account_ids: z.array(z.string()).max(30),
  mode: z.enum(['draft', 'publish', 'event']),
  template: s(2000, 1),
});
w.get('/feeds', async (c) =>
  c.json(
    (
      await all(
        c.env,
        'SELECT id,url,name,account_ids,mode,template,last_error,last_sync_at FROM feeds WHERE workspace_id=?',
        c.get('a').workspaceId,
      )
    ).map((f) => ({ ...f, account_ids: J(f.account_ids, []) })),
  ),
);
w.post('/feeds', async (c) => {
  const a = c.get('a');
  need(a, 'automation.manage');
  const i = await body(c, Feed);
  safeUrl(c.env, i.url);
  if (i.mode === 'publish') need(a, 'post.publish');
  i.account_ids.forEach((x) => needAccount(a, x));
  if (i.mode === 'publish' && !i.account_ids.length) throw bad('Choose at least one account.');
  const r = {
    id: id('fed'),
    workspace_id: a.workspaceId,
    ...i,
    account_ids: JSON.stringify(i.account_ids),
    created_by: a.userId,
    created_at: now(),
  };
  await insert(c.env, 'feeds', r);
  await enqueue(c.env, { kind: 'feed', ws: a.workspaceId, ref: r.id, dedupe: 'feed:' + r.id, max: 2 });
  await kick(c.env);
  return c.json({ id: r.id });
});
w.delete('/feeds/:id', async (c) => {
  need(c.get('a'), 'automation.manage');
  await mine(c, 'feeds', 'Feed');
  await run(c.env, 'DELETE FROM feeds WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});
const Ever = z.object({
  name: s(100, 1),
  account_ids: z.array(z.string()).min(1, 'choose at least one account').max(30),
  items: z.array(z.string()).min(1, 'choose at least one post').max(200),
  every_hours: z.number().int().min(1).max(2160),
  active: z.boolean(),
  start_at: z.number().optional(),
});
w.get('/evergreen', async (c) =>
  c.json(
    (await all(c.env, 'SELECT * FROM evergreen WHERE workspace_id=? ORDER BY created_at DESC', c.get('a').workspaceId)).map((e) => ({
      ...e,
      account_ids: J(e.account_ids, []),
      items: J(e.items, []),
    })),
  ),
);
w.post('/evergreen', async (c) => {
  const a = c.get('a');
  need(a, 'post.publish');
  const { start_at, ...i } = await body(c, Ever);
  i.account_ids.forEach((x) => needAccount(a, x));
  const r = {
    id: id('evg'),
    workspace_id: a.workspaceId,
    ...i,
    account_ids: JSON.stringify(i.account_ids),
    items: JSON.stringify(i.items),
    next_at: Math.max(start_at ?? 0, now()),
    created_by: a.userId,
    created_at: now(),
  };
  await insert(c.env, 'evergreen', r);
  return c.json({ id: r.id });
});
w.patch('/evergreen/:id', async (c) => {
  need(c.get('a'), 'post.publish');
  const o = await mine(c, 'evergreen', 'List'),
    i = await body(c, z.object({ active: z.boolean() }));
  await update(c.env, 'evergreen', { id: o.id }, { active: i.active, next_at: i.active ? Math.max(o.next_at ?? 0, now()) : o.next_at });
  return c.json({ ok: true });
});
w.delete('/evergreen/:id', async (c) => {
  need(c.get('a'), 'post.publish');
  await mine(c, 'evergreen', 'List');
  await run(c.env, 'DELETE FROM evergreen WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});

// ---- link in bio and tracked links
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,48}$/, 'use 2–49 lowercase letters, numbers or dashes');
const Bio = z.object({
  slug,
  title: s(80, 1),
  bio: s(500),
  avatar_media: z.string().nullable(),
  theme: z.enum(Object.keys(THEMES) as any),
  links: z.array(z.object({ id: s(30, 1), label: s(100, 1), url: httpUrl, on: z.boolean().default(true) })).max(50),
  published: z.boolean(),
});
w.get('/bio', async (c) => {
  const p = await all(c.env, 'SELECT * FROM bio_pages WHERE workspace_id=? ORDER BY created_at', c.get('a').workspaceId),
    h = p.length
      ? await all(
          c.env,
          `SELECT subject_id,item,day,n FROM hits WHERE subject_id IN (${marks(p)}) AND day>=?`,
          ...p.map((x) => x.id),
          dayKey(now() - 29 * 864e5),
        )
      : [];
  return c.json({ themes: THEMES, pages: p.map((x) => ({ ...x, links: J(x.links, []), hits: h.filter((y) => y.subject_id === x.id) })) });
});
w.post('/bio', async (c) => {
  const a = c.get('a');
  need(a, 'bio.manage');
  const i = await body(c, Bio),
    r = { id: id('bio'), workspace_id: a.workspaceId, ...i, links: JSON.stringify(i.links), created_at: now() };
  await insert(c.env, 'bio_pages', r);
  return c.json({ id: r.id });
});
w.put('/bio/:id', async (c) => {
  const a = c.get('a');
  need(a, 'bio.manage');
  await mine(c, 'bio_pages', 'Page');
  const i = await body(c, Bio);
  if (i.avatar_media && !(await P.mediaRows(c.env, a.workspaceId, [i.avatar_media])).length) throw notFound('Image');
  await update(c.env, 'bio_pages', { id: c.req.param('id') }, { ...i, links: JSON.stringify(i.links) });
  return c.json({ ok: true });
});
w.delete('/bio/:id', async (c) => {
  need(c.get('a'), 'bio.manage');
  await mine(c, 'bio_pages', 'Page');
  await run(c.env, 'DELETE FROM bio_pages WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});
w.get('/links', async (c) =>
  c.json(
    await all(
      c.env,
      'SELECT l.*,COALESCE(SUM(h.n),0) clicks FROM links l LEFT JOIN hits h ON h.subject_id=l.id WHERE l.workspace_id=? GROUP BY l.id ORDER BY l.created_at DESC LIMIT 300',
      c.get('a').workspaceId,
    ),
  ),
);
w.post('/links', async (c) => {
  const a = c.get('a');
  need(a, 'bio.manage');
  const i = await body(c, z.object({ url: httpUrl, label: s(100).default(''), slug: slug.optional(), campaignId: z.string().nullish() })),
    r = {
      id: id('lnk'),
      workspace_id: a.workspaceId,
      slug:
        i.slug ??
        token()
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 7),
      url: i.url,
      label: i.label,
      campaign_id: i.campaignId,
      created_at: now(),
    };
  await insert(c.env, 'links', r);
  return c.json({ ...r, clicks: 0, short: `${await base(c.env)}/l/${r.slug}` });
});
w.delete('/links/:id', async (c) => {
  need(c.get('a'), 'bio.manage');
  await mine(c, 'links', 'Link');
  await run(c.env, 'DELETE FROM links WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});

// ---- team
w.get('/team', async (c) => {
  const W = c.get('a').workspaceId;
  const [m, r, i] = await Promise.all([
    all(
      c.env,
      'SELECT u.id,u.name,u.email,m.role_id,m.account_ids,m.created_at,r.name role FROM members m JOIN users u ON u.id=m.user_id JOIN roles r ON r.id=m.role_id WHERE m.workspace_id=? ORDER BY m.created_at',
      W,
    ),
    all(c.env, 'SELECT * FROM roles WHERE workspace_id=? ORDER BY builtin DESC,rowid', W),
    all(
      c.env,
      'SELECT i.id,i.email,i.expires_at,r.name role FROM invites i JOIN roles r ON r.id=i.role_id WHERE i.workspace_id=? AND i.accepted_at IS NULL',
      W,
    ),
  ]);
  return c.json({
    members: m.map((x) => ({ ...x, account_ids: J(x.account_ids, null) })),
    roles: r.map((x) => ({ ...x, permissions: J(x.permissions, []) })),
    invites: c.get('a').permissions.includes('team.manage') ? i : [],
    permissions: PERMISSIONS,
  });
});
/** Nobody can hand out a permission they do not hold. */
const roleFor = async (c: any, rid: string) => {
  const a: Actor = c.get('a'),
    r = await one(c.env, 'SELECT * FROM roles WHERE id=? AND workspace_id=?', rid, a.workspaceId);
  if (!r) throw notFound('Role');
  if (J(r.permissions, [] as string[]).some((p) => !a.permissions.includes(p)))
    throw new AppError(403, 'You cannot give a role more access than you have.', 'forbidden');
  return r;
};
w.post('/team/invites', async (c) => {
  const a = c.get('a');
  need(a, 'team.manage');
  const i = await body(c, z.object({ email: z.string().email().max(200), roleId: z.string() })),
    r = await roleFor(c, i.roleId),
    t = token(),
    e = i.email.toLowerCase();
  if (await one(c.env, 'SELECT 1 x FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.email=?', a.workspaceId, e))
    throw bad('This person is already a member.');
  await run(c.env, 'DELETE FROM invites WHERE workspace_id=? AND email=? AND accepted_at IS NULL', a.workspaceId, e);
  await insert(c.env, 'invites', {
    id: id('inv'),
    workspace_id: a.workspaceId,
    email: e,
    role_id: r.id,
    token_hash: await sha256(t),
    expires_at: now() + 7 * 864e5,
    created_at: now(),
  });
  await audit(c.env, a, 'team.invite', e);
  return c.json({ link: `${await base(c.env)}/invite/${t}` });
});
w.delete('/team/invites/:id', async (c) => {
  need(c.get('a'), 'team.manage');
  await mine(c, 'invites', 'Invitation');
  await run(c.env, 'DELETE FROM invites WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});
const otherAdmin = async (c: any, uid: string) => {
  const r = await all(
    c.env,
    'SELECT m.user_id,r.permissions FROM members m JOIN roles r ON r.id=m.role_id WHERE m.workspace_id=?',
    c.get('a').workspaceId,
  );
  if (!r.some((x) => x.user_id !== uid && J(x.permissions, [] as string[]).includes('team.manage')))
    throw bad('A workspace needs at least one person who can manage the team.');
};
const outranks = async (c: any, uid: string) => {
  const a: Actor = c.get('a'),
    r = await one(
      c.env,
      'SELECT r.permissions FROM members m JOIN roles r ON r.id=m.role_id WHERE m.workspace_id=? AND m.user_id=?',
      a.workspaceId,
      uid,
    );
  if (!r) throw notFound('Member');
  if (J(r.permissions, [] as string[]).some((p) => !a.permissions.includes(p)))
    throw new AppError(403, 'You cannot change someone with more access than you.', 'forbidden');
};
w.patch('/team/:uid', async (c) => {
  const a = c.get('a'),
    uid = c.req.param('uid');
  need(a, 'team.manage');
  await outranks(c, uid);
  const i = await body(c, z.object({ roleId: z.string().optional(), accountIds: z.array(z.string()).nullable().optional() }));
  if (i.roleId) {
    const r = await roleFor(c, i.roleId);
    if (!J(r.permissions, [] as string[]).includes('team.manage')) await otherAdmin(c, uid);
  }
  await update(
    c.env,
    'members',
    { workspace_id: a.workspaceId, user_id: uid },
    { role_id: i.roleId, account_ids: i.accountIds === undefined ? undefined : i.accountIds ? JSON.stringify(i.accountIds) : null },
  );
  await audit(c.env, a, 'team.update', uid);
  return c.json({ ok: true });
});
w.delete('/team/:uid', async (c) => {
  const a = c.get('a'),
    uid = c.req.param('uid');
  if (uid !== a.userId) {
    need(a, 'team.manage');
    await outranks(c, uid);
  }
  await otherAdmin(c, uid);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM members WHERE workspace_id=? AND user_id=?').bind(a.workspaceId, uid),
    c.env.DB.prepare('DELETE FROM api_keys WHERE workspace_id=? AND user_id=?').bind(a.workspaceId, uid),
  ]);
  await audit(c.env, a, 'team.remove', uid);
  return c.json({ ok: true });
});
const Role = z.object({ name: s(40, 1), permissions: z.array(z.enum(PERMISSIONS.map((p) => p[0]) as any)).max(30) });
const within = (a: Actor, p: string[]) => {
  if (p.some((x) => !a.permissions.includes(x))) throw new AppError(403, 'You cannot give a role more access than you have.', 'forbidden');
};
w.post('/roles', async (c) => {
  const a = c.get('a');
  need(a, 'team.manage');
  const i = await body(c, Role);
  within(a, i.permissions);
  const r = { id: id('role'), workspace_id: a.workspaceId, name: i.name, permissions: JSON.stringify(i.permissions), builtin: 0 };
  await insert(c.env, 'roles', r);
  return c.json({ ...r, permissions: i.permissions });
});
w.patch('/roles/:id', async (c) => {
  const a = c.get('a');
  need(a, 'team.manage');
  const o = await mine(c, 'roles', 'Role');
  if (o.builtin) throw bad('Built-in roles cannot be changed. Create a new role instead.');
  await roleFor(c, o.id);
  const i = await body(c, Role);
  within(a, i.permissions);
  await update(c.env, 'roles', { id: o.id }, { name: i.name, permissions: JSON.stringify(i.permissions) });
  return c.json({ ok: true });
});
w.delete('/roles/:id', async (c) => {
  need(c.get('a'), 'team.manage');
  const o = await mine(c, 'roles', 'Role');
  if (o.builtin) throw bad('Built-in roles cannot be deleted.');
  if (await one(c.env, 'SELECT 1 x FROM members WHERE role_id=? UNION SELECT 1 FROM invites WHERE role_id=?', o.id, o.id))
    throw bad('Move everyone out of this role first.');
  await run(c.env, 'DELETE FROM roles WHERE id=?', o.id);
  return c.json({ ok: true });
});
w.get('/audit', async (c) => {
  need(c.get('a'), 'team.manage');
  return c.json(
    await all(
      c.env,
      'SELECT x.id,x.action,x.subject,x.detail,x.at,u.name FROM audit x LEFT JOIN users u ON u.id=x.user_id WHERE x.workspace_id=? ORDER BY x.at DESC LIMIT 200',
      c.get('a').workspaceId,
    ),
  );
});

// ---- settings, notifications, keys, webhooks, export
w.patch('/workspace', async (c) => {
  const a = c.get('a');
  need(a, 'settings.manage');
  const i = await body(
      c,
      z.object({
        name: s(80, 1).optional(),
        timezone: s(60).optional(),
        requireApproval: z.boolean().optional(),
        agentsCanSchedule: z.boolean().optional(),
      }),
    ),
    o = await P.settingsOf(c.env, a.workspaceId);
  if (i.timezone) tz(i.timezone);
  await update(
    c.env,
    'workspaces',
    { id: a.workspaceId },
    {
      name: i.name,
      timezone: i.timezone,
      settings: JSON.stringify({
        ...o,
        ...(i.requireApproval !== undefined ? { requireApproval: i.requireApproval } : {}),
        ...(i.agentsCanSchedule !== undefined ? { agentsCanSchedule: i.agentsCanSchedule } : {}),
      }),
    },
  );
  await audit(c.env, a, 'settings.update', undefined, JSON.stringify(i));
  return c.json({ ok: true });
});
w.delete('/workspace', async (c) => {
  const a = c.get('a');
  need(a, 'settings.manage');
  need(a, 'team.manage');
  const i = await body(c, z.object({ confirm: z.string() })),
    o = (await one(c.env, 'SELECT name FROM workspaces WHERE id=?', a.workspaceId))!;
  if (i.confirm !== o.name) throw bad('Type the workspace name exactly to delete it.');
  for (const m of await all(c.env, 'SELECT id FROM media WHERE workspace_id=?', a.workspaceId)) await deleteMedia(c.env, m.id);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM jobs WHERE workspace_id=?').bind(a.workspaceId),
    c.env.DB.prepare('DELETE FROM posts WHERE workspace_id=?').bind(a.workspaceId),
    c.env.DB.prepare('DELETE FROM members WHERE workspace_id=?').bind(a.workspaceId),
    c.env.DB.prepare('DELETE FROM invites WHERE workspace_id=?').bind(a.workspaceId),
    c.env.DB.prepare('DELETE FROM workspaces WHERE id=?').bind(a.workspaceId),
  ]);
  return c.json({ ok: true });
});
w.get('/notifications', async (c) => {
  const a = c.get('a');
  return c.json(
    await all(c.env, 'SELECT * FROM notifications WHERE user_id=? AND workspace_id=? ORDER BY at DESC LIMIT 50', a.userId, a.workspaceId),
  );
});
w.post('/notifications/read', async (c) => {
  const a = c.get('a');
  await run(
    c.env,
    'UPDATE notifications SET read_at=? WHERE user_id=? AND workspace_id=? AND read_at IS NULL',
    now(),
    a.userId,
    a.workspaceId,
  );
  return c.json({ ok: true });
});
w.get('/keys', async (c) =>
  c.json(
    (
      await all(
        c.env,
        'SELECT id,name,prefix,permissions,last_used_at,created_at FROM api_keys WHERE workspace_id=? AND user_id=?',
        c.get('a').workspaceId,
        c.get('a').userId,
      )
    ).map((k) => ({ ...k, permissions: J(k.permissions, []) })),
  ),
);
w.post('/keys', async (c) => {
  const a = c.get('a');
  if (a.via !== 'session') throw new AppError(403, 'Create keys while signed in.', 'forbidden');
  const i = await body(c, z.object({ name: s(80, 1), permissions: z.array(z.string()).min(1, 'choose at least one permission') }));
  within(a, i.permissions);
  const k = 'thira_' + token();
  await insert(c.env, 'api_keys', {
    id: id('key'),
    workspace_id: a.workspaceId,
    user_id: a.userId,
    name: i.name,
    key_hash: await sha256(k),
    prefix: k.slice(0, 12),
    permissions: JSON.stringify(i.permissions),
    created_at: now(),
  });
  await audit(c.env, a, 'key.create', i.name);
  return c.json({ key: k });
});
w.delete('/keys/:id', async (c) => {
  const a = c.get('a');
  await run(c.env, 'DELETE FROM api_keys WHERE id=? AND workspace_id=? AND user_id=?', c.req.param('id'), a.workspaceId, a.userId);
  return c.json({ ok: true });
});
w.get('/webhooks', async (c) =>
  c.json(
    (await all(c.env, 'SELECT id,url,events,active,last_status FROM webhooks WHERE workspace_id=?', c.get('a').workspaceId)).map((h) => ({
      ...h,
      events: J(h.events, []),
    })),
  ),
);
w.post('/webhooks', async (c) => {
  const a = c.get('a');
  need(a, 'settings.manage');
  const i = await body(
    c,
    z.object({ url: httpUrl, events: z.array(z.enum(TRIGGERS.map((t) => t[0]) as any)).min(1, 'choose at least one event') }),
  );
  safeUrl(c.env, i.url);
  const hid = id('whk'),
    sec = 'whsec_' + token();
  await insert(c.env, 'webhooks', {
    id: hid,
    workspace_id: a.workspaceId,
    url: i.url,
    secret_enc: await seal(c.env, sec, 'hook:' + hid),
    events: JSON.stringify(i.events),
    created_at: now(),
  });
  return c.json({ id: hid, secret: sec });
});
w.delete('/webhooks/:id', async (c) => {
  need(c.get('a'), 'settings.manage');
  await mine(c, 'webhooks', 'Webhook');
  await run(c.env, 'DELETE FROM webhooks WHERE id=?', c.req.param('id'));
  return c.json({ ok: true });
});
/** Portable backup. Secrets are never included. */
w.get('/export', async (c) => {
  const a = c.get('a');
  need(a, 'settings.manage');
  const W = a.workspaceId,
    o: any = {
      exportedAt: new Date().toISOString(),
      workspace: await one(c.env, 'SELECT id,name,timezone,settings FROM workspaces WHERE id=?', W),
      accounts: await all(c.env, 'SELECT id,platform,remote_id,name,username FROM accounts WHERE workspace_id=?', W),
      posts: await P.hydrate(c.env, W, await all(c.env, 'SELECT * FROM posts WHERE workspace_id=? ORDER BY created_at DESC LIMIT 5000', W)),
    };
  for (const t of ['brands', 'campaigns', 'templates', 'tasks', 'queue_slots', 'bio_pages', 'links', 'competitors', 'evergreen'])
    o[t] = await all(c.env, `SELECT * FROM ${t} WHERE workspace_id=?`, W);
  o.workflows = (await all(c.env, 'SELECT * FROM workflows WHERE workspace_id=?', W)).map(({ hook_token, ...x }) => x);
  o.media = await all(c.env, 'SELECT id,name,mime,size,width,height,alt,tags FROM media WHERE workspace_id=?', W);
  await audit(c.env, a, 'workspace.export');
  return new Response(JSON.stringify(o, null, 1), {
    headers: { 'content-type': 'application/json', 'content-disposition': 'attachment; filename="thira-backup.json"' },
  });
});

// Hono copies routes when mounting, so this must stay last.
app.route('/api', w);
