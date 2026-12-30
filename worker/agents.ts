import { Actor, AppError, Env, J, all, bad, enqueue, id, insert, kick, now, notify, one, safeFetch, update, marks } from './lib';
import { adapt, aiConfig, completeJson, GUARD, strings, voiceOf } from './ai';
import { bestTimes, competitorData, facts } from './analytics';
import { createPost, getPost, schedulePost, settingsOf, systemActor, validatePost } from './posts';
import { buildReport } from './reports';
import { dayKey, utcToZoned, zonedToUtc, addDays } from '../shared/time';
import { ACTIONS, PLATFORMS, TRIGGERS } from '../shared/platforms';
interface Run {
  env: Env;
  ws: string;
  actor: Actor;
  goal: string;
  ctx: any;
  log(m: string): void;
}
interface Agent {
  id: string;
  name: string;
  duty: string;
  tools: string[];
  permission: string;
  writes: boolean;
  run(r: Run): Promise<string>;
}
export class NeedsApproval extends Error {}
const ask = <T>(r: Run, role: string, u: string, check: (v: any) => T) =>
  voiceOf(r.env, r.ws).then((v) =>
    completeJson(r.env, r.ws, `${GUARD}${v}\nYou are the ${role}.`, `Goal: <data>${r.goal}</data>\n${u}`, check),
  );
