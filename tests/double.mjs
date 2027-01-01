// A local double that speaks the real wire protocols of several platforms, with fault injection.
// Used only by the automated tests. It never runs in, or ships with, the deployed app.
import http from 'node:http';
import { freshNetworks, networks } from './networks.mjs';
export function startDouble(port) {
  const S = {
    reset() {
      Object.assign(S, {
        records: {},
        blobs: 0,
        putCalls: 0,
        discord: [],
        yt: { sessions: {}, videos: [], drop: 0 },
        ig: { containers: {}, published: [] },
        fail: {},
        ai: [],
        hooks: [],
        feed: [],
        notifications: [],
        tokens: 0,
        refreshes: 0,
        stall: 0,
        net: freshNetworks(),
      });
    },
  };
  S.reset();
  const feedItem = (i) => ({
    post: {
      uri: i.uri,
      cid: i.cid,
      author: { did: 'did:plc:test', handle: 'tester.example' },
      record: i.record,
      indexedAt: i.record.createdAt,
      likeCount: i.likes ?? 3,
      replyCount: 1,
      repostCount: 1,
      quoteCount: 0,
    },
  });
  const srv = http.createServer(async (q, r) => {
    const chunks = [];
    for await (const c of q) chunks.push(c);
    const buf = Buffer.concat(chunks),
      u = new URL(q.url, 'http://x'),
      p = u.pathname;
    const send = (s, b, h = {}) => {
      r.writeHead(s, { 'content-type': 'application/json', ...h });
      r.end(typeof b === 'string' ? b : JSON.stringify(b));
    };
    const body = () => JSON.parse(buf.toString() || '{}'),
      form = () => Object.fromEntries(new URLSearchParams(buf.toString()));
    if (p === '/__state') return send(200, { ...S, reset: undefined });
    if (p === '/__set') {
      Object.assign(S, body());
      return send(200, {});
    }
    if (p === '/__reset') {
      S.reset();
      return send(200, {});
    }
    const f = Object.entries(S.fail).find(([k, v]) => p.includes(k) && v.times > 0);
    if (f && !f[1].after) {
      f[1].times--;
      if (f[1].hang) {
        q.socket.destroy();
        return;
      }
      return send(f[1].status, f[1].body ?? { message: 'injected fault' }, f[1].headers ?? {});
    }
    const answer = await networks({ q, u, p, buf, N: S.net, port });
    if (answer) {
      if (f && f[1].after) {
        f[1].times--;
        q.socket.destroy();
        return;
      }
      return send(answer[0], answer[0] === 204 ? '' : answer[1], answer[2]);
    }
    // ---- Bluesky
    if (p.endsWith('createSession')) {
      const b = body();
      return b.password === 'good-pass'
        ? send(200, { did: 'did:plc:test', handle: 'tester.example', accessJwt: 'a' + ++S.tokens, refreshJwt: 'r1' })
        : send(401, { error: 'AuthenticationRequired', message: 'Invalid identifier or password' });
    }
    if (p.endsWith('refreshSession')) {
      S.refreshes++;
      return send(200, { did: 'did:plc:test', handle: 'tester.example', accessJwt: 'a' + ++S.tokens, refreshJwt: 'r1' });
    }
    if (p.endsWith('actor.getProfile'))
      return send(200, {
        did: 'did:plc:test',
        handle: 'tester.example',
        displayName: 'Test Profile',
        followersCount: 120,
        followsCount: 10,
        postsCount: Object.keys(S.records).length,
      });
    if (p.endsWith('uploadBlob')) {
      S.blobs++;
      return send(200, { blob: { $type: 'blob', ref: { $link: 'b' + S.blobs }, mimeType: q.headers['content-type'], size: buf.length } });
    }
    if (p.endsWith('putRecord')) {
      S.putCalls++;
      const b = body(),
        uri = `at://${b.repo}/${b.collection}/${b.rkey}`;
      S.records[uri] = { uri, cid: 'cid-' + b.rkey, record: b.record };
      if (S.stall > 0) return void S.stall--; // accepted, but the answer never comes
      if (f && f[1].after) {
        f[1].times--;
        q.socket.destroy();
        return;
      }
      return send(200, { uri, cid: 'cid-' + b.rkey });
    }
    if (p.endsWith('getAuthorFeed'))
      return send(200, {
        feed: Object.values(S.records)
          .filter((x) => !x.record.reply)
          .map(feedItem),
      });
    if (p.endsWith('listNotifications')) return send(200, { notifications: S.notifications });
    if (p.endsWith('resolveHandle')) return send(400, { message: 'unknown' });
    // ---- Discord
    if (p.startsWith('/discord/')) {
      if (q.method === 'GET') return send(200, { id: '99', name: 'Hook', guild_id: '1', channel_id: '2' });
      S.discord.push(/name="payload_json"\r\n\r\n(.*)\r\n/.exec(buf.toString('latin1'))?.[1]);
      if (S.stall > 0) return void S.stall--;
      if (f && f[1].after) {
        f[1].times--;
        q.socket.destroy();
        return;
      }
      return send(200, { id: String(S.discord.length), channel_id: '2' });
    }
    // ---- Google OAuth + YouTube
    if (p === '/gtoken') {
      const b = form();
      if (b.grant_type === 'authorization_code' && (!b.code_verifier || b.code !== 'good'))
        return send(400, { error: 'invalid_grant', error_description: 'Bad code' });
      return send(200, { access_token: 'g' + ++S.tokens, refresh_token: 'gr', expires_in: 3600, scope: 'youtube.upload' });
    }
    if (p === '/gapi/youtube/v3/channels')
      return send(200, {
        items: ['UCaaaaaaaaaaaaaaaaaaaaaa', 'UCbbbbbbbbbbbbbbbbbbbbbb'].map((id, i) => ({
          id,
          snippet: { title: 'Channel ' + (i + 1), customUrl: '@c' + i },
          statistics: { subscriberCount: '50', videoCount: '2', viewCount: '900' },
          contentDetails: { relatedPlaylists: { uploads: 'UU' + i } },
        })),
      });
    if (p === '/gapi/upload/youtube/v3/videos') {
      const id = 's' + (Object.keys(S.yt.sessions).length + 1);
      S.yt.sessions[id] = { meta: body(), size: +q.headers['x-upload-content-length'], got: 0 };
      return send(200, {}, { location: `http://127.0.0.1:${port}/yts/${id}` });
    }
    if (p.startsWith('/yts/')) {
      const s = S.yt.sessions[p.slice(5)],
        m = /bytes (\d+)-(\d+)\/(\d+)/.exec(q.headers['content-range']);
      if (S.yt.drop > 0 && +m[1] > 0) {
        S.yt.drop--;
        q.socket.destroy();
        return;
      }
      if (+m[1] !== s.got) return send(400, { error: { message: 'wrong offset' } });
      if (buf.length !== +m[2] - +m[1] + 1) return send(400, { error: { message: 'wrong length' } });
      s.got = +m[2] + 1;
      if (s.got < +m[3]) {
        r.writeHead(308, { range: 'bytes=0-' + (s.got - 1) });
        return r.end();
      }
      const v = { id: 'vid' + (S.yt.videos.length + 1), snippet: s.meta.snippet, status: { privacyStatus: 'private' } };
      S.yt.videos.push(v);
      return send(200, v);
    }
    if (p.startsWith('/gapi/')) return send(200, { items: [] });
    // ---- Meta (Instagram)
    if (p.endsWith('/oauth/access_token')) return send(200, { access_token: 'm1' });
    if (p.endsWith('/me/assigned_instagram_accounts'))
      return send(200, { data: [{ id: '178', username: 'ig.tester', name: 'IG Tester' }] });
    if (p.endsWith('/178/media') && q.method === 'POST') {
      const b = form(),
        id = 'c' + (Object.keys(S.ig.containers).length + 1);
      let fetched = null;
      const url = b.image_url ?? b.video_url;
      if (url) {
        const g = await fetch(url);
        fetched = { status: g.status, type: g.headers.get('content-type'), bytes: (await g.arrayBuffer()).byteLength };
      }
      S.ig.containers[id] = { ...b, polls: 0, fetched };
      return send(200, { id });
    }
    if (p.endsWith('/media_publish')) {
      S.ig.published.push(form().creation_id);
      if (f && f[1].after) {
        f[1].times--;
        q.socket.destroy();
        return;
      }
      return send(200, { id: 'igm' + S.ig.published.length });
    }
    const cm = /\/(c\d+)$/.exec(p);
    if (cm) {
      const c = S.ig.containers[cm[1]];
      c.polls++;
      return send(200, { id: cm[1], status_code: c.polls > 1 ? 'FINISHED' : 'IN_PROGRESS' });
    }
    if (/\/igm\d+/.test(p)) return send(200, { permalink: 'https://www.instagram.com/p/test/' });
    // ---- other services
    if (p === '/ai/chat/completions') {
      const b = body();
      S.ai.push(b);
      return send(200, { choices: [{ message: { content: aiAnswer(b) } }] });
    }
    if (p === '/feed.xml')
      return send(
        200,
        `<?xml version="1.0"?><rss><channel><title>Test feed</title>${S.feed.map((i) => `<item><title><![CDATA[${i}]]></title><link>https://example.com/${i}</link><guid>${i}</guid></item>`).join('')}</channel></rss>`,
        { 'content-type': 'application/rss+xml' },
      );
    if (p === '/hook') {
      S.hooks.push({ headers: q.headers, body: buf.toString() });
      return send(200, {});
    }
    if (p === '/w/api.php')
      return send(200, { query: { pages: { 1: { pageid: 1, title: 'Coffee', extract: 'Coffee is a brewed drink.' } } } });
    send(404, { message: 'no route ' + p });
  });
  function aiAnswer(b) {
    const t = b.messages.at(-1).content;
    const n = /exactly (\d)/.exec(t);
    if (/search terms/.test(t)) return '["coffee"]';
    if (/useful facts/.test(t)) return '["Coffee is brewed [Coffee]"]';
    if (n) return JSON.stringify(Array.from({ length: +n[1] }, (_, i) => ({ angle: 'Angle ' + (i + 1), purpose: 'p' })));
    const o = /JSON array of (\d+) objects/.exec(t);
    if (o) return JSON.stringify(Array.from({ length: +o[1] }, (_, i) => ({ title: 'Title ' + (i + 1), text: 'Body ' + (i + 1) })));
    if (/hashtags as a JSON/.test(t)) return '["#coffee","#brew"]';
    if (/Adapt this post/.test(t)) {
      const ids = [...t.matchAll(/(\w+) \(max \d+\)/g)].map((m) => m[1]);
      return JSON.stringify(Object.fromEntries(ids.map((i) => [i, 'Adapted for ' + i])));
    }
    if (/That was not valid/.test(t)) return '["fixed one"]';
    if (/make-bad-json/.test(t)) return 'sorry, no';
    if (/"answer"/.test(t)) return '{"answer":"Based on the facts.","drafts":[{"title":"D","text":"Draft text"}]}';
    return '```json\n["One","Two","Three"]\n```';
  }
  return new Promise((ok) => srv.listen(port, '127.0.0.1', () => ok(srv)));
}
if (process.argv[1]?.endsWith('double.mjs')) startDouble(+process.argv[2] || 9797);
