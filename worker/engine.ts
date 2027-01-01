import { DurableObject } from 'cloudflare:workers';
import {
  Env,
  J,
  all,
  emit,
  enqueue,
  hmacWith,
  id,
  insert,
  kick,
  mediaUrl,
  now,
  one,
  open,
  run,
  safeFetch,
  update,
  notify,
  marks,
} from './lib';
import { accountCtx, markExpired, providers } from './providers';
import { ProviderError, PubCtx } from './providers/types';
import { PLATFORMS, platform } from '../shared/platforms';
import { hydrate, mediaRows, spawnNext, syncStatus, validatePost, settingsOf } from './posts';
import { readMedia, deleteMedia } from './media-store';
import { syncAccount, syncCompetitor, weeklyDrop } from './sync';
import { pollFeed, runEvergreen, runWorkflow } from './automation';
import { stepAgentRun } from './agents';

const LEASE = 5 * 6e4;
/** How long a job may be silent before another run takes it over. Tests shorten it. */
const lease = (env: Env) => Math.max(4000, LEASE * scale(env));
const BACKOFF = [60, 300, 900, 3600, 7200]; // seconds
export const backoff = (attempt: number, rnd = Math.random()) =>
  Math.round(BACKOFF[Math.min(attempt - 1, BACKOFF.length - 1)] * (0.85 + rnd * 0.3)) * 1000;
/** Thrown by a handler to run the same job again later without counting a failure. */
export class Again extends Error {
  constructor(public ms: number) {
    super('again');
  }
}

/** Single scheduler. State lives in D1, so a restart loses nothing; the alarm only decides when to look. */
export class Engine extends DurableObject<Env> {
  busy = false;
  async fetch(req: Request) {
    const lane = new URL(req.url).searchParams.get('lane') === 'work' ? 'work' : 'publish';
    await this.ctx.storage.put('lane', lane);
    if (!this.busy) await this.ctx.storage.setAlarm(now() + 20);
    return new Response('ok');
  }
  async alarm() {
    const lane = ((await this.ctx.storage.get('lane')) as Lane) ?? 'publish';
    this.busy = true;
    const stop = now() + 60_000;
    let n = 0;
    try {
      while (n < 4 && now() < stop) {
        const j = await claim(this.env, lane);
        if (!j) break;
        n++;
        await perform(this.env, j);
      }
    } catch (e) {
      console.error('engine loop', e);
    } finally {
      this.busy = false;
      const next = await one(
        this.env,
        `SELECT MIN(CASE WHEN status='pending' THEN run_at ELSE lease_until END) t FROM jobs WHERE status IN ('pending','running') AND ${LANE[lane]}`,
      ).catch(() => null);
      if (next?.t) await this.ctx.storage.setAlarm(Math.max(now() + 50, Math.min(next.t, now() + 6e5)));
    }
  }
}
/** Publishing has its own loop so slow work, such as AI calls, can never delay a scheduled post. */
type Lane = 'publish' | 'work';
const LANE: Record<Lane, string> = { publish: "kind='publish'", work: "kind<>'publish'" };
export async function claim(env: Env, lane: Lane) {
  const t = now();
  return one(
    env,
    `UPDATE jobs SET status='running',lease_until=?,attempts=attempts+1 WHERE id=(SELECT id FROM jobs WHERE ${LANE[lane]} AND ((status='pending' AND run_at<=?) OR (status='running' AND lease_until<?)) ORDER BY run_at LIMIT 1) RETURNING *`,
    t + lease(env),
    t,
    t,
  );
}
/** Tests shorten waiting times; ignored unless local-only private hosts are allowed. */
const scale = (env: Env) => (env.ALLOW_PRIVATE_HOSTS === '1' && env.TIME_SCALE ? Number(env.TIME_SCALE) : 1);
const finish = (env: Env, j: any, status: string, err?: string) =>
  run(
    env,
    "UPDATE jobs SET status=?,last_error=?,finished_at=?,lease_until=NULL,dedupe=NULL WHERE id=? AND status='running'",
    status,
    err ?? null,
    now(),
    j.id,
  );
const again = (env: Env, j: any, at: number, err: string | null, refund: boolean) =>
  run(
    env,
    `UPDATE jobs SET status='pending',run_at=?,last_error=?,lease_until=NULL,attempts=attempts-? WHERE id=? AND status='running'`,
    at,
    err,
    refund ? 1 : 0,
    j.id,
  );