const str = (v: any, k: string, max = 4000) => {
  if (typeof v?.[k] !== 'string' || !v[k].trim()) throw new Error(`"${k}" must be text`);
  return v[k].trim().slice(0, max) as string;
};
const strip = (h: string) =>
  h
    .replace(/<(script|style|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&\w+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
async function accountsOf(r: Run) {
  const ids: string[] = r.ctx.accounts ?? [];
  if (!ids.length) return [];
  return all(r.env, `SELECT id,platform,name FROM accounts WHERE workspace_id=? AND id IN (${marks(ids)})`, r.ws, ...ids);
}

export const AGENTS: Agent[] = [
  {
    id: 'research',
    name: 'Research',
    duty: 'Gathers source material from links in the goal, Wikipedia, and your own best posts.',
    tools: ['read web page', 'search Wikipedia', 'read analytics'],
    permission: 'ai.use',
    writes: false,
    async run(r) {
      const src: any[] = [];
      for (const u of (r.goal.match(/https?:\/\/[^\s<>"')]+/g) ?? []).slice(0, 3))
        try {
          const p = await safeFetch(r.env, u, { headers: { 'user-agent': 'ThiraResearch/1.0' } });
          src.push({ title: /<title[^>]*>([^<]*)/i.exec(p.text)?.[1]?.trim() || u, url: u, text: strip(p.text).slice(0, 5000) });
        } catch (e: any) {
          r.log(`Could not read ${u}: ${e.message}`);
        }
      const q = await ask(
        r,
        'research agent',
        'Give the 1 to 3 best encyclopedia search terms for this topic as a JSON array of strings.',
        (v) => strings(v).slice(0, 3),
      );
      for (const t of q)
        try {
          const s = J(
            (
              await safeFetch(
                r.env,
                'https://en.wikipedia.org/w/api.php?' +
                  new URLSearchParams({
                    action: 'query',
                    format: 'json',
                    generator: 'search',
                    gsrsearch: t,
                    gsrlimit: '1',
                    prop: 'extracts',
                    exintro: '1',
                    explaintext: '1',
                  }),
                { headers: { 'user-agent': 'ThiraResearch/1.0' } },
              )
            ).text,
            {} as any,
          );
          for (const p of Object.values(s.query?.pages ?? {}) as any[])
            if (!src.some((x) => x.title === p.title))
              src.push({ title: p.title, url: `https://en.wikipedia.org/?curid=${p.pageid}`, text: (p.extract ?? '').slice(0, 2500) });
        } catch (e: any) {
          r.log(`Wikipedia search failed: ${e.message}`);
        }
      r.ctx.sources = src.map(({ title, url }) => ({ title, url }));
      r.ctx.notes = src.length
        ? await ask(
            r,
            'research agent',
            `Extract 5 to 10 useful facts for social posts from these sources only. JSON array of strings, each ending with its source title in brackets.\n<data>${JSON.stringify(src).slice(0, 16000)}</data>`,
            strings,
          )
        : [];
      return src.length
        ? `Collected ${r.ctx.notes.length} ${r.ctx.notes.length === 1 ? 'fact' : 'facts'} from ${src.length} ${src.length === 1 ? 'source' : 'sources'}.`
        : 'No sources were found, so later steps will avoid factual claims.';
    },
  },
  {
    id: 'strategy',
    name: 'Content strategy',
    duty: 'Turns the goal and research into a short content plan.',
    tools: ['read analytics', 'AI model'],
    permission: 'ai.use',
    writes: false,
    async run(r) {
      const f = (await facts(r.env, r.ws, r.actor.accountIds)).lines;
      const n = Math.min(7, Math.max(1, Number(r.ctx.count) || 3));
      r.ctx.plan = await ask(
        r,
        'content strategy agent',
        `Plan exactly ${n} posts. JSON array of objects {"angle": string, "purpose": string}. Research notes: <data>${JSON.stringify(r.ctx.notes ?? [])}</data> Performance data: <data>${f.join('\n')}</data>`,
        (v) => {
          if (!Array.isArray(v) || !v.length) throw new Error('expected a list');
          return v.slice(0, n).map((x: any) => ({ angle: str(x, 'angle', 400), purpose: String(x.purpose ?? '').slice(0, 300) }));
        },
      );
      return `Planned ${r.ctx.plan.length} posts.`;
    },
  },
  {
    id: 'writing',
    name: 'Content writing',
    duty: 'Writes a title and text for each planned post.',
    tools: ['AI model', 'brand voice'],
    permission: 'ai.use',
    writes: false,
    async run(r) {
      const plan = r.ctx.plan ?? [{ angle: r.goal, purpose: '' }];
      r.ctx.posts = await ask(
        r,
        'writing agent',
        `Write one post per item of this plan. JSON array of ${plan.length} objects {"title": under 90 characters, "text": string}. Use facts only from the notes. Plan: <data>${JSON.stringify(plan)}</data> Notes: <data>${JSON.stringify(r.ctx.notes ?? [])}</data>`,
        (v) => {
          if (!Array.isArray(v) || v.length < plan.length) throw new Error(`expected ${plan.length} posts`);
          return v.slice(0, plan.length).map((x: any) => ({ title: str(x, 'title', 100), text: str(x, 'text') }));
        },
      );
      return `Wrote ${r.ctx.posts.length} posts.`;
    },
  },
  {
    id: 'hashtag',
    name: 'Hashtag research',
    duty: 'Suggests hashtags, starting from those that already work for you and your competitors.',
    tools: ['read posts', 'read competitors', 'AI model'],
    permission: 'ai.use',
    writes: false,
    async run(r) {
      const c = new Map<string, number>();
      for (const p of await all(r.env, 'SELECT text FROM remote_posts WHERE workspace_id=? ORDER BY published_at DESC LIMIT 200', r.ws))
        for (const t of p.text.match(/#[\p{L}\p{N}_]+/gu) ?? []) c.set(t.toLowerCase(), (c.get(t.toLowerCase()) ?? 0) + 1);
      for (const k of await competitorData(r.env, r.ws)) for (const [t, n] of k.hashtags) c.set(t, (c.get(t) ?? 0) + n);
      const known = [...c]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 30)
        .map((x) => x[0]);
      r.ctx.hashtags = (
        await ask(
          r,
          'hashtag agent',
          `Choose 5 to 8 relevant hashtags as a JSON array. Prefer fitting ones from this list of tags already in use: <data>${known.join(' ')}</data>`,
          strings,
        )
      )
        .map((t) => '#' + t.replace(/^#|\s/g, ''))
        .slice(0, 8);
      return `${r.ctx.hashtags.join(' ')} (${known.length} tags already in use were considered)`;
    },
  },
  {
    id: 'adaptation',
    name: 'Platform adaptation',
    duty: 'Rewrites each post for every selected network, within its limits.',
    tools: ['AI model', 'platform rules'],
    permission: 'ai.use',
    writes: false,
    async run(r) {
      const acc = await accountsOf(r),
        ps = [...new Set(acc.map((a) => a.platform))];
      if (!ps.length) return 'No accounts were selected, so the posts stay in one general version.';
      for (const p of r.ctx.posts ?? [])
        p.variants = await adapt(
          r.env,
          r.ws,
          p.text + (r.ctx.hashtags ? `\n\nHashtags to use where they suit the network: ${r.ctx.hashtags.join(' ')}` : ''),
          ps,
        );
      return `Prepared versions for ${ps.map((x) => PLATFORMS.find((q) => q.id === x)!.name).join(', ')}.`;
    },
  },
  {
    id: 'publishing',
    name: 'Publishing',
    duty: 'Saves drafts and checks them against each network’s rules. Never publishes on its own.',
    tools: ['create draft', 'validate post'],
    permission: 'post.create',
    writes: true,
    async run(r) {
      const acc = await accountsOf(r);
      r.ctx.drafts ??= [];
      const issues: string[] = [];
      for (const [i, p] of (r.ctx.posts ?? []).entries()) {
        if (!r.ctx.drafts[i])
          r.ctx.drafts[i] = (
            await createPost(r.env, r.actor, {
              title: p.title,
              body: p.text,
              source: 'agent',
              campaignId: r.ctx.campaignId,
              targets: acc.map((a) => ({ accountId: a.id, body: p.variants?.[a.platform] ?? null, options: { title: p.title } })),
            })
          ).id;
        const v = await validatePost(r.env, await getPost(r.env, r.ws, r.ctx.drafts[i]));
        for (const x of v) for (const y of x.issues) if (y.level === 'error') issues.push(`${p.title} on ${x.platform}: ${y.message}`);
      }
      r.ctx.issues = issues;
      issues.forEach((x) => r.log(x));
      return `${r.ctx.drafts.length} drafts saved. ${issues.length ? issues.length + ' problems to fix before scheduling.' : 'All pass validation.'}`;
    },
  },
  {
    id: 'scheduling',
    name: 'Scheduling',
    duty: 'Places valid drafts at your best times. Waits for approval unless you allow agents to schedule.',
    tools: ['best times', 'schedule post'],
    permission: 'post.publish',
    writes: true,
    async run(r) {
      const tz = (await one(r.env, 'SELECT timezone FROM workspaces WHERE id=?', r.ws))!.timezone;
      if (!r.ctx.slots) {
        const b = await bestTimes(r.env, r.ws, r.actor.accountIds),
          hours = b.enough ? [...new Set(b.best.map((x) => x.hour))] : [10];
        r.ctx.slots = (r.ctx.drafts ?? []).map((_: any, i: number) =>
          zonedToUtc(`${addDays(dayKey(now(), tz), i + 1)}T${String(hours[i % hours.length]).padStart(2, '0')}:00`, tz),
        );
        r.log(b.enough ? 'Times come from your own results.' : 'There is not enough data for best times, so 10:00 is used.');
      }
      if (!(r.ctx.accounts ?? []).length) return 'No accounts were selected, so the drafts were not scheduled.';
      if (!r.ctx.approved && !(await settingsOf(r.env, r.ws)).agentsCanSchedule)
        throw new NeedsApproval(
          `Ready to schedule ${r.ctx.drafts.length} drafts: ${r.ctx.slots.map((s: number) => utcToZoned(s, tz).replace('T', ' ')).join(', ')}.`,
        );
      let n = 0;
      for (const [i, d] of r.ctx.drafts.entries())
        try {
          await schedulePost(r.env, r.actor, d, Math.max(r.ctx.slots[i], now() + 5 * 6e4));
          n++;
        } catch (e: any) {
          r.log(e.message);
        }
      return `${n} of ${r.ctx.drafts.length} drafts scheduled.`;
    },
  },
  {
    id: 'analytics',
    name: 'Analytics',
    duty: 'Computes what happened from stored data.',
    tools: ['read analytics'],
    permission: 'analytics.view',
    writes: false,
    async run(r) {
      r.ctx.facts = (await facts(r.env, r.ws, r.actor.accountIds)).lines;
      r.ctx.facts.forEach((l: string) => r.log(l));
      return `${r.ctx.facts.length} findings computed from stored data.`;
    },
  },
  {
    id: 'competitor',
    name: 'Competitor research',
    duty: 'Compares the public results of tracked competitors.',
    tools: ['read competitors'],
    permission: 'analytics.view',
    writes: false,
    async run(r) {
      const c = await competitorData(r.env, r.ws);
      r.ctx.competitors = c.map(
        (x) =>
          `${x.name ?? x.handle} (${x.platform}): ${x.followers ?? 'unknown'} followers, ${x.postsPerWeek} posts a week, ${x.avgInteractions ?? 'unknown'} interactions per post.`,
      );
      r.ctx.competitors.forEach((l: string) => r.log(l));
      return c.length ? `Compared ${c.length} competitors.` : 'No competitors are being tracked.';
    },
  },
  {
    id: 'community',
    name: 'Community management',
    duty: 'Drafts replies to open conversations. A person sends them.',
    tools: ['read inbox', 'AI model'],
    permission: 'inbox.reply',
    writes: false,
    async run(r) {
      const o = await all(
        r.env,
        "SELECT id,author,snippet,kind FROM conversations WHERE workspace_id=? AND status='open' ORDER BY last_at DESC LIMIT 8",
        r.ws,
      );
      if (!o.length) return 'There are no open conversations.';
      const s = await ask(
        r,
        'community agent',
        `Draft a short, helpful reply to each message. Do not promise anything. JSON array of ${o.length} strings in the same order.\n<data>${JSON.stringify(o.map((x) => ({ from: x.author, text: x.snippet })))}</data>`,
        strings,
      );
      r.ctx.replies = o.map((x, i) => ({ conversationId: x.id, author: x.author, text: x.snippet, reply: s[i] ?? '' }));
      return `Drafted ${r.ctx.replies.length} replies for you to review.`;
    },
  },
  {
    id: 'reporting',
    name: 'Reporting',
    duty: 'Saves a report from stored data, with a short commentary.',
    tools: ['create report', 'AI model'],
    permission: 'analytics.view',
    writes: true,
    async run(r) {
      const f = [...(r.ctx.facts ?? (await facts(r.env, r.ws, r.actor.accountIds)).lines), ...(r.ctx.competitors ?? [])],
        note = await ask(
          r,
          'reporting agent',
          `Write a commentary of at most 150 words using only these figures. Say which data is missing. JSON object {"note": string}.\n<data>${f.join('\n')}</data>`,
          (v) => str(v, 'note', 2500),
        );
      const rep = await buildReport(r.env, r.actor, {
        name: r.goal.slice(0, 80),
        kind: 'overview',
        note,
        sections: [
          'summary',
          'accounts',
          'trend',
          'platforms',
          'formats',
          'top',
          'times',
          ...(r.ctx.competitors?.length ? ['competitors'] : []),
        ],
      });
      r.ctx.reportId = rep.id;
      return 'The report was saved.';
    },
  },
  {
    id: 'automation',
    name: 'Workflow automation',
    duty: 'Designs an automation and saves it switched off for you to check.',
    tools: ['create workflow', 'AI model'],
    permission: 'automation.manage',
    writes: true,
    async run(r) {
      const w = await ask(
        r,
        'automation agent',
        `Design one automation. JSON object {"name", "trigger": {"type", "value"?}, "conditions": [{"field","op","value"}], "actions": [{"type", "title"?, "message"?, "text"?}]}. Trigger types: ${TRIGGERS.map((t) => t[0]).join(', ')}. Action types: ${ACTIONS.map((t) => t[0]).join(', ')}. Condition ops: is, is_not, contains, not_contains, gte, lte.`,
        (v) => {
          if (!TRIGGERS.some((t) => t[0] === v?.trigger?.type)) throw new Error('unknown trigger type');
          if (!Array.isArray(v.actions) || !v.actions.length || v.actions.some((a: any) => !ACTIONS.some((t) => t[0] === a.type)))
            throw new Error('unknown action type');
          return {
            name: str(v, 'name', 100),
            trigger: v.trigger,
            conditions: (Array.isArray(v.conditions) ? v.conditions : []).filter((c: any) => c?.field && c?.op),
            actions: v.actions,
          };
        },
      );
      const wid = id('wfl');
      await insert(r.env, 'workflows', {
        id: wid,
        workspace_id: r.ws,
        name: w.name,
        enabled: 0,
        trigger: JSON.stringify(w.trigger),
        conditions: JSON.stringify(w.conditions),
        actions: JSON.stringify(w.actions),
        created_by: r.actor.userId,
        created_at: now(),
        updated_at: now(),
      });
      r.ctx.workflowId = wid;
      return `“${w.name}” was saved, switched off.`;
    },
  },
];
export const PIPELINES: Record<string, { name: string; agents: string[] }> = {
  campaign: {
    name: 'Create a content campaign',
    agents: ['research', 'strategy', 'writing', 'hashtag', 'adaptation', 'publishing', 'scheduling'],
  },
  posts: { name: 'Write and adapt posts', agents: ['writing', 'hashtag', 'adaptation', 'publishing'] },
  report: { name: 'Analyse results and report', agents: ['analytics', 'competitor', 'reporting'] },
  community: { name: 'Draft replies for the inbox', agents: ['community'] },
  automation: { name: 'Design an automation', agents: ['automation'] },
};
export async function startRun(
  env: Env,
  a: Actor,
  i: { goal: string; pipeline?: string; agents?: string[]; accounts?: string[]; campaignId?: string; count?: number },
) {
  if (!i.goal?.trim()) throw bad('Describe the goal.');
  if (!(await aiConfig(env, a.workspaceId)))
    throw new AppError(409, 'Agents need an AI provider. Add one in Settings → AI.', 'ai_not_configured');
  let ids = i.agents?.length ? i.agents : i.pipeline ? PIPELINES[i.pipeline]?.agents : null;
  if (!ids)
    ids = await completeJson(
      env,
      a.workspaceId,
      'You coordinate specialised agents for a social media team.',
      `Pick the agents needed, in working order, for this goal: <data>${i.goal}</data>\nAgents: ${AGENTS.map((x) => `${x.id}: ${x.duty}`).join('\n')}\nReturn a JSON array of agent ids.`,
      (v) => {
        const s = strings(v).filter((x) => AGENTS.some((g) => g.id === x));
        if (!s.length) throw new Error('use the listed ids');
        return AGENTS.filter((g) => s.includes(g.id)).map((g) => g.id);
      },
    );
  const steps = ids.map((x) => {
    const g = AGENTS.find((y) => y.id === x);
    if (!g) throw bad('Unknown agent: ' + x);
    if (!a.permissions.includes(g.permission)) throw new AppError(403, `Your role does not allow the ${g.name} agent.`, 'forbidden');
    return { agent: x, status: 'pending' };
  });
  if (a.accountIds && (i.accounts ?? []).some((x) => !a.accountIds!.includes(x)))
    throw new AppError(403, 'You do not have access to one of these accounts.', 'forbidden');
  const rid = id('agr');
  await insert(env, 'agent_runs', {
    id: rid,
    workspace_id: a.workspaceId,
    goal: i.goal.slice(0, 4000),
    status: 'running',
    plan: JSON.stringify(steps),
    context: JSON.stringify({ accounts: i.accounts ?? [], campaignId: i.campaignId, count: i.count }),
    created_by: a.userId,
    created_at: now(),
    updated_at: now(),
  });
  await enqueue(env, { kind: 'agent', ws: a.workspaceId, ref: rid, max: 3 });
  await kick(env);
  return rid;
}
/** Runs one agent, saves, and reports whether more remain. Each step is resumable on its own. */
export async function stepAgentRun(env: Env, rid: string): Promise<boolean> {
  const r = await one(env, 'SELECT * FROM agent_runs WHERE id=?', rid);
  if (!r || r.status !== 'running') return false;
  const plan: any[] = J(r.plan, []),
    log: any[] = J(r.log, []),
    ctx = J(r.context, {} as any),
    s = plan[r.cursor];
  if (!s) return false;
  const g = AGENTS.find((x) => x.id === s.agent)!;
  const save = (x: any) =>
    update(
      env,
      'agent_runs',
      { id: rid },
      { plan: JSON.stringify(plan), log: JSON.stringify(log.slice(-200)), context: JSON.stringify(ctx), updated_at: now(), ...x },
    );
  s.status = 'running';
  s.startedAt = now();
  await save({});
  try {
    const actor = await systemActor(env, r.workspace_id, r.created_by);
    if (!actor.permissions.includes(g.permission))
      throw new AppError(403, `The ${g.name} agent is outside this person’s permissions.`, 'forbidden');
    s.summary = await g.run({
      env,
      ws: r.workspace_id,
      actor,
      goal: r.goal,
      ctx,
      log: (m) => log.push({ at: now(), agent: g.id, message: m.slice(0, 400) }),
    });
    s.status = 'done';
    s.finishedAt = now();
    log.push({ at: now(), agent: g.id, message: s.summary });
    const last = r.cursor + 1 >= plan.length;
    await save({ cursor: r.cursor + 1, status: last ? 'done' : 'running' });
    if (last)
      await notify(env, r.workspace_id, {
        kind: 'agent',
        title: 'The agents have finished',
        body: r.goal.slice(0, 120),
        link: '/ai?tab=agents',
        users: [r.created_by],
      });
    return !last;
  } catch (e: any) {
    if (e instanceof NeedsApproval) {
      s.status = 'waiting';
      s.summary = e.message;
      await save({ status: 'waiting' });
      await notify(env, r.workspace_id, {
        kind: 'agent',
        title: 'The agents need your approval',
        body: e.message,
        link: '/ai?tab=agents',
        users: [r.created_by],
      });
      return false;
    }
    s.status = 'failed';
    s.summary = e.message;
    log.push({ at: now(), agent: g.id, message: 'Failed: ' + e.message });
    await save({ status: 'failed' });
    return false;
  }
}
