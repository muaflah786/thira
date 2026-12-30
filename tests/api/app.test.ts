import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jpeg, start } from './client';
let t: Awaited<ReturnType<typeof start>>, u: any, bs: any;
beforeAll(async () => {
  t = await start(2);
  u = await new t.User('owner@example.com').register();
  bs = await u.bluesky();
});
afterAll(() => t?.stop());
const invite = async (role: string, email: string) => {
  const T = await u.ok('GET', '/team'),
    { link } = await u.ok('POST', '/team/invites', { email, roleId: T.roles.find((r: any) => r.name === role).id });
  return new t.User(email).register({ invite: link.split('/').pop() });
};
describe('sign-in and isolation', () => {
  it('rejects a wrong password with the same message as an unknown address', async () => {
    const x = new t.User('z@example.com'),
      a = await x.call('POST', '/auth/login', { email: 'owner@example.com', password: 'wrong wrong wrong' }),
      b = await x.call('POST', '/auth/login', { email: 'nobody@example.com', password: 'wrong wrong wrong' });
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(a.body).toEqual(b.body);
  });
  it('signs in, sets a protected cookie, and signs out', async () => {
    const x = new t.User('x');
    const r = await x.raw('POST', '/api/auth/login', { email: 'OWNER@example.com', password: 'correct horse battery' });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Lax/i);
    await x.ok('POST', '/auth/logout');
    expect((await x.ok('GET', '/me')).user).toBeNull();
  });
  it('refuses short passwords and duplicate addresses', async () => {
    const x = new t.User('short@example.com');
    expect((await x.call('POST', '/auth/register', { email: x.email, name: 'S', password: 'short' })).status).toBe(400);
    expect(
      (
        await new t.User('owner@example.com').call('POST', '/auth/register', {
          email: 'owner@example.com',
          name: 'S',
          password: 'long enough password',
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
  });
  it('blocks forged writes', async () => {
    expect((await u.raw('POST', '/api/campaigns', { name: 'x' }, { 'x-thira': '' })).status).toBe(403);
    expect((await u.raw('POST', '/api/campaigns', { name: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
  });
  it('keeps workspaces apart', async () => {
    const o = await new t.User('other@example.com').register(),
      p = await u.post([bs]),
      m = await u.upload(jpeg(900, 7));
    for (const path of ['/posts/' + p.id, '/media/' + m.id + '/upload']) expect((await o.call('GET', path)).status).toBe(404);
    expect((await o.call('POST', '/posts', { body: 'x', targets: [{ accountId: bs.id }] })).status).toBe(404);
    expect((await o.call('POST', `/accounts/${bs.id}/diagnose`)).status).toBe(404);
    expect((await o.raw('GET', '/m/' + m.id)).status).toBe(404);
    o.ws = u.ws;
    expect((await o.call('GET', '/posts')).status).toBeGreaterThanOrEqual(401);
    expect((await new t.User('n').call('GET', '/posts')).status).toBe(401);
  });
  it('never returns stored credentials', async () => {
    const s = JSON.stringify([await u.ok('GET', '/accounts'), await u.ok('GET', '/export'), await u.ok('GET', '/integrations')]);
    expect(s).not.toMatch(/good-pass|creds_enc|refreshJwt|secret_enc/);
  });
});
describe('team', () => {
  it('applies role permissions', async () => {
    const v = await invite('Viewer', 'viewer@example.com');
    expect((await v.call('POST', '/posts', { body: 'x' })).status).toBe(403);
    expect((await v.call('GET', '/analytics')).status).toBe(200);
    expect((await v.call('GET', '/audit')).status).toBe(403);
    expect((await v.call('POST', '/keys', { name: 'k', permissions: ['settings.manage'] })).status).toBe(403);
  });
  it('requires approval when the workspace asks for it', async () => {
    await u.ok('PATCH', '/workspace', { requireApproval: true });
    const e = await invite('Editor', 'editor@example.com'),
      p = await e.post([bs], { body: 'Needs approval' });
    await e.ok('POST', `/posts/${p.id}/publish`);
    await new Promise((r) => setTimeout(r, 900));
    const q = await e.ok('GET', '/posts/' + p.id);
    expect([q.status, q.approval]).toEqual(['manual', 'pending']);
    expect((await e.call('POST', `/posts/${p.id}/decide`, { approve: true })).status).toBe(403);
    expect((await u.ok('GET', '/notifications')).some((n: any) => n.kind === 'approval')).toBe(true);
    await u.ok('POST', `/posts/${p.id}/decide`, { approve: true, note: 'Good' });
    expect((await u.until(p.id, 'published')).comments[0].body).toBe('Good');
    await u.ok('PATCH', '/workspace', { requireApproval: false });
  });
  it('limits people to their accounts', async () => {
    const d = await u.discord(),
      c = await invite('Editor', 'limited@example.com'),
      id = (await u.ok('GET', '/team')).members.find((m: any) => m.email === 'limited@example.com').id;
    await u.ok('PATCH', '/team/' + id, { accountIds: [d.id] });
    expect((await c.ok('GET', '/accounts')).map((a: any) => a.id)).toEqual([d.id]);
    const p = await u.post([bs]);
    expect((await c.call('GET', '/posts/' + p.id)).status).toBe(403);
    expect((await c.call('DELETE', '/posts/' + p.id)).status).toBe(403);
    expect((await c.ok('POST', '/posts/bulk', { ids: [p.id], action: 'delete' }))[0].ok).toBe(false);
    expect((await c.call('POST', '/posts', { body: 'x', targets: [{ accountId: bs.id }] })).status).toBe(403);
    // The same limits hold on the overview, in comments and through MCP.
    await u.ok('POST', `/posts/${p.id}/schedule`, { at: Date.now() + 36e5 });
    expect((await c.ok('GET', '/overview')).upcoming.map((x: any) => x.id)).not.toContain(p.id);
    expect((await u.ok('GET', '/overview')).upcoming.map((x: any) => x.id)).toContain(p.id);
    expect((await c.call('POST', '/comments', { type: 'post', id: p.id, body: 'hello' })).status).toBe(403);
    const { key } = await c.ok('POST', '/keys', { name: 'limited', permissions: ['post.create', 'post.publish'] });
    const tool = async (name: string, args: any) => {
      const r = await fetch(t.B + '/mcp', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      return ((await r.json()) as any).result;
    };
    for (const [name, args] of [
      ['get_post', { post_id: p.id }],
      ['cancel_post', { post_id: p.id }],
      ['schedule_post', { post_id: p.id, at: '2027-05-01T10:00:00Z' }],
      ['create_draft', { text: 'x', account_ids: [bs.id] }],
    ] as const)
      expect((await tool(name, args)).isError, name).toBe(true);
    expect((await tool('list_posts', {})).content[0].text).not.toContain(p.id);
    expect((await u.ok('GET', '/posts/' + p.id)).status).toBe('scheduled');
  });
  it('will not let the last manager leave, or a role grow past its creator', async () => {
    const me = (await u.ok('GET', '/me')).user.id,
      T = await u.ok('GET', '/team');
    expect((await u.call('DELETE', '/team/' + me)).status).toBe(400);
    expect((await u.call('PATCH', '/team/' + me, { roleId: T.roles.find((r: any) => r.name === 'Viewer').id })).status).toBe(400);
  });
  it('ties invitations to one address and one use', async () => {
    const T = await u.ok('GET', '/team'),
      { link } = await u.ok('POST', '/team/invites', { email: 'right@example.com', roleId: T.roles[1].id }),
      k = link.split('/').pop();
    expect(
      (
        await new t.User('wrong@example.com').call('POST', '/auth/register', {
          email: 'wrong@example.com',
          name: 'W',
          password: 'long enough password',
          invite: k,
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    await new t.User('right@example.com').register({ invite: k });
    expect((await u.call('GET', '/invites/' + k)).status).toBe(404);
  });
});
describe('media', () => {
  it('stores in parts, serves ranges, and finds duplicates', async () => {
    const b = jpeg(2_500_000, 3),
      h = Buffer.from(await crypto.subtle.digest('SHA-256', b)).toString('hex'),
      m = await u.upload(b, { sha256: h });
    const r = await u.raw('GET', '/m/' + m.id, undefined, { range: 'bytes=1048570-1048585' });
    expect(r.status).toBe(206);
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(b.slice(1048570, 1048586));
    expect(new Uint8Array(await (await u.raw('GET', '/m/' + m.id)).arrayBuffer())).toEqual(b);
    expect((await u.upload(b, { sha256: h })).duplicate).toBe(true);
  });
  it('rejects disguised, unsupported and incomplete files', async () => {
    await expect(u.upload(new TextEncoder().encode('<script>alert(1)</script>'))).rejects.toThrow(/do not match/);
    expect((await u.call('POST', '/media', { name: 'x.svg', mime: 'image/svg+xml', size: 10 })).status).toBe(400);
    const i = await u.ok('POST', '/media', { name: 'a.jpg', mime: 'image/jpeg', size: 2_000_000 });
    expect((await u.call('POST', `/media/${i.id}/complete`)).status).toBe(409);
  });
  it('organises files and protects those in use', async () => {
    const m = await u.upload(jpeg(700, 9)),
      f = await u.ok('POST', '/folders', { name: 'Set', kind: 'collection' });
    await u.ok('POST', `/folders/${f.id}/items`, { mediaIds: [m.id] });
    await u.ok('PATCH', '/media/' + m.id, { tags: ['blue'], favorite: true });
    expect((await u.ok('GET', `/media?collection=${f.id}&q=blue&favorite=1`)).items).toHaveLength(1);
    const p = await u.post([bs], { media: [m.id] });
    await u.ok('POST', `/posts/${p.id}/schedule`, { at: Date.now() + 36e5 });
    expect((await u.call('DELETE', '/media/' + m.id)).status).toBe(409);
    await u.ok('POST', `/posts/${p.id}/cancel`);
    await u.ok('DELETE', '/media/' + m.id);
  });
});
describe('analytics and inbox', () => {
  it('shows real figures and leaves missing ones empty', async () => {
    const p = await u.post([bs], { body: 'Counted' });
    await u.ok('POST', `/posts/${p.id}/publish`);
    await u.until(p.id, 'published');
    await u.ok('POST', `/accounts/${bs.id}/sync`);
    const a = await t.wait(async () => {
      const x = await u.ok('GET', '/analytics');
      return x.totals.posts.value > 0 && x;
    });
    expect(a.totals.followers).toBe(120);
    expect(a.totals.interactions.value).toBe(a.totals.posts.value * 5);
    expect(a.totals.views.value).toBeNull();
    expect(a.totals.reach.value).toBeNull();
    expect((await u.ok('GET', '/analytics/best-times')).enough).toBe(false);
    const r = await u.ok('POST', '/reports', { name: 'R', kind: 'overview' });
    expect((await u.ok('GET', '/reports/' + r.id)).data.missing).toContain('views');
  });
  it('collects a reply, sends an answer, and runs automations on it', async () => {
    const n = (i: number) => ({
      uri: `at://did:x/app.bsky.feed.post/${i}`,
      cid: 'c' + i,
      reason: 'reply',
      indexedAt: new Date().toISOString(),
      author: { did: 'did:x', handle: 'fan.example', displayName: 'Fan' },
      record: { text: 'Question ' + i, reply: { root: { uri: 'at://r', cid: 'r' }, parent: { uri: 'at://r', cid: 'r' } } },
    });
    await t.set({ notifications: [n(1)] });
    await u.ok('POST', `/accounts/${bs.id}/sync`);
    const c = await t.wait(async () => (await u.ok('GET', '/inbox'))[0]);
    expect(c).toMatchObject({ author: 'Fan', kind: 'reply', unread: 1 });
    await u.ok('POST', `/inbox/${c.id}/reply`, { text: 'Thanks!' });
    expect((await u.ok('GET', '/inbox/' + c.id)).messages.map((m: any) => m.direction)).toEqual(['in', 'out']);
    expect(
      Object.values((await t.dbl()).records).some((r: any) => r.record.text === 'Thanks!' && r.record.reply.parent.uri.endsWith('/1')),
    ).toBe(true);
    await u.ok('POST', '/workflows', {
      name: 'Label questions',
      enabled: true,
      trigger: { type: 'inbox.received' },
      conditions: [{ field: 'text', op: 'contains', value: 'question' }],
      actions: [{ type: 'label_conversation', label: 'Question', priority: 'high' }],
    });
    await t.set({ notifications: [n(1), n(2)] });
    await u.ok('POST', `/accounts/${bs.id}/sync`);
    await t.wait(async () => (await u.ok('GET', '/inbox?priority=high')).find((x: any) => x.labels.includes('Question')));
  });
  it('tracks a competitor from public data', async () => {
    const k = await u.ok('POST', '/competitors', { platform: 'bluesky', handle: 'rival.example' });
    const c = await t.wait(async () => {
      const x = (await u.ok('GET', '/competitors')).find((y: any) => y.id === k.id);
      return x?.last_sync_at && x;
    });
    expect(c.last_error).toBeNull();
    expect(c.followers).toBe(120);
    expect((await u.call('POST', '/competitors', { platform: 'linkedin', handle: 'x' })).status).toBe(400);
  });
});
describe('automation', () => {
  it('runs trigger, condition and action, and records skips', async () => {
    const w = await u.ok('POST', '/workflows', {
      name: 'Hook',
      enabled: true,
      trigger: { type: 'webhook.received' },
      conditions: [{ field: 'kind', op: 'is', value: 'go' }],
      actions: [
        { type: 'create_draft', text: 'From hook: {name}', accounts: [bs.id] },
        { type: 'call_webhook', url: t.D + '/hook' },
      ],
    });
    for (const kind of ['go', 'stop'])
      expect((await fetch(`${t.B}/hooks/${w.hook_token}`, { method: 'POST', body: JSON.stringify({ kind, name: 'Ada' }) })).status).toBe(
        202,
      );
    const r = await t.wait(async () => {
      const x = await u.ok('GET', `/workflows/${w.id}/runs`);
      return x.length === 2 && x.every((y: any) => y.status !== 'running') && x;
    });
    expect(r.map((x: any) => x.status).sort()).toEqual(['done', 'skipped']);
    expect((await u.ok('GET', '/posts?q=From hook'))[0].body).toBe('From hook: Ada');
  });
  it('reads a feed without reposting old items', async () => {
    await t.set({ feed: ['old'] });
    const f = await u.ok('POST', '/feeds', {
      url: t.D + '/feed.xml',
      name: '',
      account_ids: [bs.id],
      mode: 'draft',
      template: 'New: {title} {link}',
    });
    await t.wait(async () => (await u.ok('GET', '/feeds')).find((x: any) => x.id === f.id && x.last_sync_at));
    expect(await u.ok('GET', '/posts?q=New:')).toHaveLength(0);
  });
  it('signs outgoing webhooks', async () => {
    const { secret } = await u.ok('POST', '/webhooks', { url: t.D + '/hook', events: ['media.uploaded'] });
    await u.upload(jpeg(800, 11));
    const h = await t.wait(async () => (await t.dbl()).hooks.find((x: any) => x.body.includes('media.uploaded')));
    const k = Object.keys(h.headers).find((x) => /signature/.test(x))!;
    expect(secret).toMatch(/^whsec_/);
    expect(h.headers[k]).toMatch(/[0-9a-f]{64}/);
  });
});
describe('AI', () => {
  it('says so when no model is set up', async () => {
    expect((await u.call('POST', '/ai/generate', { tool: 'caption', prompt: 'x' })).body.error.code).toBe('ai_not_configured');
    expect((await u.ok('POST', '/ai/assistant', { messages: [{ role: 'user', content: 'How am I doing?' }] })).computedOnly).toBe(true);
  });
  it('writes, adapts, and corrects malformed answers', async () => {
    await u.ok('PUT', '/ai', { provider: 'openai', model: 'm', base: t.D + '/ai', key: 'sk-test-value' });
    expect(JSON.stringify(await u.ok('GET', '/ai'))).not.toMatch(/sk-test-value/);
    expect(await u.ok('POST', '/ai/generate', { tool: 'caption', prompt: 'Coffee' })).toEqual(['One', 'Two', 'Three']);
    expect(await u.ok('POST', '/ai/generate', { tool: 'caption', prompt: 'make-bad-json' })).toEqual(['fixed one']);
    expect(await u.ok('POST', '/ai/adapt', { text: 'Hi', platforms: ['bluesky', 'x'] })).toEqual({
      bluesky: 'Adapted for bluesky',
      x: 'Adapted for x',
    });
  });
  it('runs a full campaign and waits for approval before scheduling', async () => {
    const { id } = await u.ok('POST', '/agent-runs', { goal: 'Coffee week', pipeline: 'campaign', accounts: [bs.id], count: 2 });
    const get = async (s: string) =>
      t.wait(async () => {
        const r = (await u.ok('GET', '/agent-runs')).find((x: any) => x.id === id);
        if (r.status === 'failed') throw new Error(JSON.stringify(r.plan));
        return r.status === s && r;
      }, 20000);
    const r: any = await get('waiting');
    expect(r.context.drafts).toHaveLength(2);
    expect((await u.ok('GET', '/posts/' + r.context.drafts[0])).status).toBe('draft');
    await u.ok('POST', `/agent-runs/${id}/approve`);
    await get('done');
    expect((await u.ok('GET', '/posts/' + r.context.drafts[0])).status).toBe('scheduled');
  });
});
describe('public surfaces', () => {
  it('serves MCP to API keys only, within the key’s permissions', async () => {
    const { key } = await u.ok('POST', '/keys', { name: 'k', permissions: ['post.create'] }),
      rpc = async (method: string, params: any = {}, auth = 'Bearer ' + key) => {
        const r = await fetch(t.B + '/mcp', {
          method: 'POST',
          headers: { authorization: auth, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        return { status: r.status, ...((await r.json()) as any) };
      };
    expect((await rpc('tools/list')).result.tools).toHaveLength(9);
    const d = await rpc('tools/call', { name: 'create_draft', arguments: { text: 'By MCP', account_ids: [bs.id] } });
    const id = JSON.parse(d.result.content[0].text).post.id;
    expect(
      (await rpc('tools/call', { name: 'schedule_post', arguments: { post_id: id, at: '2027-01-01T00:00:00Z' } })).result.isError,
    ).toBe(true);
    expect((await rpc('tools/list', {}, 'Bearer thira_wrong')).status).toBe(401);
  });
  it('counts visits and clicks on a public page without scripts running from titles', async () => {
    await u.ok('POST', '/bio', {
      slug: 'my-page',
      title: '<script>x</script>',
      bio: '',
      avatar_media: null,
      theme: 'tide',
      links: [{ id: 'a', label: 'Shop', url: 'https://example.com/', on: true }],
      published: true,
    });
    const h = await (await fetch(t.B + '/b/my-page')).text();
    expect(h).not.toContain('<script>');
    expect(h).toContain('Shop');
    expect((await fetch(t.B + '/b/my-page/go/a', { redirect: 'manual' })).headers.get('location')).toBe('https://example.com/');
    const l = await u.ok('POST', '/links', { url: 'https://example.com/?utm_source=x' });
    await fetch(t.B + '/l/' + l.slug, { redirect: 'manual' });
    expect((await u.ok('GET', '/links'))[0].clicks).toBe(1);
    expect((await u.ok('GET', '/bio')).pages[0].hits).toHaveLength(2);
  });
  it('slows down password guessing', async () => {
    let s = 0;
    for (let i = 0; i < 15 && s !== 429; i++)
      s = (await new t.User('q').call('POST', '/auth/login', { email: 'victim@example.com', password: 'guess guess ' + i })).status;
    expect(s).toBe(429);
  });
});