export async function perform(env: Env, j: any) {
  try {
    await handle(env, j);
    await finish(env, j, 'done');
  } catch (e: any) {
    if (e instanceof Again) return void (await again(env, j, now() + e.ms * scale(env), null, true));
    const msg = String(e?.message ?? e).slice(0, 500);
    if (!(e instanceof ProviderError)) console.error('job failed', j.kind, j.id, msg);
    if (e instanceof ProviderError && e.kind === 'rate' && j.attempts < j.max_attempts + 4)
      return void (await again(env, j, now() + (e.retryAfter ?? 900) * 1000 * scale(env), msg, false));
    if (j.attempts >= j.max_attempts || (e instanceof ProviderError && (e.kind === 'invalid' || e.kind === 'auth')))
      return void (await finish(env, j, 'failed', msg));
    await again(env, j, now() + backoff(j.attempts) * scale(env), msg, false);
  }
}
async function handle(env: Env, j: any) {
  const p = J(j.payload, {} as any);
  switch (j.kind) {
    case 'publish':
      return publish(env, j);
    case 'sync':
      return syncAccount(env, j.ref_id, await base(env));
    case 'competitor':
      return syncCompetitor(env, j.ref_id, await base(env));
    case 'feed':
      return pollFeed(env, j.ref_id);
    case 'evergreen':
      return runEvergreen(env, j.ref_id);
    case 'workflow':
      return runWorkflow(env, j.ref_id, p);
    case 'agent': {
      const more = await stepAgentRun(env, j.ref_id);
      if (more) throw new Again(50);
      return;
    }
    case 'webhook': {
      const h = await one(env, 'SELECT * FROM webhooks WHERE id=?', j.ref_id);
      if (!h) return;
      const body = JSON.stringify(p),
        t = Math.floor(now() / 1000),
        secret = await open(env, h.secret_enc, `hook:${h.id}`);
      let st = 'network error';
      try {
        const r = await safeFetch(
          env,
          h.url,
          {
            method: 'POST',
            body,
            headers: {
              'content-type': 'application/json',
              'x-thira-event': p.type,
              'x-thira-signature': `t=${t},v1=${await hmacWith(secret, `${t}.${body}`)}`,
            },
          },
          100_000,
        );
        st = String(r.status);
        if (r.status >= 300) throw new Error('The webhook answered with ' + r.status);
      } finally {
        await update(env, 'webhooks', { id: h.id }, { last_status: `${st} at ${new Date().toISOString()}` });
      }
      return;
    }
    default:
      throw new Error('Unknown job: ' + j.kind);
  }
}
/** Public address of this deployment, learned from the first request when APP_URL is not set. */
export async function base(env: Env) {
  return env.APP_URL || (await one(env, "SELECT k FROM rate_limits WHERE k LIKE 'base:%' LIMIT 1"))?.k.slice(5) || 'http://localhost:8787';
}

const plog = (env: Env, t: any, level: string, message: string) =>
  insert(env, 'publish_log', { target_id: t.id, workspace_id: t.workspace_id, at: now(), level, message: message.slice(0, 600) });
