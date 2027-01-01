// Ten networks against strict protocol doubles (tests/networks.mjs), then recovery from crashes and expired sign-ins.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { jpeg, mp4, start } from './client';
let t: Awaited<ReturnType<typeof start>>, u: any;
const MB = 1048576,
  acc: Record<string, any> = {};
beforeAll(async () => {
  t = await start(3);
  u = await new t.User('net@example.com').register();
});
afterAll(() => t?.stop());
beforeEach(() => t.reset());
const calls = async (net: string, path: string | RegExp) =>
  (await t.dbl()).net.calls.filter((c: any) => c.net === net && (typeof path === 'string' ? c.path === path : path.test(c.path)));
const setNet = async (x: any) => t.set({ net: { ...(await t.dbl()).net, ...x } });
async function publish(a: any, x: any = {}, options: any = {}) {
  const p = await u.post([{ id: a.id, options }], x);
  await u.ok('POST', `/posts/${p.id}/publish`);
  return (await u.until(p.id, 'published', 25000)).targets[0];
}
/** Syncs and returns the stored account, after checking that no part of the sync failed. */
async function sync(a: any) {
  const since = Date.now() - 5000; // the sync that follows a new connection may already be running
  await u.ok('POST', `/accounts/${a.id}/sync`);
  const s = await t.wait(async () => {
    const x = (await u.ok('GET', '/accounts')).find((y: any) => y.id === a.id);
    return x.last_sync_at >= since && x;
  });
  expect(s.last_error).toBeNull();
  return s;
}
const figures = (a: any) => u.ok('GET', `/analytics?accounts=${a.id}&accountId=${a.id}&from=2026-12-01&to=2027-12-31`);
async function answer(a: any, author: string, text: string) {
  const c = (await u.ok('GET', '/inbox')).find((x: any) => x.account_id === a.id);
  expect(c).toMatchObject({ author });
  return u.ok('POST', `/inbox/${c.id}/reply`, { text });
}
async function rival(platform: string, handle: string) {
  const k = await u.ok('POST', '/competitors', { platform, handle });
  const c = await t.wait(async () => {
    const x = (await u.ok('GET', '/competitors')).find((y: any) => y.id === k.id);
    return x?.last_sync_at && x;
  });
  expect(c.last_error).toBeNull();
  return c;
}
const pic = (n: number) => u.upload(jpeg(40_000, n), { name: `p${n}.jpg` });
const clip = (size: number, n: number) =>
  u.upload(mp4(size, n), { name: `v${n}.mp4`, mime: 'video/mp4', width: 1080, height: 1920, duration: 12 });

