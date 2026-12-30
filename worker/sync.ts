import { Env, J, all, emit, id, insertStmt, kick, now, one, update, notify } from './lib';
import { accountCtx, providers, markExpired } from './providers';
import { ProviderError, RemotePost } from './providers/types';
import { dayKey } from '../shared/time';
import { PLATFORMS } from '../shared/platforms';
const sum = (...v: (number | null | undefined)[]) => v.reduce((a: number, x) => a + (x ?? 0), 0);

export async function syncAccount(env: Env, aid: string, base: string) {
  const a = await one(env, 'SELECT * FROM accounts WHERE id=?', aid);
  if (!a || a.status !== 'connected') return;
  const p = providers[a.platform],
    t = now(),
    errors: string[] = [];
  let c;
  try {
    c = await accountCtx(env, a, base);
  } catch (e: any) {
    await update(env, 'accounts', { id: aid }, { last_error: e.message, last_sync_at: t });
    throw e;
  }
  const part = async (label: string, f: () => Promise<void>) => {
    try {
      await f();
    } catch (e: any) {
      if (e instanceof ProviderError && e.kind === 'auth') {
        await markExpired(env, a, e.message);
        throw e;
      }
      errors.push(`${label}: ${e.message}`);
      if (!(e instanceof ProviderError)) console.error('sync', a.platform, e);
    }
  };
  if (p.metrics)
    await part('Profile metrics', async () => {
      const m = await p.metrics!(c);
      const cols = ['followers', 'following', 'posts', 'reach', 'impressions', 'views', 'profile_visits', 'link_clicks'] as const;
      await env.DB.prepare(
        `INSERT INTO account_metrics(account_id,day,${cols.join(',')}) VALUES(?,?,${cols.map(() => '?').join(',')}) ON CONFLICT(account_id,day) DO UPDATE SET ${cols.map((k) => `${k}=COALESCE(excluded.${k},${k})`).join(',')}`,
      )
        .bind(aid, dayKey(t), ...cols.map((k) => m[k] ?? null))
        .run();
    });
  if (p.posts)
    await part('Posts', async () => {
      const posts = (await p.posts!(c)).filter((x) => Number.isFinite(x.at));
      const before = new Map(
        (
          await all(
            env,
            'SELECT remote_id,likes,comments,shares FROM remote_posts WHERE account_id=? ORDER BY published_at DESC LIMIT 200',
            aid,
          )
        ).map((r) => [r.remote_id, sum(r.likes, r.comments, r.shares)]),
      );
      const st = posts.map((x: RemotePost) =>
        env.DB.prepare(
          `INSERT INTO remote_posts(account_id,remote_id,workspace_id,text,url,format,thumb,published_at,likes,comments,shares,saves,views,reach,impressions,watch_seconds,fetched_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,remote_id) DO UPDATE SET text=excluded.text,thumb=excluded.thumb,likes=excluded.likes,comments=excluded.comments,shares=COALESCE(excluded.shares,shares),saves=COALESCE(excluded.saves,saves),views=COALESCE(excluded.views,views),reach=COALESCE(excluded.reach,reach),impressions=COALESCE(excluded.impressions,impressions),watch_seconds=COALESCE(excluded.watch_seconds,watch_seconds),fetched_at=excluded.fetched_at`,
        ).bind(
          aid,
          x.id,
          a.workspace_id,
          x.text.slice(0, 3000),
          x.url ?? null,
          x.format,
          x.thumb ?? null,
          x.at,
          x.likes ?? null,
          x.comments ?? null,
          x.shares ?? null,
          x.saves ?? null,
          x.views ?? null,
          x.reach ?? null,
          x.impressions ?? null,
          x.watch ?? null,
          t,
        ),
      );
      if (st.length) await env.DB.batch(st);
      for (const x of posts) {
        const n = sum(x.likes, x.comments, x.shares),
          old = before.get(x.id);
        if (old !== undefined && n > old) await crossed(env, a, x, old, n);
      }
    });
  if (p.inbox)
    await part('Inbox', async () => {
      await ingest(env, a, await p.inbox!(c));
    });
  await update(env, 'accounts', { id: aid }, { last_sync_at: t, last_error: errors.length ? errors.join(' · ').slice(0, 500) : null });
}
/** Raise metric.threshold only for workflows whose threshold was crossed since the last sync. */
async function crossed(env: Env, a: any, x: RemotePost, old: number, n: number) {
  const f = (await all(env, 'SELECT trigger FROM workflows WHERE workspace_id=? AND enabled=1', a.workspace_id))
    .map((w) => J(w.trigger, {} as any))
    .filter((w) => w.type === 'metric.threshold' && old < Number(w.value) && n >= Number(w.value));
  if (f.length)
    await emit(env, a.workspace_id, 'metric.threshold', {
      accountId: a.id,
      platform: a.platform,
      url: x.url,
      text: x.text,
      interactions: n,
      previous: old,
    });
}
async function ingest(env: Env, a: any, items: any[]) {
  if (!items.length) return;
  const known = new Set((await all(env, 'SELECT remote_id FROM conversations WHERE account_id=?', a.id)).map((r) => r.remote_id)),
    first = !known.size,
    st: any[] = [],
    fresh: any[] = [];
  for (const i of items) {
    if (i.mine || known.has(i.thread)) continue;
    known.add(i.thread);
    const cid = id('cnv');
    fresh.push({ ...i, cid });
    st.push(
      insertStmt(
        env,
        'conversations',
        {
          id: cid,
          workspace_id: a.workspace_id,
          account_id: a.id,
          remote_id: i.thread,
          kind: i.kind,
          author: i.author,
          author_handle: i.handle,
          avatar_url: i.avatar,
          snippet: i.text.slice(0, 300),
          url: i.url,
          context: i.context,
          reply_ref: JSON.stringify(i.ref),
          last_at: i.at,
        },
        'ON CONFLICT DO NOTHING',
      ),
      insertStmt(
        env,
        'messages',
        { id: id('msg'), conversation_id: cid, remote_id: i.id, direction: 'in', author: i.author, text: i.text, at: i.at },
        'ON CONFLICT DO NOTHING',
      ),
    );
  }
  if (!st.length) return;
  await env.DB.batch(st);
  if (first) return; // The first sync imports history and should not trigger automations.
  await notify(env, a.workspace_id, {
    kind: 'inbox',
    title: `${fresh.length} new in the inbox`,
    body: `${fresh[0].author}: ${fresh[0].text}`.slice(0, 140),
    link: '/inbox',
  });
  for (const i of fresh.slice(0, 20))
    await emit(env, a.workspace_id, 'inbox.received', {
      conversationId: i.cid,
      platform: a.platform,
      author: i.author,
      text: i.text,
      kind: i.kind,
    });
}
export async function syncCompetitor(env: Env, cid: string, base: string) {
  const k = await one(env, 'SELECT * FROM competitors WHERE id=?', cid);
  if (!k) return;
  const p = providers[k.platform];
  let c = null;
  try {
    if (!p.competitor) throw new ProviderError('invalid', 'This network does not share other accounts’ data.');
    if (p.competitorNeedsAccount) {
      const a = await one(
        env,
        "SELECT * FROM accounts WHERE workspace_id=? AND platform=? AND status='connected' LIMIT 1",
        k.workspace_id,
        k.platform,
      );
      if (!a)
        throw new ProviderError(
          'invalid',
          `Connect a ${PLATFORMS.find((x) => x.id === k.platform)!.name} account first; the network requires one for lookups.`,
        );
      c = await accountCtx(env, a, base);
    }
    const r = await p.competitor(env, k.handle, c);
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO competitor_metrics(competitor_id,day,followers,following,posts) VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET followers=excluded.followers,following=excluded.following,posts=excluded.posts',
      ).bind(cid, dayKey(now()), r.metrics.followers ?? null, r.metrics.following ?? null, r.metrics.posts ?? null),
      ...r.posts
        .filter((x) => Number.isFinite(x.at))
        .map((x) =>
          env.DB.prepare(
            'INSERT INTO competitor_posts(competitor_id,remote_id,text,url,format,published_at,likes,comments,shares,views) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET likes=excluded.likes,comments=excluded.comments,shares=excluded.shares,views=excluded.views',
          ).bind(
            cid,
            x.id,
            x.text.slice(0, 2000),
            x.url ?? null,
            x.format,
            x.at,
            x.likes ?? null,
            x.comments ?? null,
            x.shares ?? null,
            x.views ?? null,
          ),
        ),
    ]);
    await update(
      env,
      'competitors',
      { id: cid },
      { remote_id: r.id, name: r.name, avatar_url: r.avatar ?? null, url: r.url, last_sync_at: now(), last_error: null },
    );
  } catch (e: any) {
    await update(env, 'competitors', { id: cid }, { last_error: e.message, last_sync_at: now() });
    throw e;
  }
}
/** Compares the last 7 days with the 7 before; at most one event per week. */
export async function weeklyDrop(env: Env, ws: string) {
  const w = (await all(env, 'SELECT trigger FROM workflows WHERE workspace_id=? AND enabled=1', ws))
    .map((x) => J(x.trigger, {} as any))
    .filter((x) => x.type === 'engagement.drop');
  if (!w.length) return;
  const t = now(),
    D = 864e5;
  const q = async (a: number, b: number) =>
      (await one(
        env,
        'SELECT COUNT(*) n, SUM(COALESCE(likes,0)+COALESCE(comments,0)+COALESCE(shares,0)) s FROM remote_posts WHERE workspace_id=? AND published_at>=? AND published_at<?',
        ws,
        a,
        b,
      ))!,
    cur = await q(t - 7 * D, t),
    prev = await q(t - 14 * D, t - 7 * D);
  if (!prev.s || !prev.n) return;
  const drop = Math.round((1 - (cur.s ?? 0) / prev.s) * 100);
  if (drop < Math.min(...w.map((x) => Number(x.value) || 20))) return;
  const r = await env.DB.prepare(
    'INSERT INTO rate_limits(k,window,n) VALUES(?,?,1) ON CONFLICT(k) DO UPDATE SET window=excluded.window WHERE window<excluded.window',
  )
    .bind(`drop:${ws}`, Math.floor(t / (7 * D)))
    .run();
  if (r.meta.changes) await emit(env, ws, 'engagement.drop', { percent: drop, thisWeek: cur.s ?? 0, lastWeek: prev.s });
}
export { kick };
