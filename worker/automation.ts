import { Env, J, all, emit, id, insert, now, notify, one, safeFetch, update, marks } from './lib';
import { createPost, getPost, retryTarget, schedulePost, systemActor } from './posts';
import { buildReport } from './reports';
export const fill = (t: string, d: Record<string, any>) =>
  String(t ?? '').replace(/\{(\w+)\}/g, (_, k) => (d[k] === undefined || d[k] === null ? '' : String(d[k])));
export function test(c: { field: string; op: string; value: string }, d: Record<string, any>): boolean {
  const v = d[c.field],
    s = String(v ?? '').toLowerCase(),
    w = String(c.value ?? '').toLowerCase();
  switch (c.op) {
    case 'is':
      return s === w;
    case 'is_not':
      return s !== w;
    case 'contains':
      return w !== '' && s.includes(w);
    case 'not_contains':
      return !s.includes(w);
    case 'gte':
      return v != null && Number(v) >= Number(c.value);
    case 'lte':
      return v != null && Number(v) <= Number(c.value);
    default:
      return false;
  }
}
export async function runWorkflow(env: Env, wid: string, event: { type: string; data: any }) {
  const w = await one(env, 'SELECT * FROM workflows WHERE id=?', wid);
  if (!w || !w.enabled) return;
  const trig = J(w.trigger, {} as any),
    d = event.data ?? {},
    log: any[] = [],
    rid = id('run');
  const say = (step: string, ok: boolean, message: string) => log.push({ at: now(), step, ok, message });
  if (trig.type === 'metric.threshold' && !(Number(d.interactions) >= Number(trig.value) && Number(d.previous) < Number(trig.value)))
    return;
  if (trig.type === 'engagement.drop' && Number(d.percent) < Number(trig.value || 20)) return;
  await insert(env, 'workflow_runs', {
    id: rid,
    workflow_id: wid,
    workspace_id: w.workspace_id,
    status: 'running',
    event: JSON.stringify(event).slice(0, 8000),
    started_at: now(),
  });
  let status = 'done';
  try {
    const cond = J(w.conditions, [] as any[]),
      miss = cond.find((c) => !test(c, d));
    if (miss) {
      status = 'skipped';
      say('Conditions', true, `Stopped: ${miss.field} did not match.`);
    } else {
      if (cond.length) say('Conditions', true, 'All conditions matched.');
      // A post made by an automation can trigger others; the depth guard stops endless loops.
      if (
        d.source === 'automation' &&
        ['create_draft', 'schedule_post'].some((x) => J(w.actions, [] as any[]).some((a) => a.type === x)) &&
        trig.type === 'post.published'
      ) {
        status = 'skipped';
        say('Loop guard', true, 'This post came from an automation, so no further post is created.');
      } else
        for (const a of J(w.actions, [] as any[])) {
          let done = false;
          for (let i = 0; !done; i++)
            try {
              say(a.type, true, await act(env, w, a, d));
              done = true;
            } catch (e: any) {
              say(a.type, false, e.message + (i < w.retries ? ' Trying again.' : ''));
              if (i >= w.retries || e.status) throw e;
              await new Promise((r) => setTimeout(r, 500 * 2 ** i));
            }
        }
    }
  } catch (e: any) {
    status = 'failed';
    await notify(env, w.workspace_id, { kind: 'automation', title: `Automation “${w.name}” failed`, body: e.message, link: '/automation' });
  }
  await update(env, 'workflow_runs', { id: rid }, { status, log: JSON.stringify(log), finished_at: now() });
}
async function act(env: Env, w: any, a: any, d: any): Promise<string> {
  const ws = w.workspace_id;
  if (a.type === 'notify') {
    await notify(env, ws, {
      kind: 'automation',
      title: fill(a.title || w.name, d).slice(0, 120),
      body: fill(a.message || '{text}', d).slice(0, 300),
      link: d.postId ? `/compose/${d.postId}` : '/automation',
    });
    return 'The team was notified.';
  }
  const actor = await systemActor(env, ws, w.created_by);
  switch (a.type) {
    case 'create_draft':
    case 'schedule_post': {
      const p = await createPost(env, actor, {
        title: fill(a.title || d.title || '', d).slice(0, 100),
        body: fill(a.text || '{text}', d),
        media: d.mediaId ? [d.mediaId] : [],
        source: 'automation',
        campaignId: d.campaignId || null,
        targets: (a.accounts ?? []).map((x: string) => ({ accountId: x })),
      });
      if (a.type === 'create_draft') {
        await notify(env, ws, {
          kind: 'automation',
          title: 'A draft is ready to review',
          body: p.body.slice(0, 120),
          link: `/compose/${p.id}`,
          users: [w.created_by],
        });
        return `Draft ${p.id} created.`;
      }
      const s = await schedulePost(env, actor, p.id, now() + Math.max(1, Number(a.delayMinutes) || 5) * 6e4);
      return `Post ${p.id} scheduled for ${new Date(s.scheduled_at).toISOString()}${s.approval === 'pending' ? ', waiting for approval' : ''}.`;
    }
    case 'retry_post': {
      if (!d.targetId || d.needsPerson) return 'Skipped: this failure needs a person to check it.';
      const n = (await one(
        env,
        "SELECT COUNT(*) n FROM jobs WHERE ref_id=? AND kind='publish' AND created_at>?",
        d.targetId,
        now() - 864e5,
      ))!.n;
      if (n > 3) return 'Skipped: this post was already retried three times today.';
      await retryTarget(env, actor, d.targetId);
      return 'The post was queued again.';
    }
    case 'schedule_campaign': {
      const cid = a.campaignId || d.campaignId;
      if (!cid) throw new Error('No campaign was given.');
      const ps = await all(
          env,
          "SELECT id FROM posts WHERE workspace_id=? AND campaign_id=? AND status='ready' ORDER BY created_at LIMIT 50",
          ws,
          cid,
        ),
        gap = Math.max(1, Number(a.everyHours) || 24) * 36e5;
      let ok = 0;
      const errs: string[] = [];
      for (const [i, p] of ps.entries())
        try {
          await schedulePost(env, actor, p.id, now() + 5 * 6e4 + i * gap);
          ok++;
        } catch (e: any) {
          errs.push(e.message);
        }
      if (errs.length && !ok) throw new Error(errs[0]);
      return `${ok} of ${ps.length} ready posts scheduled.${errs.length ? ' ' + errs[0] : ''}`;
    }
    case 'create_report': {
      const r = await buildReport(env, actor, {
        name: fill(a.name || 'Automatic report', d),
        kind: 'overview',
        days: Number(a.days) || 30,
      });
      await notify(env, ws, { kind: 'report', title: 'A report is ready', body: r.name, link: `/reports/${r.id}` });
      return `Report ${r.id} created.`;
    }
    case 'label_conversation': {
      if (!d.conversationId) return 'Skipped: there is no conversation.';
      const c = await one(env, 'SELECT labels FROM conversations WHERE id=? AND workspace_id=?', d.conversationId, ws);
      if (!c) return 'Skipped: the conversation is gone.';
      await update(
        env,
        'conversations',
        { id: d.conversationId },
        { labels: JSON.stringify([...new Set([...J(c.labels, []), a.label])]), ...(a.priority ? { priority: a.priority } : {}) },
      );
      return `Labelled “${a.label}”.`;
    }
    case 'call_webhook': {
      const r = await safeFetch(
        env,
        a.url,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workflow: w.name, data: d }) },
        200_000,
      );
      if (r.status >= 300) throw new Error('The address answered with status ' + r.status);
      return `The address answered with ${r.status}.`;
    }
  }
  throw new Error('Unknown action: ' + a.type);
}
const ent = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
export function parseFeed(x: string) {
  const items = x.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) ?? [],
    tag = (s: string, n: string) => ent(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`).exec(s)?.[1] ?? '');
  return {
    title: tag(x.replace(/<(item|entry)[\s>][\s\S]*/, ''), 'title'),
    items: items
      .map((i) => {
        const link =
          tag(i, 'link') ||
          ent(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/.exec(i)?.[1] ?? /<link[^>]*href="([^"]+)"/.exec(i)?.[1] ?? '');
        return {
          title: tag(i, 'title'),
          link,
          id: tag(i, 'guid') || tag(i, 'id') || link,
          summary: (tag(i, 'description') || tag(i, 'summary')).slice(0, 500),
        };
      })
      .filter((i) => i.id && i.title),
  };
}
export async function pollFeed(env: Env, fid: string) {
  const f = await one(env, 'SELECT * FROM feeds WHERE id=?', fid);
  if (!f) return;
  try {
    const r = await safeFetch(env, f.url, {
      headers: { 'user-agent': 'ThiraFeedReader/1.0', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
    });
    if (r.status !== 200) throw new Error('The feed answered with status ' + r.status + '.');
    const p = parseFeed(r.text);
    if (!p.items.length) throw new Error('No items were found at this address.');
    const seen = J<string[] | null>(f.seen, null),
      fresh = seen
        ? p.items
            .filter((i) => !seen.includes(i.id))
            .slice(0, 5)
            .reverse()
        : []; // The first check only remembers what exists.
    await update(
      env,
      'feeds',
      { id: fid },
      {
        seen: JSON.stringify([...new Set([...p.items.map((i) => i.id), ...(seen ?? [])])].slice(0, 300)),
        name: f.name || p.title.slice(0, 100),
        last_error: null,
        last_sync_at: now(),
      },
    );
    for (const i of fresh) {
      await emit(env, f.workspace_id, 'feed.item', {
        title: i.title,
        text: i.title,
        url: i.link,
        link: i.link,
        summary: i.summary,
        feed: f.name || p.title,
      });
      if (f.mode === 'event') continue;
      const actor = await systemActor(env, f.workspace_id, f.created_by);
      const post = await createPost(env, actor, {
        title: i.title.slice(0, 100),
        body: fill(f.template, i),
        source: 'feed',
        targets: J(f.account_ids, [] as string[]).map((x) => ({ accountId: x, options: { link: i.link, title: i.title.slice(0, 100) } })),
      });
      if (f.mode === 'publish')
        try {
          await schedulePost(env, actor, post.id, now() + 6e4);
        } catch (e: any) {
          await notify(env, f.workspace_id, {
            kind: 'publish',
            title: 'A feed post needs attention',
            body: e.message,
            link: `/compose/${post.id}`,
          });
        }
    }
  } catch (e: any) {
    await update(env, 'feeds', { id: fid }, { last_error: e.message, last_sync_at: now() });
  }
}
export async function runEvergreen(env: Env, eid: string) {
  const e = await one(env, 'SELECT * FROM evergreen WHERE id=?', eid);
  if (!e || !e.active || e.next_at > now()) return;
  const items: string[] = J(e.items, []);
  if (!items.length) {
    await update(env, 'evergreen', { id: eid }, { active: 0 });
    return;
  }
  const n = e.cursor % items.length,
    next = e.next_at + e.every_hours * 36e5,
    m = await env.DB.prepare('UPDATE evergreen SET cursor=?,next_at=? WHERE id=? AND cursor=?')
      .bind(e.cursor + 1, next < now() ? now() + e.every_hours * 36e5 : next, eid, e.cursor)
      .run();
  if (!m.meta.changes) return;
  const actor = await systemActor(env, e.workspace_id, e.created_by);
  let src;
  try {
    src = await getPost(env, e.workspace_id, items[n]);
  } catch {
    await update(env, 'evergreen', { id: eid }, { items: JSON.stringify(items.filter((_, i) => i !== n)) });
    return;
  }
  const acc: string[] = J(e.account_ids, []),
    p = await createPost(env, actor, {
      title: src.title,
      body: src.body,
      media: src.media,
      source: 'evergreen',
      timezone: src.timezone,
      campaignId: src.campaign_id,
      targets: acc.map((x) => {
        const t = src.targets.find((y: any) => y.account_id === x);
        return { accountId: x, body: t?.body, media: t?.media, options: t?.options };
      }),
    });
  try {
    await schedulePost(env, actor, p.id, now() + 6e4);
  } catch (x: any) {
    await notify(env, e.workspace_id, { kind: 'publish', title: `“${e.name}” could not post`, body: x.message, link: `/compose/${p.id}` });
  }
}
export { marks };
