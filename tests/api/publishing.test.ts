import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { jpeg, mp4, start } from './client';
let t: Awaited<ReturnType<typeof start>>, u: any, bs: any, dc: any;
const H = 36e5;
beforeAll(async () => {
  t = await start(1);
  u = await new t.User('pub@example.com').register();
  bs = await u.bluesky();
  dc = await u.discord();
});
afterAll(() => t?.stop());
beforeEach(() => t.reset());
describe('publishing', () => {
  it('publishes, and records the address only after the network confirms', async () => {
    const p = await u.post([bs]);
    expect(p.status).toBe('draft');
    await u.ok('POST', `/posts/${p.id}/publish`);
    const q = await u.until(p.id, 'published');
    expect(q.targets[0].remote_url).toMatch(/^https:\/\/bsky\.app\/profile\/tester\.example\/post\//);
    expect(Object.keys((await t.dbl()).records)).toHaveLength(1);
  });
  it('waits for the scheduled time', async () => {
    const p = await u.post([bs]),
      at = Date.now() + 2500;
    await u.ok('POST', `/posts/${p.id}/schedule`, { at });
    expect(Object.keys((await t.dbl()).records)).toHaveLength(0);
    const q = await u.until(p.id, 'published');
    expect(q.targets[0].published_at).toBeGreaterThanOrEqual(at);
  });
  it('retries a temporary fault, and still posts once', async () => {
    await t.set({ fail: { putRecord: { times: 2, status: 503 } } });
    const p = await u.post([bs]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    const q = await u.until(p.id, 'published');
    expect(q.log.filter((l: any) => l.level === 'warn').length).toBe(2);
    expect(Object.keys((await t.dbl()).records)).toHaveLength(1);
  });
  it('does not duplicate when the answer is lost after Bluesky accepted the post', async () => {
    await t.set({ fail: { putRecord: { times: 1, after: true } } });
    const p = await u.post([bs]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    await u.until(p.id, 'published');
    const s = await t.dbl();
    expect(s.putCalls).toBe(2);
    expect(Object.keys(s.records)).toHaveLength(1);
  });
  it('stops for a person when the answer is lost and the network cannot de-duplicate', async () => {
    await t.set({ fail: { '/discord/': { times: 1, after: true } } });
    const p = await u.post([dc]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    const q = await u.until(p.id, 'manual');
    expect(q.targets[0].error).toMatch(/may have gone through/);
    await new Promise((r) => setTimeout(r, 700));
    expect((await t.dbl()).discord).toHaveLength(1);
    const d = await u.ok('POST', `/targets/${q.targets[0].id}/confirm`, { url: 'https://discord.com/x' });
    expect(d.status).toBe('published');
  });
  it('honours rate limits, then succeeds', async () => {
    await t.set({ fail: { '/discord/': { times: 1, status: 429, headers: { 'retry-after': '120' } } } });
    const p = await u.post([dc]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    expect((await u.until(p.id, 'published')).log.some((l: any) => /Attempt 1/.test(l.message))).toBe(true);
  });
  it('fails for good on a rejected post, and can be retried by hand', async () => {
    await t.set({ fail: { putRecord: { times: 1, status: 400, body: { message: 'Bad record' } } } });
    const p = await u.post([bs]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    const q = await u.until(p.id, 'failed');
    expect(q.targets[0].error).toBe('Bad record');
    await u.ok('POST', `/targets/${q.targets[0].id}/retry`);
    await u.until(p.id, 'published');
  });
  it('reports a partly published post', async () => {
    await t.set({ fail: { putRecord: { times: 1, status: 400 } } });
    const p = await u.post([bs, dc]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    const q = await u.until(p.id, 'partial');
    expect(q.targets.map((x: any) => x.status).sort()).toEqual(['failed', 'published']);
  });
  it('cancels', async () => {
    const p = await u.post([bs]);
    await u.ok('POST', `/posts/${p.id}/schedule`, { at: Date.now() + 1500 });
    expect((await u.ok('POST', `/posts/${p.id}/cancel`)).status).toBe('cancelled');
    await new Promise((r) => setTimeout(r, 2200));
    expect((await t.dbl()).putCalls).toBe(0);
  });
  it('reschedules without publishing at the old time', async () => {
    const p = await u.post([bs]);
    await u.ok('POST', `/posts/${p.id}/schedule`, { at: Date.now() + 1200 });
    await u.ok('POST', `/posts/${p.id}/schedule`, { at: Date.now() + H });
    await new Promise((r) => setTimeout(r, 2000));
    expect((await t.dbl()).putCalls).toBe(0);
    expect((await u.ok('GET', '/posts/' + p.id)).status).toBe('scheduled');
  });
  it('refuses to edit a published post', async () => {
    const p = await u.post([bs]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    await u.until(p.id, 'published');
    expect((await u.call('PATCH', '/posts/' + p.id, { body: 'x' })).status).toBe(409);
  });
  it('publishes threads in order', async () => {
    const p = await u.post([{ id: bs.id, options: { thread: ['Two', 'Three'] } }]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    await u.until(p.id, 'published');
    const r: any[] = Object.values((await t.dbl()).records);
    expect(r).toHaveLength(3);
    expect(r[2].record.reply.root.uri).toBe(r[0].uri);
    expect(r[2].record.reply.parent.uri).toBe(r[1].uri);
  });
  it('sends media with alternative text', async () => {
    const m = await u.upload(jpeg(1_300_000));
    await u.ok('PATCH', '/media/' + m.id, { alt: 'A wave' });
    const p = await u.post([bs], { media: [m.id] });
    await u.ok('POST', `/posts/${p.id}/publish`);
    await u.until(p.id, 'published');
    const r: any = Object.values((await t.dbl()).records)[0];
    expect(r.record.embed.images[0]).toMatchObject({ alt: 'A wave', image: { size: 1_300_000 } });
  });
  it('rejects invalid schedules', async () => {
    const p = await u.post([bs], { body: 'a'.repeat(400) });
    const r = await u.call('POST', `/posts/${p.id}/schedule`, { at: Date.now() + H });
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/over the 300 limit/);
    const q = await u.post([bs]);
    expect((await u.call('POST', `/posts/${q.id}/schedule`, { at: Date.now() - H })).status).toBe(400);
  });
});
describe('schedules', () => {
  it('creates exactly one next post in a series', async () => {
    const p = await u.post([bs], { body: 'Recurring', recurrence: { every: 'day', interval: 1 }, timezone: 'UTC' });
    await u.ok('POST', `/posts/${p.id}/publish`);
    await u.until(p.id, 'published');
    const l = (await u.ok('GET', '/posts?q=Recurring')).filter((x: any) => x.id !== p.id);
    expect(l).toHaveLength(1);
    expect(l[0].status).toBe('scheduled');
    expect(l[0].scheduled_at - p.created_at).toBeGreaterThan(23 * H);
    await u.ok('POST', `/posts/${l[0].id}/cancel`);
  });
  it('fills the queue slot by slot', async () => {
    await u.ok(
      'PUT',
      '/queue',
      [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, minute: 600 })),
    );
    const a = await u.post([bs]),
      b = await u.post([bs]);
    const x = await u.ok('POST', `/posts/${a.id}/queue`),
      y = await u.ok('POST', `/posts/${b.id}/queue`);
    expect(y.scheduled_at - x.scheduled_at).toBe(24 * H);
    expect(new Date(x.scheduled_at).toISOString()).toMatch(/T04:30/);
  });
  it('imports good CSV rows and explains bad ones', async () => {
    const r = await u.ok('POST', '/posts/import', {
      timezone: 'Asia/Kolkata',
      schedule: true,
      rows: [
        { text: 'Row one', date: '2027-02-01', time: '9:30', accounts: 'bluesky' },
        { text: 'Row two', date: '2027-02-01', accounts: 'nobody' },
        { text: 'x'.repeat(301), date: '2027-02-02', accounts: '@tester.example' },
      ],
    });
    expect(r.map((x: any) => x.ok)).toEqual([true, false, false]);
    expect(r[1].error).toMatch(/nobody/);
    expect(r[2].error).toMatch(/draft/);
    expect(new Date((await u.ok('GET', '/posts/' + r[0].id)).scheduled_at).toISOString()).toBe('2027-02-01T04:00:00.000Z');
  });
  it('recycles evergreen posts', async () => {
    const p = await u.post([bs], { body: 'Evergreen tip' });
    await u.ok('POST', '/evergreen', { name: 'Tips', account_ids: [bs.id], items: [p.id], every_hours: 24, active: true });
    await t.tick();
    await t.wait(async () => (await u.ok('GET', '/posts?q=Evergreen')).find((x: any) => x.source === 'evergreen'));
  });
});
describe('OAuth platforms', () => {
  it('connects through OAuth with PKCE and lets the person pick a channel', async () => {
    expect((await u.call('POST', '/oauth/youtube/start', {})).body.error.code).toBe('app_required');
    await u.ok('PUT', '/integrations/youtube/app', { clientId: 'cid', secret: 'sec' });
    const { url } = await u.ok('POST', '/oauth/youtube/start', {}),
      q = new URL(url).searchParams;
    expect(q.get('code_challenge_method')).toBe('S256');
    const other = await new t.User('thief@example.com').register();
    const stolen = await other.raw('GET', `/api/oauth/callback?code=good&state=${q.get('state')}`);
    expect(stolen.headers.get('location')).toMatch(/error=/);
    expect((await u.raw('GET', `/api/oauth/callback?code=good&state=${q.get('state')}`)).headers.get('location')).toMatch(/error=/);
    const s2 = new URL((await u.ok('POST', '/oauth/youtube/start', {})).url).searchParams.get('state'),
      r = await u.raw('GET', `/api/oauth/callback?code=good&state=${s2}`),
      k = new URL(r.headers.get('location')!, t.B).searchParams.get('choose');
    expect(k).toBeTruthy();
    const pend = await u.ok('GET', '/oauth/pending/' + k);
    expect(pend.profiles).toHaveLength(2);
    expect(JSON.stringify(pend)).not.toMatch(/access|g\d+"/);
    const [acc] = await u.ok('POST', '/oauth/pending/' + k, { ids: [pend.profiles[0].id] });
    expect(acc).toMatchObject({ platform: 'youtube', name: 'Channel 1' });
    expect(JSON.stringify(acc)).not.toMatch(/creds/);
  });
  it('uploads video in parts and resumes after a lost connection', async () => {
    const y = (await u.ok('GET', '/accounts')).find((a: any) => a.platform === 'youtube'),
      m = await u.upload(mp4(17_500_000), { name: 'v.mp4', mime: 'video/mp4', duration: 30 });
    await t.set({ yt: { sessions: {}, videos: [], drop: 1 } });
    const p = await u.post([{ id: y.id, options: { title: 'My video', privacy: 'public', tags: 'a, b' } }], { media: [m.id] });
    await u.ok('POST', `/posts/${p.id}/publish`);
    const q = await u.until(p.id, 'published', 20000);
    const s = (await t.dbl()).yt;
    expect(s.videos).toHaveLength(1);
    expect(Object.keys(s.sessions)).toHaveLength(1);
    expect(s.videos[0].snippet.tags).toEqual(['a', 'b']);
    expect(q.log.some((l: any) => /set this video to private/.test(l.message))).toBe(true);
  });
  it('runs Instagram’s container flow, serving media by signed address', async () => {
    await u.ok('PUT', '/integrations/instagram/app', { clientId: 'c', secret: 's', extra: { config_id: '55' } });
    const url = (await u.ok('POST', '/oauth/instagram/start', {})).url;
    expect(url).toMatch(/config_id=55/);
    await u.raw('GET', `/api/oauth/callback?code=good&state=${new URL(url).searchParams.get('state')}`);
    const ig = (await u.ok('GET', '/accounts')).find((a: any) => a.platform === 'instagram'),
      a = await u.upload(jpeg(5000, 2)),
      b = await u.upload(jpeg(6000, 3));
    const p = await u.post([ig], { media: [a.id, b.id] });
    await u.ok('POST', `/posts/${p.id}/publish`);
    const q = await u.until(p.id, 'published');
    expect(q.targets[0].remote_url).toBe('https://www.instagram.com/p/test/');
    const c: any[] = Object.values((await t.dbl()).ig.containers);
    expect(c).toHaveLength(3);
    expect(c[0].fetched).toEqual({ status: 200, type: 'image/jpeg', bytes: 5000 });
    expect(c[2].media_type).toBe('CAROUSEL');
  });
});