async function settle(env: Env, t: any, status: string, error: string, phase = 'idle') {
  await run(env, 'UPDATE targets SET status=?,error=?,phase=? WHERE id=?', status, error, phase, t.id);
  await plog(env, t, 'error', error);
  await syncStatus(env, t.post_id);
  await notify(env, t.workspace_id, {
    kind: 'publish',
    title: `${platform(t.platform).name}: ${status === 'manual' ? 'a post needs you' : 'a post failed'}`,
    body: error,
    link: `/compose/${t.post_id}`,
  });
  await emit(env, t.workspace_id, 'post.failed', {
    postId: t.post_id,
    targetId: t.id,
    platform: t.platform,
    error,
    needsPerson: status === 'manual',
  });
}
export async function publish(env: Env, j: any) {
  const t = await one(env, 'SELECT * FROM targets WHERE id=?', j.ref_id);
  if (!t || ['published', 'cancelled', 'draft', 'ready'].includes(t.status)) return;
  const row = await one(env, 'SELECT * FROM posts WHERE id=?', t.post_id);
  if (!row) return;
  const spec = PLATFORMS.find((p) => p.id === t.platform)!,
    prov = providers[t.platform];
  if (row.recurrence) await spawnNext(env, row);
  if ((await settingsOf(env, t.workspace_id)).requireApproval && row.approval !== 'approved') {
    const m = 'Waiting for approval. It will be published as soon as it is approved.';
    await run(env, "UPDATE targets SET status='manual',phase='approval',error=? WHERE id=?", m, t.id);
    await plog(env, t, 'warn', m);
    await syncStatus(env, t.post_id);
    return;
  }
  // A previous attempt stopped after the irreversible request was sent, and this network cannot de-duplicate.
  if (t.phase === 'committing' && !spec.idempotent) {
    await settle(
      env,
      t,
      'manual',
      'The connection was lost while publishing, so the result is unknown. Check the profile: mark it as published if it is there, or retry if it is not.',
      'unknown',
    );
    return;
  }
  const a = await one(env, 'SELECT * FROM accounts WHERE id=?', t.account_id),
    post = (await hydrate(env, t.workspace_id, [row]))[0];
  let cur = t.phase as string;
  const claimed = await run(
    env,
    "UPDATE targets SET status='processing',attempts=? WHERE id=? AND status IN ('scheduled','processing','publishing')",
    j.attempts,
    t.id,
  );
  if (!claimed.changes) return;
  await syncStatus(env, t.post_id);
  try {
    const mine = post.targets.find((x: any) => x.id === t.id),
      errs = (await validatePost(env, { ...post, targets: [mine] }))[0].issues.filter(
        (i) => i.level === 'error' && !/reconnected/.test(i.message),
      );
    if (errs.length && cur === 'idle' && t.state === '{}') throw new ProviderError('invalid', errs.map((e) => e.message).join(' '));
    if (!prov.publish) throw new ProviderError('invalid', `${spec.name} has no publishing API.`);
    const b = await base(env),
      ctx = await accountCtx(env, a, b),
      state = J(t.state, {} as any),
      media = await mediaRows(env, t.workspace_id, mine.media ?? post.media);
    const pc: PubCtx = {
      ...ctx,
      targetId: t.id,
      text: mine.body ?? post.body,
      media,
      options: mine.options,
      state,
      save: async () => {
        cur = 'idle';
        await run(env, "UPDATE targets SET state=?,phase='idle' WHERE id=?", JSON.stringify(state), t.id);
        await run(env, 'UPDATE jobs SET lease_until=? WHERE id=?', now() + lease(env), j.id);
      },
      commit: async () => {
        const c = await one(
          env,
          "UPDATE targets SET phase='committing',status='publishing' WHERE id=? AND status IN ('processing','publishing') RETURNING id",
          t.id,
        );
        if (!c) throw new ProviderError('invalid', 'The post was cancelled.');
        if (cur !== 'committing') await syncStatus(env, t.post_id);
        cur = 'committing';
      },
      read: (m, s = 0, e = m.size - 1) => readMedia(env, m.id, s, e),
      bytes: async (m) => new Response(await readMedia(env, m.id, 0, m.size - 1)).arrayBuffer(),
      url: (m) => mediaUrl(env, b, m.id, 24 * 36e5),
      mediaById: async (i) => (await mediaRows(env, t.workspace_id, [i]))[0] ?? null,
      log: async (m) => {
        await plog(env, t, 'warn', m);
      },
    };
    if (j.attempts === 1 && t.state === '{}') await plog(env, t, 'info', 'Publishing started.');
    const r = await prov.publish(pc);
    if ('wait' in r) throw new Again(r.wait * 1000);
    await run(
      env,
      "UPDATE targets SET status='published',phase='done',remote_id=?,remote_url=?,error=NULL,published_at=? WHERE id=?",
      r.done.id,
      r.done.url ?? null,
      now(),
      t.id,
    );
    await plog(env, t, 'info', `${spec.name} confirmed the post.`);
    await syncStatus(env, t.post_id);
    await emit(env, t.workspace_id, 'post.published', {
      postId: t.post_id,
      targetId: t.id,
      platform: t.platform,
      accountId: t.account_id,
      text: pc.text,
      url: r.done.url,
      campaignId: post.campaign_id,
      title: mine.options.title || post.title,
      source: post.source,
    });
    await enqueue(env, { kind: 'sync', ws: t.workspace_id, ref: t.account_id, at: now() + 36e5, dedupe: `sync:${t.account_id}`, max: 3 });
  } catch (e: any) {
    if (e instanceof Again) throw e;
    const pe =
      e instanceof ProviderError ? e : new ProviderError('transient', 'Unexpected problem: ' + String(e?.message ?? e).slice(0, 200));
    if (!(e instanceof ProviderError)) console.error('publish', e);
    if (pe.kind === 'auth') await markExpired(env, a, pe.message);
    if (pe.kind === 'transient' && cur === 'committing' && !spec.idempotent) {
      await settle(
        env,
        t,
        'manual',
        `${pe.message} The request may have gone through. Check the profile: mark it as published if it is there, or retry if it is not.`,
        'unknown',
      );
      return;
    }
    if ((pe.kind === 'transient' && j.attempts < j.max_attempts) || (pe.kind === 'rate' && j.attempts < j.max_attempts + 4)) {
      await run(
        env,
        "UPDATE targets SET status='scheduled',phase='idle',error=? WHERE id=?",
        `${pe.message} It will be tried again automatically.`,
        t.id,
      );
      await plog(env, t, 'warn', `${pe.message} Attempt ${j.attempts}; trying again later.`);
      await syncStatus(env, t.post_id);
      throw pe;
    }
    await settle(env, t, 'failed', pe.message);
    throw pe;
  }
}
/** Runs every minute as a safety net, and enqueues periodic work. */
export async function tick(env: Env) {
  const t = now(),
    due = (table: string, where: string) => all(env, `SELECT id,workspace_id FROM ${table} WHERE ${where} LIMIT 20`);
  for (const a of await due('accounts', `status='connected' AND (last_sync_at IS NULL OR last_sync_at<${t - 6 * 36e5})`))
    await enqueue(env, { kind: 'sync', ws: a.workspace_id, ref: a.id, dedupe: `sync:${a.id}`, max: 3 });
  for (const c of await due('competitors', `last_sync_at IS NULL OR last_sync_at<${t - 24 * 36e5}`))
    await enqueue(env, { kind: 'competitor', ws: c.workspace_id, ref: c.id, dedupe: `comp:${c.id}`, max: 2 });
  for (const f of await due('feeds', `last_sync_at IS NULL OR last_sync_at<${t - 30 * 6e4}`))
    await enqueue(env, { kind: 'feed', ws: f.workspace_id, ref: f.id, dedupe: `feed:${f.id}`, max: 2 });
  for (const e of await due('evergreen', `active=1 AND next_at<=${t}`))
    await enqueue(env, { kind: 'evergreen', ws: e.workspace_id, ref: e.id, dedupe: `ever:${e.id}`, max: 3 });
  for (const c of await all(env, 'UPDATE campaigns SET started=1 WHERE started=0 AND starts_at<=? RETURNING id,workspace_id,name', t))
    await emit(env, c.workspace_id, 'campaign.started', { campaignId: c.id, name: c.name });
  if (Math.floor(t / 6e4) % 360 === 7) await housekeeping(env, t);
  await kick(env);
}
async function housekeeping(env: Env, t: number) {
  await env.DB.batch(
    [
      ['DELETE FROM sessions WHERE expires_at<?', t],
      ['DELETE FROM oauth_states WHERE expires_at<?', t],
      ["DELETE FROM jobs WHERE status IN ('done','cancelled') AND finished_at<?", t - 14 * 864e5],
      ["DELETE FROM rate_limits WHERE k NOT LIKE 'base:%' AND n<?", 1e9],
      ['DELETE FROM notifications WHERE at<?', t - 90 * 864e5],
      ['DELETE FROM audit WHERE at<?', t - 365 * 864e5],
    ].map(([q, v]) => env.DB.prepare(q as string).bind(v)),
  );
  const dead = await all(env, "SELECT id FROM media WHERE status='uploading' AND created_at<? LIMIT 20", t - 864e5);
  for (const m of dead) await deleteMedia(env, m.id);
  if (dead.length) await run(env, `DELETE FROM media WHERE id IN (${marks(dead)})`, ...dead.map((d) => d.id));
  for (const w of await all(env, 'SELECT id FROM workspaces')) await weeklyDrop(env, w.id);
}
export { id };
