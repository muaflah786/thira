// Post lifecycle. Every surface (UI, public API, MCP, agents, automations) goes through these functions.
import {
  Actor,
  AppError,
  Env,
  J,
  all,
  audit,
  bad,
  emit,
  enqueue,
  id,
  insertStmt,
  kick,
  marks,
  need,
  needAccount,
  notFound,
  notify,
  now,
  one,
  update,
} from './lib';
import { Issue, platform, validateTarget } from '../shared/platforms';
import { nextOccurrence, Recurrence } from '../shared/time';

export interface TargetInput {
  accountId: string;
  body?: string | null;
  media?: string[] | null;
  options?: Record<string, any>;
}
export interface PostInput {
  title?: string;
  body?: string;
  media?: string[];
  campaignId?: string | null;
  timezone?: string;
  recurrence?: Recurrence | null;
  targets?: TargetInput[];
  source?: string;
}
export const settingsOf = async (env: Env, ws: string) =>
  J((await one(env, 'SELECT settings FROM workspaces WHERE id=?', ws))?.settings, {} as any);

export async function getPost(env: Env, ws: string, pid: string) {
  const p = await one(env, 'SELECT * FROM posts WHERE id=? AND workspace_id=?', pid, ws);
  if (!p) throw notFound('Post');
  return (await hydrate(env, ws, [p]))[0];
}
export async function hydrate(env: Env, ws: string, rows: any[]) {
  if (!rows.length) return [];
  const out: any[] = [];
  for (let i = 0; i < rows.length; i += 80) {
    const part = rows.slice(i, i + 80),
      t = await all(
        env,
        `SELECT t.*,a.name account_name,a.username,a.avatar_url,a.status account_status FROM targets t JOIN accounts a ON a.id=t.account_id WHERE t.post_id IN (${marks(part)})`,
        ...part.map((r) => r.id),
      );
    for (const p of part)
      out.push({
        ...p,
        media: J(p.media, []),
        recurrence: J(p.recurrence, null),
        targets: t
          .filter((x) => x.post_id === p.id)
          .map(({ state, ...x }) => ({ ...x, media: J(x.media, null), options: J(x.options, {}) })),
      });
  }
  return out;
}
export async function mediaRows(env: Env, ws: string, ids: string[]) {
  if (!ids.length) return [];
  const r = await all(env, `SELECT * FROM media WHERE workspace_id=? AND status='ready' AND id IN (${marks(ids)})`, ws, ...ids);
  return ids.map((i) => r.find((x) => x.id === i)).filter(Boolean) as any[];
}
export async function validatePost(
  env: Env,
  post: any,
): Promise<{ targetId: string; accountId: string; platform: string; issues: Issue[] }[]> {
  const out = [];
  for (const t of post.targets) {
    const ids = t.media ?? post.media,
      m = await mediaRows(env, post.workspace_id, ids),
      issues = validateTarget(t.platform, t.body ?? post.body, m, t.options);
    if (m.length !== ids.length) issues.push({ level: 'error', message: 'Some media was deleted or has not finished uploading.' });
    if (t.account_status !== 'connected') issues.push({ level: 'error', message: 'This account needs to be reconnected.' });
    out.push({ targetId: t.id, accountId: t.account_id, platform: t.platform, issues });
  }
  return out;
}
/** The post's status is derived from its targets so the two can never disagree. */
export async function syncStatus(env: Env, pid: string) {
  const s = (await all(env, 'SELECT status FROM targets WHERE post_id=?', pid)).map((x) => x.status);
  let v = 'draft';
  const has = (x: string) => s.includes(x),
    every = (x: string) => s.length > 0 && s.every((y) => y === x || y === 'cancelled') && s.includes(x);
  if (!s.length) return;
  if (has('publishing')) v = 'publishing';
  else if (has('processing')) v = 'processing';
  else if (s.every((x) => x === 'cancelled')) v = 'cancelled';
  else if (every('published')) v = 'published';
  else if (has('scheduled')) v = 'scheduled';
  else if (has('published')) v = 'partial';
  else if (has('failed')) v = 'failed';
  else if (has('manual')) v = 'manual';
  else if (has('ready')) v = 'ready';
  await update(env, 'posts', { id: pid }, { status: v });
}
const cleanTargets = async (env: Env, a: Actor, t: TargetInput[]) => {
  const ids = [...new Set(t.map((x) => x.accountId))];
  if (ids.length !== t.length) throw bad('Each account can be selected once per post.');
  if (!ids.length) return [];
  const acc = await all(env, `SELECT id,platform FROM accounts WHERE workspace_id=? AND id IN (${marks(ids)})`, a.workspaceId, ...ids);
  if (acc.length !== ids.length) throw notFound('Account');
  ids.forEach((i) => needAccount(a, i));
  return t.map((x) => ({ ...x, platform: acc.find((y) => y.id === x.accountId)!.platform }));
};
export async function createPost(env: Env, a: Actor, i: PostInput) {
  need(a, 'post.create');
  const t = now(),
    pid = id('post'),
    tg = await cleanTargets(env, a, i.targets ?? []);
  if (i.campaignId && !(await one(env, 'SELECT 1 x FROM campaigns WHERE id=? AND workspace_id=?', i.campaignId, a.workspaceId)))
    throw notFound('Campaign');
  await env.DB.batch([
    insertStmt(env, 'posts', {
      id: pid,
      workspace_id: a.workspaceId,
      campaign_id: i.campaignId,
      title: i.title ?? '',
      body: i.body ?? '',
      media: JSON.stringify(i.media ?? []),
      timezone: i.timezone ?? 'UTC',
      recurrence: i.recurrence ? JSON.stringify(i.recurrence) : null,
      series_id: i.recurrence ? id('ser') : null,
      source: i.source ?? 'composer',
      created_by: a.userId,
      created_at: t,
      updated_at: t,
    }),
    ...tg.map((x) =>
      insertStmt(env, 'targets', {
        id: id('tgt'),
        post_id: pid,
        workspace_id: a.workspaceId,
        account_id: x.accountId,
        platform: x.platform,
        body: x.body,
        media: x.media ? JSON.stringify(x.media) : null,
        options: JSON.stringify(x.options ?? {}),
      }),
    ),
  ]);
  return getPost(env, a.workspaceId, pid);
}
const LOCKED = ['processing', 'publishing', 'published'];
export async function updatePost(env: Env, a: Actor, pid: string, i: PostInput) {
  need(a, 'post.create');
  const p = await getPost(env, a.workspaceId, pid);
  if (p.targets.some((t: any) => LOCKED.includes(t.status)))
    throw new AppError(409, 'This post has already started publishing. Duplicate it to make changes.', 'locked');
  if (p.status === 'scheduled') need(a, 'post.publish');
  const st = [];
  const contentChanged = i.body !== undefined || i.media !== undefined || i.targets !== undefined;
  if (i.targets) {
    const tg = await cleanTargets(env, a, i.targets),
      keep = new Set(tg.map((x) => x.accountId));
    for (const t of p.targets)
      if (!keep.has(t.account_id)) {
        st.push(env.DB.prepare('DELETE FROM targets WHERE id=?').bind(t.id));
        st.push(env.DB.prepare("UPDATE jobs SET status='cancelled' WHERE ref_id=? AND status='pending'").bind(t.id));
      }
    for (const x of tg) {
      const old = p.targets.find((t: any) => t.account_id === x.accountId),
        row = { body: x.body ?? null, media: x.media ? JSON.stringify(x.media) : null, options: JSON.stringify(x.options ?? {}) };
      st.push(
        old
          ? env.DB.prepare("UPDATE targets SET body=?,media=?,options=?,state='{}',phase='idle',error=NULL WHERE id=?").bind(
              row.body,
              row.media,
              row.options,
              old.id,
            )
          : insertStmt(env, 'targets', {
              id: id('tgt'),
              post_id: pid,
              workspace_id: a.workspaceId,
              account_id: x.accountId,
              platform: x.platform,
              ...row,
            }),
      );
    }
  }
  if (st.length) await env.DB.batch(st);
  await update(
    env,
    'posts',
    { id: pid },
    {
      title: i.title,
      body: i.body,
      media: i.media ? JSON.stringify(i.media) : undefined,
      campaign_id: i.campaignId,
      timezone: i.timezone,
      recurrence: i.recurrence === undefined ? undefined : i.recurrence ? JSON.stringify(i.recurrence) : null,
      series_id: i.recurrence && !p.series_id ? id('ser') : i.recurrence === null ? null : undefined,
      updated_at: now(),
      ...(contentChanged && p.approval === 'approved' ? { approval: 'pending', approved_by: null } : {}),
    },
  );
  if (p.status === 'scheduled') {
    // Keep the schedule only when the edited post is still valid.
    const q = await getPost(env, a.workspaceId, pid);
    try {
      return await schedulePost(env, a, pid, p.scheduled_at > now() ? p.scheduled_at : now());
    } catch (e) {
      await unschedule(env, q);
      throw e;
    }
  }
  await syncStatus(env, pid);
  return getPost(env, a.workspaceId, pid);
}
async function unschedule(env: Env, p: any, to = 'draft') {
  const ids = p.targets.filter((t: any) => ['draft', 'scheduled', 'ready', 'failed', 'manual'].includes(t.status)).map((t: any) => t.id);
  if (ids.length)
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE targets SET status=? WHERE id IN (${marks(ids)}) AND status IN ('draft','scheduled','ready','failed','manual')`,
      ).bind(to, ...ids),
      env.DB.prepare(`UPDATE jobs SET status='cancelled',finished_at=? WHERE ref_id IN (${marks(ids)}) AND status='pending'`).bind(
        now(),
        ...ids,
      ),
    ]);
  await syncStatus(env, p.id);
}
export async function schedulePost(env: Env, a: Actor, pid: string, at: number) {
  need(a, 'post.publish');
  const p = await getPost(env, a.workspaceId, pid);
  if (!Number.isFinite(at)) throw bad('Choose a valid date and time.');
  if (at < now() - 6e4) throw bad('That time has already passed.');
  if (at > now() + 366 * 864e5) throw bad('Choose a time within the next year.');
  const todo = p.targets.filter((t: any) => !LOCKED.includes(t.status));
  if (!todo.length) throw bad(p.targets.length ? 'This post was already published.' : 'Select at least one account.');
  todo.forEach((t: any) => needAccount(a, t.account_id));
  const v = await validatePost(env, { ...p, targets: todo }),
    errs = v.flatMap((x) => x.issues.filter((i) => i.level === 'error').map((i) => `${platform(x.platform).name}: ${i.message}`));
  if (errs.length) throw new AppError(422, errs.join(' '), 'validation');
  const s = await settingsOf(env, a.workspaceId);
  let approval = p.approval;
  if (s.requireApproval && approval !== 'approved')
    approval = a.permissions.includes('post.approve') && a.via !== 'system' ? 'approved' : 'pending';
  const t = now(),
    stm = todo.flatMap((x: any) => [
      env.DB.prepare("UPDATE jobs SET status='cancelled',finished_at=? WHERE ref_id=? AND status='pending'").bind(t, x.id),
      env.DB.prepare(
        "UPDATE targets SET status='scheduled',scheduled_at=?,error=NULL,attempts=0,phase=CASE WHEN phase='unknown' THEN 'idle' ELSE phase END WHERE id=?",
      ).bind(at, x.id),
      insertStmt(env, 'jobs', {
        id: id('job'),
        workspace_id: a.workspaceId,
        kind: 'publish',
        ref_id: x.id,
        run_at: Math.max(at, t),
        max_attempts: 6,
        created_at: t,
      }),
    ]);
  await env.DB.batch([
    ...stm,
    env.DB.prepare('UPDATE posts SET scheduled_at=?,approval=?,approved_by=?,updated_at=? WHERE id=?').bind(
      at,
      approval,
      approval === 'approved' ? (p.approved_by ?? a.userId) : null,
      t,
      pid,
    ),
  ]);
  await syncStatus(env, pid);
  await audit(env, a, 'post.schedule', pid, new Date(at).toISOString());
  if (approval === 'pending') await askApproval(env, a.workspaceId, p);
  await kick(env);
  return getPost(env, a.workspaceId, pid);
}
export async function askApproval(env: Env, ws: string, p: any) {
  const u = (await all(env, 'SELECT m.user_id,r.permissions FROM members m JOIN roles r ON r.id=m.role_id WHERE m.workspace_id=?', ws))
    .filter((m) => J(m.permissions, [] as string[]).includes('post.approve'))
    .map((m) => m.user_id);
  await notify(env, ws, {
    kind: 'approval',
    title: 'A post is waiting for approval',
    body: (p.title || p.body).slice(0, 120),
    link: `/compose/${p.id}`,
    users: u,
  });
}
export async function submitPost(env: Env, a: Actor, pid: string) {
  need(a, 'post.create');
  const p = await getPost(env, a.workspaceId, pid);
  await update(env, 'posts', { id: pid }, { approval: 'pending', approved_by: null, updated_at: now() });
  await askApproval(env, a.workspaceId, p);
  return getPost(env, a.workspaceId, pid);
}
export async function markReady(env: Env, a: Actor, pid: string) {
  need(a, 'post.create');
  const p = await getPost(env, a.workspaceId, pid);
  if (p.targets.some((t: any) => LOCKED.includes(t.status) || t.status === 'scheduled')) throw bad('Only drafts can be marked as ready.');
  const e = (await validatePost(env, p)).flatMap((x) => x.issues.filter((i) => i.level === 'error'));
  if (!p.targets.length || e.length)
    throw new AppError(422, e.map((x) => x.message).join(' ') || 'Select at least one account.', 'validation');
  await env.DB.prepare("UPDATE targets SET status='ready' WHERE post_id=?").bind(pid).run();
  await syncStatus(env, pid);
  return getPost(env, a.workspaceId, pid);
}
export async function decidePost(env: Env, a: Actor, pid: string, ok: boolean, note?: string) {
  need(a, 'post.approve');
  const p = await getPost(env, a.workspaceId, pid);
  if (p.approval !== 'pending') throw bad('This post is not waiting for approval.');
  await update(env, 'posts', { id: pid }, { approval: ok ? 'approved' : 'changes', approved_by: ok ? a.userId : null, updated_at: now() });
  if (note?.trim())
    await env.DB.batch([
      insertStmt(env, 'comments', {
        id: id('cmt'),
        workspace_id: a.workspaceId,
        subject_type: 'post',
        subject_id: pid,
        user_id: a.userId,
        body: note.trim().slice(0, 2000),
        at: now(),
      }),
    ]);
  await audit(env, a, ok ? 'post.approve' : 'post.request_changes', pid);
  if (p.created_by)
    await notify(env, a.workspaceId, {
      kind: 'approval',
      title: ok ? 'Your post was approved' : 'Changes were requested on your post',
      body: note || (p.title || p.body).slice(0, 120),
      link: `/compose/${pid}`,
      users: [p.created_by],
    });
  // Its time came while it waited for approval, so it goes out now.
  const late = ok ? p.targets.filter((t: any) => t.status === 'manual' && t.phase === 'approval') : [];
  if (late.length) {
    await env.DB.batch(late.flatMap((t: any) => requeue(env, a.workspaceId, t.id)));
    await syncStatus(env, pid);
    await kick(env);
  }
  if (ok) await emit(env, a.workspaceId, 'post.approved', { postId: pid, text: p.body, campaignId: p.campaign_id });
  return getPost(env, a.workspaceId, pid);
}
export async function cancelPost(env: Env, a: Actor, pid: string, to: 'cancelled' | 'draft') {
  need(a, 'post.publish');
  const p = await getPost(env, a.workspaceId, pid);
  await unschedule(env, p, to);
  await audit(env, a, 'post.' + (to === 'draft' ? 'unschedule' : 'cancel'), pid);
  return getPost(env, a.workspaceId, pid);
}
const requeue = (env: Env, ws: string, tid: string) => [
  env.DB.prepare("UPDATE jobs SET status='cancelled' WHERE ref_id=? AND status='pending'").bind(tid),
  env.DB.prepare("UPDATE targets SET status='scheduled',phase='idle',attempts=0,error=NULL WHERE id=?").bind(tid),
  insertStmt(env, 'jobs', {
    id: id('job'),
    workspace_id: ws,
    kind: 'publish',
    ref_id: tid,
    run_at: now(),
    max_attempts: 6,
    created_at: now(),
  }),
];
export async function retryTarget(env: Env, a: Actor, tid: string) {
  need(a, 'post.publish');
  const t = await one(env, 'SELECT * FROM targets WHERE id=? AND workspace_id=?', tid, a.workspaceId);
  if (!t) throw notFound('Post');
  if (!['failed', 'manual'].includes(t.status)) throw bad('Only failed posts can be retried.');
  needAccount(a, t.account_id);
  // A person has checked the profile, so an unknown outcome may be attempted again from the last safe step.
  await env.DB.batch(requeue(env, a.workspaceId, tid));
  await syncStatus(env, t.post_id);
  await audit(env, a, 'post.retry', t.post_id);
  await kick(env);
  return getPost(env, a.workspaceId, t.post_id);
}
/** The person published by hand, or confirmed that an uncertain attempt did go live. */
export async function confirmManual(env: Env, a: Actor, tid: string, url?: string) {
  need(a, 'post.publish');
  const t = await one(env, 'SELECT * FROM targets WHERE id=? AND workspace_id=?', tid, a.workspaceId);
  if (!t) throw notFound('Post');
  if (!['failed', 'manual', 'draft', 'ready'].includes(t.status)) throw bad('This post cannot be marked as published.');
  if (url && !/^https?:\/\//.test(url)) throw bad('Enter the full address of the post.');
  await env.DB.batch([
    env.DB.prepare("UPDATE targets SET status='published',phase='manual',remote_url=?,published_at=?,error=NULL WHERE id=?").bind(
      url ?? null,
      now(),
      tid,
    ),
    insertStmt(env, 'publish_log', {
      target_id: tid,
      workspace_id: a.workspaceId,
      at: now(),
      level: 'info',
      message: `${a.name} confirmed that this was published by hand.`,
    }),
  ]);
  await syncStatus(env, t.post_id);
  return getPost(env, a.workspaceId, t.post_id);
}
export async function duplicatePost(env: Env, a: Actor, pid: string, source = 'composer') {
  const p = await getPost(env, a.workspaceId, pid);
  return createPost(env, a, {
    title: p.title,
    body: p.body,
    media: p.media,
    campaignId: p.campaign_id,
    timezone: p.timezone,
    source,
    targets: p.targets
      .filter((t: any) => !a.accountIds || a.accountIds.includes(t.account_id))
      .map((t: any) => ({ accountId: t.account_id, body: t.body, media: t.media, options: t.options })),
  });
}
export async function deletePost(env: Env, a: Actor, pid: string) {
  need(a, 'post.create');
  const p = await getPost(env, a.workspaceId, pid);
  if (['processing', 'publishing'].includes(p.status)) throw new AppError(409, 'This post is being published right now.', 'locked');
  if (p.status === 'scheduled') need(a, 'post.publish');
  await unschedule(env, p, 'cancelled');
  await env.DB.prepare('DELETE FROM posts WHERE id=?').bind(pid).run();
  await audit(env, a, 'post.delete', pid);
}
/** Creates the next post of a recurring series. The unique series index makes repeats harmless. */
export async function spawnNext(env: Env, p: any) {
  const r = J<Recurrence | null>(p.recurrence, null);
  if (!r || !p.series_id) return;
  let at = nextOccurrence(p.scheduled_at, r, p.timezone);
  for (let i = 0; at && at < now() && i < 1000; i++) at = nextOccurrence(at, r, p.timezone);
  if (!at) return;
  const src = (await hydrate(env, p.workspace_id, [p]))[0],
    pid = id('post'),
    t = now();
  try {
    const tg = src.targets.map((x: any) => ({
      id: id('tgt'),
      post_id: pid,
      workspace_id: p.workspace_id,
      account_id: x.account_id,
      platform: x.platform,
      body: x.body,
      media: x.media ? JSON.stringify(x.media) : null,
      options: JSON.stringify(x.options),
      status: 'scheduled',
      scheduled_at: at,
    }));
    await env.DB.batch([
      insertStmt(env, 'posts', {
        id: pid,
        workspace_id: p.workspace_id,
        campaign_id: p.campaign_id,
        title: p.title,
        body: p.body,
        media: p.media,
        status: 'scheduled',
        scheduled_at: at,
        timezone: p.timezone,
        approval: p.approval,
        approved_by: p.approved_by,
        recurrence: p.recurrence,
        series_id: p.series_id,
        source: 'recurring',
        created_by: p.created_by,
        created_at: t,
        updated_at: t,
      }),
      ...tg.map((x: any) => insertStmt(env, 'targets', x)),
      ...tg.map((x: any) =>
        insertStmt(env, 'jobs', {
          id: id('job'),
          workspace_id: p.workspace_id,
          kind: 'publish',
          ref_id: x.id,
          run_at: at,
          max_attempts: 6,
          created_at: t,
        }),
      ),
    ]);
  } catch (e: any) {
    if (!/UNIQUE/.test(String(e?.message))) throw e;
  }
}
export async function systemActor(env: Env, ws: string, userId: string | null, extra: Partial<Actor> = {}): Promise<Actor> {
  const m =
    userId &&
    (await one(
      env,
      'SELECT r.permissions,m.account_ids,u.name FROM members m JOIN roles r ON r.id=m.role_id JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id=?',
      ws,
      userId,
    ));
  if (!m) throw new AppError(403, 'The person who set this up is no longer a member of the workspace.', 'forbidden');
  return {
    userId: userId!,
    workspaceId: ws,
    permissions: J(m.permissions, []),
    accountIds: J(m.account_ids, null),
    via: 'system',
    name: m.name,
    ...extra,
  };
}
export { enqueue };

/** People limited to certain accounts can read posts that include one of theirs, and change only posts made up entirely of theirs. */
export async function guardPost(env: Env, a: Actor, ref: string, read: boolean) {
  if (!a.accountIds || !/^(post|tgt)_/.test(ref)) return;
  const t = await all(
      env,
      ref.startsWith('tgt_')
        ? 'SELECT account_id FROM targets WHERE workspace_id=? AND post_id=(SELECT post_id FROM targets WHERE id=?)'
        : 'SELECT account_id FROM targets WHERE workspace_id=? AND post_id=?',
      a.workspaceId,
      ref,
    ),
    ok = (x: any) => a.accountIds!.includes(x.account_id);
  if (t.length && !(read ? t.some(ok) : t.every(ok)))
    throw new AppError(403, 'This post uses an account you do not have access to.', 'forbidden');
}
export const visiblePosts = (a: Actor, posts: any[]) =>
  a.accountIds ? posts.filter((p) => !p.targets.length || p.targets.some((t: any) => a.accountIds!.includes(t.account_id))) : posts;