describe('networks', () => {
  it('Mastodon: media, thread, figures, answer, competitor', async () => {
    const bad = await u.call('POST', '/accounts/connect', { platform: 'mastodon', fields: { service: 'masto.example', token: 'wrong' } });
    expect(bad.status).not.toBe(200);
    const a = await u.ok('POST', '/accounts/connect', {
      platform: 'mastodon',
      fields: { service: 'masto.example', token: 'mastodon-token' },
    });
    expect(a.username).toBe('asha@masto.example');
    const r = await publish(a, { media: [(await pic(1)).id] }, { thread: ['Second'], visibility: 'unlisted' });
    expect(r.remote_url).toMatch(/^https:\/\/masto\.example\/@asha\/st/);
    const s = await calls('mastodon', '/api/v1/statuses');
    expect(s).toHaveLength(2);
    expect(s[0].data).toMatchObject({ visibility: 'unlisted', media_ids: [expect.stringMatching(/^mm/)] });
    expect(s[1].data.in_reply_to_id).toBe(r.remote_id);
    expect(s[0].headers['idempotency-key']).not.toBe(s[1].headers['idempotency-key']);
    await sync(a);
    await answer(a, 'Fan', 'Thanks!');
    expect((await calls('mastodon', '/api/v1/statuses')).at(-1).data).toMatchObject({
      status: '@fan@other.example Thanks!',
      in_reply_to_id: '901',
      visibility: 'unlisted',
    });
    expect((await rival('mastodon', 'asha@masto.example')).followers).toBe(31);
  });
  it('Mastodon: an answer that is lost does not create a second post', async () => {
    const a = (await u.ok('GET', '/accounts')).find((x: any) => x.platform === 'mastodon');
    await t.set({ fail: { '/mastodon/api/v1/statuses': { times: 1, after: true } } });
    await publish(a, { body: 'Once only' });
    const n = (await t.dbl()).net;
    expect(n.calls.filter((c: any) => c.path === '/api/v1/statuses')).toHaveLength(2);
    expect(Object.keys(n.keys)).toHaveLength(1);
  });
  it('Telegram: checks the bot, then sends text, a photo and an album', async () => {
    const fields = { token: '123456:ABCDEFGHIJKLMNOPQRSTUV', chat: '@treks' };
    const no = await u.call('POST', '/accounts/connect', { platform: 'telegram', fields: { ...fields, chat: '@other' } });
    expect(no.body.error.message).toMatch(/chat not found/);
    const a = await u.ok('POST', '/accounts/connect', { platform: 'telegram', fields });
    expect((await publish(a)).remote_url).toMatch(/^https:\/\/t\.me\/treks\/\d+$/);
    const one = await pic(2),
      two = await pic(3);
    await publish(a, { media: [one.id] });
    await publish(a, { media: [one.id, two.id] });
    expect((await calls('telegram', /sendPhoto$/))[0].data.caption).toBe('Hello from the test');
    expect((await calls('telegram', /sendMediaGroup$/))[0].files).toHaveLength(2);
    await sync(a);
  });
  it('Facebook: link, photo, album, video, Reel, comment, figures, answer', async () => {
    const a = (acc.facebook = await u.oauth('facebook', { config_id: '1' }));
    expect(a.name).toBe('Trek Page');
    await publish(a, {}, { link: 'https://example.com', firstComment: 'First!' });
    expect((await calls('facebook', '/fb1/feed'))[0].data).toMatchObject({ message: 'Hello from the test', link: 'https://example.com' });
    expect((await calls('facebook', /\/comments$/))[0].data.message).toBe('First!');
    const one = await pic(4),
      two = await pic(5),
      v = await clip(200_000, 1);
    expect((await publish(a, { media: [one.id] })).remote_id).toMatch(/^fbp\d/);
    await publish(a, { media: [one.id, two.id] });
    expect((await calls('facebook', '/fb1/feed'))[1].data.attached_media).toHaveLength(2);
    expect((await publish(a, { media: [v.id] })).remote_id).toMatch(/^fbv/);
    expect((await publish(a, { media: [v.id] }, { format: 'reel' })).remote_id).toMatch(/^fbr/);
    await sync(a);
    await answer(a, 'Ravi', 'Rs 900');
    expect((await calls('facebook', '/fbk1/comments')).length).toBe(1);
  });
  it('Threads: carousel, thread, figures, answer', async () => {
    const a = await u.oauth('threads');
    const r = await publish(a, { media: [(await pic(6)).id, (await pic(7)).id] }, { thread: ['Second'] });
    expect(r.remote_url).toContain('threads.com/@asha.threads/post/' + r.remote_id);
    const made = (await calls('threads', '/v1.0/th1/threads')).filter((c: any) => c.method === 'POST');
    expect(made.map((c: any) => c.data.media_type)).toEqual(['IMAGE', 'IMAGE', 'CAROUSEL', 'TEXT']);
    expect(made[3].data.reply_to_id).toBe(r.remote_id);
    await sync(a);
    await answer(a, 'fan', 'Thank you');
  });
  it('TikTok: uploads in parts, keeps the exact post id, and refuses a visibility the account may not use', async () => {
    const a = await u.oauth('tiktok');
    const v = await clip(18 * MB, 2);
    const r = await publish(a, { media: [v.id] }, { privacy: 'SELF_ONLY' });
    expect(r.remote_id).toBe('7412345678901234567');
    expect(r.remote_url).toBe('https://www.tiktok.com/@asha.tt/video/7412345678901234567');
    expect(await calls('tiktok', /^\/up\//)).toHaveLength(2);
    const p = await u.post([{ id: a.id, options: { privacy: 'PUBLIC_TO_EVERYONE' } }], { media: [v.id] });
    await u.ok('POST', `/posts/${p.id}/publish`);
    expect((await u.until(p.id, 'failed')).targets[0].error).toMatch(/does not allow this visibility/);
    await sync(a);
  });
  it('TikTok: an answer that is lost during the upload does not create a second video', async () => {
    const a = (await u.ok('GET', '/accounts')).find((x: any) => x.platform === 'tiktok');
    await t.set({ fail: { '/tiktok/up/': { times: 1, after: true } } });
    await publish(a, { media: [(await clip(300_000, 3)).id] }, { privacy: 'SELF_ONLY' });
    expect(await calls('tiktok', /video\/init\/$/)).toHaveLength(1);
  });
  it('LinkedIn: escapes text, sends images and video', async () => {
    const a = await u.oauth('linkedin');
    const r = await publish(a, { body: 'Hi (all) #trek', media: [(await pic(8)).id, (await pic(9)).id] });
    expect(r.remote_url).toBe(`https://www.linkedin.com/feed/update/${r.remote_id}/`);
    await publish(a, { media: [(await clip(9 * MB, 4)).id] });
    const s = await calls('linkedin', '/rest/posts');
    expect(s[0].data.commentary).toBe('Hi \\(all\\) #trek');
    expect(s[0].data.content.multiImage.images).toHaveLength(2);
    expect(s[1].data.content.media.id).toMatch(/^urn:li:video:/);
  });
  it('X: images, video, thread, figures, answer, competitor', async () => {
    const a = await u.oauth('x');
    const r = await publish(a, { media: [(await pic(10)).id] }, { thread: ['Second'] });
    expect(r.remote_url).toBe('https://x.com/asha_x/status/' + r.remote_id);
    const s = await calls('x', '/2/tweets');
    expect(s[0].data.media.media_ids).toHaveLength(1);
    expect(s[1].data.reply.in_reply_to_tweet_id).toBe(r.remote_id);
    await publish(a, { media: [(await clip(6 * MB, 5)).id] });
    expect(await calls('x', /append$/)).toHaveLength(3);
    await sync(a);
    await answer(a, 'Fan X', 'Hi!');
    expect((await calls('x', '/2/tweets')).at(-1).data.reply.in_reply_to_tweet_id).toBe('twm');
    expect((await rival('x', '@rival')).followers).toBe(18);
  });
  it('Pinterest: pin to a board, figures', async () => {
    const a = await u.oauth('pinterest');
    const m = await pic(11);
    const r = await publish(a, { media: [m.id] }, { board: 'b1', title: 'Camp', link: 'https://example.com' });
    expect(r.remote_url).toBe(`https://www.pinterest.com/pin/${r.remote_id}/`);
    await sync(a);
  });
  it('Google Business Profile: post, review, answer', async () => {
    const a = await u.oauth('gbp');
    expect(a.name).toBe('Trek Shop');
    await publish(a, { media: [(await pic(12)).id] }, { cta: 'LEARN_MORE', link: 'https://example.com' });
    expect((await calls('gbp', /localPosts$/))[0].data.callToAction).toEqual({ actionType: 'LEARN_MORE', url: 'https://example.com' });
    await sync(a);
    await answer(a, 'Meera', 'Thank you');
  });
  it('Twitch: figures and competitor', async () => {
    const a = await u.oauth('twitch');
    await sync(a);
    const f = await figures(a);
    expect(f.totals.followers).toBe(1234);
    expect((await rival('twitch', 'rivaltv')).followers).toBe(1234);
  });
});

describe('expired sign-ins', () => {
  const reconnect = async (platform: string) => {
    await setNet({ expiresIn: 60 });
    return u.oauth(platform);
  };
  it('renews a sign-in that is about to expire, then publishes', async () => {
    const a = await reconnect('x');
    await publish(a);
    expect((await t.dbl()).net.refreshed).toEqual(['x']);
    await publish(a);
    expect((await t.dbl()).net.refreshed).toEqual(['x']);
  });
  it('asks for a new sign-in when access was revoked, and publishes nothing', async () => {
    const a = await reconnect('linkedin');
    await setNet({ revoked: ['linkedin'] });
    const p = await u.post([a]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    expect((await u.until(p.id, 'failed')).targets[0].error).toMatch(/Reconnect the account/);
    expect((await u.ok('GET', '/accounts')).find((x: any) => x.id === a.id).status).toBe('expired');
    expect(JSON.stringify(await u.ok('GET', '/notifications'))).toMatch(/needs to be reconnected/);
    expect(await calls('linkedin', '/rest/posts')).toHaveLength(0);
    await setNet({ revoked: [], expiresIn: 7200 });
    await u.oauth('linkedin');
    await u.ok('POST', `/targets/${(await u.ok('GET', '/posts/' + p.id)).targets[0].id}/retry`);
    await u.until(p.id, 'published');
  });
});

describe('a server that stops in the middle of publishing', () => {
  /** Publishes, and kills the server after the network accepted the post but before the answer arrived. */
  async function crashDuring(a: any, sent: (s: any) => boolean) {
    await t.set({ stall: 1 });
    const p = await u.post([a]);
    await u.ok('POST', `/posts/${p.id}/publish`);
    await t.wait(async () => sent(await t.dbl()));
    await t.crash();
    await new Promise((r) => setTimeout(r, 4500)); // the lease of the lost run has to end
    await t.tick();
    return p;
  }
  it('finishes the post on its own where the network removes duplicates', async () => {
    const p = await crashDuring(await u.bluesky(), (s) => s.putCalls === 1);
    await u.until(p.id, 'published');
    const s = await t.dbl();
    expect(s.putCalls).toBe(2);
    expect(Object.keys(s.records)).toHaveLength(1);
  });
  it('asks a person where it cannot know, and sends nothing twice', async () => {
    const p = await crashDuring(await u.discord(), (s) => s.discord.length === 1);
    expect((await u.until(p.id, 'manual')).targets[0].error).toMatch(/result is unknown/);
    expect((await t.dbl()).discord).toHaveLength(1);
  });
  it('keeps a scheduled post through a restart', async () => {
    const p = await u.post([await u.bluesky()]);
    await u.ok('POST', `/posts/${p.id}/schedule`, { at: Date.now() + 4000 });
    await t.crash();
    await new Promise((r) => setTimeout(r, 1500));
    await t.tick();
    await u.until(p.id, 'published');
    expect((await t.dbl()).putCalls).toBe(1);
  });
});
