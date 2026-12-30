import { Actor, AppError, Env, J, all, need } from './lib';
import { PLATFORMS } from '../shared/platforms';
import { addDays } from '../shared/time';
import { analytics, bestTimes, facts, today } from './analytics';
import { cancelPost, createPost, getPost, guardPost, hydrate, visiblePosts, schedulePost, validatePost } from './posts';
const S = (d: string, x: any = {}) => ({ type: 'string', description: d, ...x }),
  obj = (p: any, r: string[] = []) => ({ type: 'object', properties: p, required: r });
const tools: Record<string, { d: string; s: any; ro?: boolean; f(env: Env, a: Actor, i: any): Promise<any> }> = {
  list_accounts: {
    d: 'List connected social accounts with their status and what each network supports.',
    s: obj({}),
    ro: true,
    f: async (e, a) =>
      (await all(e, 'SELECT id,platform,name,username,status,last_sync_at FROM accounts WHERE workspace_id=?', a.workspaceId))
        .filter((x) => !a.accountIds || a.accountIds.includes(x.id))
        .map((x) => ({ ...x, capabilities: PLATFORMS.find((p) => p.id === x.platform)!.caps })),
  },
  list_posts: {
    d: 'List posts, optionally by status or scheduled date range.',
    s: obj({ status: S('draft, ready, scheduled, published, failed, manual or cancelled'), from: S('YYYY-MM-DD'), to: S('YYYY-MM-DD') }),
    ro: true,
    f: async (e, a, i) =>
      visiblePosts(
        a,
        await hydrate(
          e,
          a.workspaceId,
          await all(
            e,
            'SELECT * FROM posts WHERE workspace_id=? AND (? IS NULL OR status=?) AND (? IS NULL OR scheduled_at>=?) AND (? IS NULL OR scheduled_at<?) ORDER BY COALESCE(scheduled_at,updated_at) DESC LIMIT 50',
            a.workspaceId,
            i.status ?? null,
            i.status ?? null,
            i.from ?? null,
            i.from ? Date.parse(i.from) : null,
            i.to ?? null,
            i.to ? Date.parse(addDays(i.to, 1)) : null,
          ),
        ),
      ),
  },
  create_draft: {
    d: 'Create a draft post for one or more accounts. Nothing is published. The result lists validation problems.',
    s: obj(
      {
        text: S('Post text'),
        title: S('Internal title; also used as the title on YouTube and Pinterest'),
        account_ids: { type: 'array', items: { type: 'string' } },
        media_ids: { type: 'array', items: { type: 'string' } },
        variants: { type: 'object', description: 'Optional text per account id', additionalProperties: { type: 'string' } },
      },
      ['text', 'account_ids'],
    ),
    f: async (e, a, i) => {
      const p = await createPost(e, a, {
        title: i.title,
        body: i.text,
        media: i.media_ids,
        source: 'mcp',
        targets: i.account_ids.map((x: string) => ({ accountId: x, body: i.variants?.[x], options: i.title ? { title: i.title } : {} })),
      });
      return { post: p, validation: await validatePost(e, p) };
    },
  },
  schedule_post: {
    d: 'Schedule an existing draft. This will publish to the real accounts at that time, subject to the workspace’s approval rules.',
    s: obj({ post_id: S('Post id'), at: S('ISO 8601 date and time with offset, e.g. 2027-01-15T10:00:00+05:30') }, ['post_id', 'at']),
    f: async (e, a, i) => {
      if (!/(Z|[+-]\d\d:?\d\d)$/.test(i.at)) throw new AppError(400, 'Include a UTC offset in the time.');
      await guardPost(e, a, i.post_id, false);
      return schedulePost(e, a, i.post_id, Date.parse(i.at));
    },
  },
  cancel_post: {
    d: 'Cancel a scheduled post.',
    s: obj({ post_id: S('Post id') }, ['post_id']),
    f: async (e, a, i) => {
      await guardPost(e, a, i.post_id, false);
      return cancelPost(e, a, i.post_id, 'cancelled');
    },
  },
  get_post: {
    d: 'Get one post with the publishing status for each account.',
    s: obj({ post_id: S('Post id') }, ['post_id']),
    ro: true,
    f: async (e, a, i) => {
      await guardPost(e, a, i.post_id, true);
      return getPost(e, a.workspaceId, i.post_id);
    },
  },
  get_analytics: {
    d: 'Performance for a date range. A null metric means the network does not provide it.',
    s: obj({ from: S('YYYY-MM-DD'), to: S('YYYY-MM-DD') }),
    ro: true,
    f: async (e, a, i) => {
      need(a, 'analytics.view');
      const to = i.to ?? (await today(e, a.workspaceId)),
        { posts, ...r } = await analytics(e, a.workspaceId, { from: i.from ?? addDays(to, -29), to, accounts: a.accountIds });
      return r;
    },
  },
  get_insights: {
    d: 'Plain-language findings and best posting times computed from stored data.',
    s: obj({ days: { type: 'number' } }),
    ro: true,
    f: async (e, a, i) => {
      need(a, 'analytics.view');
      return {
        findings: (await facts(e, a.workspaceId, a.accountIds, Math.min(365, i.days ?? 30))).lines,
        best_times: await bestTimes(e, a.workspaceId, a.accountIds),
      };
    },
  },
  list_inbox: {
    d: 'List open conversations from the unified inbox.',
    s: obj({}),
    ro: true,
    f: async (e, a) =>
      (
        await all(
          e,
          "SELECT id,account_id,kind,author,snippet,url,last_at,priority,labels FROM conversations WHERE workspace_id=? AND status='open' ORDER BY last_at DESC LIMIT 50",
          a.workspaceId,
        )
      )
        .filter((x) => !a.accountIds || a.accountIds.includes(x.account_id))
        .map((x) => ({ ...x, labels: J(x.labels, []) })),
  },
};
/** Stateless MCP over streamable HTTP (JSON responses). */
export async function mcp(env: Env, a: Actor, req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  let m: any;
  const rep = (idv: any, b: any) => Response.json({ jsonrpc: '2.0', id: idv, ...b });
  try {
    m = await req.json();
  } catch {
    return rep(null, { error: { code: -32700, message: 'Parse error' } });
  }
  if (Array.isArray(m) || m?.jsonrpc !== '2.0') return rep(null, { error: { code: -32600, message: 'Invalid request' } });
  if (m.id === undefined) return new Response(null, { status: 202 });
  const V = ['2025-11-25', '2025-06-18', '2025-03-26'];
  switch (m.method) {
    case 'initialize':
      return rep(m.id, {
        result: {
          protocolVersion: V.includes(m.params?.protocolVersion) ? m.params.protocolVersion : V[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'thira', version: '1.0.0' },
          instructions:
            'Thira manages social media posts. Create drafts freely. Ask the person before calling schedule_post, because it publishes to real accounts.',
        },
      });
    case 'ping':
      return rep(m.id, { result: {} });
    case 'tools/list':
      return rep(m.id, {
        result: {
          tools: Object.entries(tools).map(([name, t]) => ({
            name,
            description: t.d,
            inputSchema: t.s,
            annotations: { readOnlyHint: !!t.ro, destructiveHint: name === 'schedule_post' || name === 'cancel_post' },
          })),
        },
      });
    case 'tools/call': {
      const t = tools[m.params?.name];
      if (!t) return rep(m.id, { error: { code: -32602, message: 'Unknown tool' } });
      try {
        const i = m.params.arguments ?? {};
        for (const k of t.s.required) if (i[k] === undefined) throw new AppError(400, `Missing "${k}".`);
        return rep(m.id, { result: { content: [{ type: 'text', text: JSON.stringify(await t.f(env, a, i)) }] } });
      } catch (e: any) {
        if (!(e instanceof AppError)) console.error('mcp', e);
        return rep(m.id, {
          result: { isError: true, content: [{ type: 'text', text: e instanceof AppError ? e.message : 'Something went wrong.' }] },
        });
      }
    }
  }
  return rep(m.id, { error: { code: -32601, message: 'Method not found' } });
}
