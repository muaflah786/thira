// Networks that work with a credential the user creates themselves: no developer app, no review.
import { safeUrl } from '../lib';
import { Provider, ProviderError, json, raw, qs, num, Ctx, RemotePost, MediaRow } from './types';

// ---------------------------------------------------------------- Bluesky
const PUB = 'https://public.api.bsky.app';
const bpost = (p: any): RemotePost => {
  const e = p.embed?.$type ?? '';
  return {
    id: p.uri,
    text: p.record?.text ?? '',
    url: `https://bsky.app/profile/${p.author.handle}/post/${p.uri.split('/').pop()}`,
    format: e.includes('video') ? 'video' : e.includes('images') ? 'image' : e.includes('external') ? 'link' : 'text',
    thumb: p.embed?.images?.[0]?.thumb ?? p.embed?.thumbnail,
    at: Date.parse(p.record?.createdAt ?? p.indexedAt),
    likes: num(p.likeCount),
    comments: num(p.replyCount),
    shares: num((p.repostCount ?? 0) + (p.quoteCount ?? 0)),
  };
};
const own = (feed: any, did: string) =>
  (feed.feed ?? []).filter((f: any) => !f.reason && f.post.author.did === did).map((f: any) => bpost(f.post));
/** Links, hashtags and mentions need explicit UTF-8 byte ranges. */
export async function facets(text: string, resolve: (h: string) => Promise<string | null>) {
  const out: any[] = [],
    len = (s: string) => new TextEncoder().encode(s).length;
  const add = (i: number, s: string, f: any) =>
    out.push({ index: { byteStart: len(text.slice(0, i)), byteEnd: len(text.slice(0, i + s.length)) }, features: [f] });
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    const u = m[0].replace(/[.,;:!?)\]]+$/, '');
    add(m.index!, u, { $type: 'app.bsky.richtext.facet#link', uri: u });
  }
  for (const m of text.matchAll(/(^|\s)(#[^\s\p{P}][\p{L}\p{M}\p{N}_-]*)/gu))
    add(m.index! + m[1].length, m[2], { $type: 'app.bsky.richtext.facet#tag', tag: m[2].slice(1) });
  for (const m of text.matchAll(/(^|\s)(@([a-z0-9-]+\.)+[a-z]{2,})/gi)) {
    const did = await resolve(m[2].slice(1));
    if (did) add(m.index! + m[1].length, m[2], { $type: 'app.bsky.richtext.facet#mention', did });
  }
  return out;
}
/** Deterministic record key: repeating a request rewrites the same post instead of duplicating it. */
export async function rkey(seed: string) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)));
  const abc = '234567abcdefghijklmnopqrstuvwxyz';
  let s = '';
  for (let i = 0; i < 13; i++) s += abc[i ? d[i] & 31 : d[i] & 7];
  return s;
}
const xrpc = (c: Ctx, m: string, o: any = {}) => json(c.env, `${c.creds.service}/xrpc/${m}`, { ...o, token: c.creds.access });
async function bskyPut(c: Ctx, key: string, text: string, extra: any) {
  const f = await facets(text, async (h) => {
    try {
      return (await xrpc(c, 'com.atproto.identity.resolveHandle?' + qs({ handle: h }))).did;
    } catch {
      return null;
    }
  });
  return xrpc(c, 'com.atproto.repo.putRecord', {
    body: {
      repo: c.creds.did,
      collection: 'app.bsky.feed.post',
      rkey: key,
      record: { $type: 'app.bsky.feed.post', text, ...(f.length ? { facets: f } : {}), createdAt: new Date().toISOString(), ...extra },
    },
  });
}
export const bluesky: Provider = {
  async connect(env, f) {
    const service = safeUrl(env, f.service || 'https://bsky.social').origin;
    const s = await json(env, `${service}/xrpc/com.atproto.server.createSession`, {
      body: { identifier: f.identifier.trim().replace(/^@/, ''), password: f.password.trim() },
    });
    const p = await json(env, `${service}/xrpc/app.bsky.actor.getProfile?` + qs({ actor: s.did }), { token: s.accessJwt });
    return {
      remoteId: s.did,
      name: p.displayName || s.handle,
      username: s.handle,
      avatar: p.avatar,
      type: 'Profile',
      creds: { service, did: s.did, access: s.accessJwt, refresh: s.refreshJwt, identifier: s.handle, password: f.password.trim() },
      expiresAt: Date.now() + 60 * 6e4,
    };
  },
  async refresh(env, _app, c) {
    let s;
    try {
      s = await json(env, `${c.service}/xrpc/com.atproto.server.refreshSession`, { method: 'POST', token: c.refresh });
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'transient') throw e;
      s = await json(env, `${c.service}/xrpc/com.atproto.server.createSession`, { body: { identifier: c.did, password: c.password } });
    }
    return { creds: { ...c, access: s.accessJwt, refresh: s.refreshJwt }, expiresAt: Date.now() + 60 * 6e4 };
  },
  async publish(c) {
    const st = c.state;
    st.blobs ??= {};
    st.parts ??= [];
    for (const m of c.media)
      if (!st.blobs[m.id]) {
        const r = await xrpc(c, 'com.atproto.repo.uploadBlob', {
          method: 'POST',
          body: await c.bytes(m),
          headers: { 'content-type': m.mime },
        });
        st.blobs[m.id] = r.blob;
        await c.save();
      }
    const ar = (m: MediaRow) => (m.width && m.height ? { aspectRatio: { width: m.width, height: m.height } } : {});
    let embed: any;
    if (c.media[0]?.kind === 'video')
      embed = { $type: 'app.bsky.embed.video', video: st.blobs[c.media[0].id], alt: c.media[0].alt || undefined, ...ar(c.media[0]) };
    else if (c.media.length)
      embed = { $type: 'app.bsky.embed.images', images: c.media.map((m) => ({ image: st.blobs[m.id], alt: m.alt || '', ...ar(m) })) };
    const texts = [c.text, ...((c.options.thread as string[]) ?? []).filter((t) => t.trim())];
    for (let i = st.parts.length; i < texts.length; i++) {
      await c.commit();
      const r = await bskyPut(c, await rkey(`${c.targetId}:${i}`), texts[i], {
        ...(i ? { reply: { root: st.parts[0], parent: st.parts[i - 1] } } : embed ? { embed } : {}),
      });
      st.parts.push({ uri: r.uri, cid: r.cid });
      await c.save();
    }
    const uri = st.parts[0].uri;
    return { done: { id: uri, url: `https://bsky.app/profile/${c.account.username}/post/${uri.split('/').pop()}` } };
  },
  async metrics(c) {
    const p = await xrpc(c, 'app.bsky.actor.getProfile?' + qs({ actor: c.creds.did }));
    return { followers: num(p.followersCount), following: num(p.followsCount), posts: num(p.postsCount) };
  },
  async posts(c) {
    return own(
      await xrpc(c, 'app.bsky.feed.getAuthorFeed?' + qs({ actor: c.creds.did, limit: 100, filter: 'posts_no_replies' })),
      c.creds.did,
    );
  },
  async inbox(c) {
    const r = await xrpc(c, 'app.bsky.notification.listNotifications?limit=50');
    return (r.notifications ?? [])
      .filter((n: any) => ['reply', 'mention', 'quote'].includes(n.reason))
      .map((n: any) => {
        const root = n.record?.reply?.root ?? { uri: n.uri, cid: n.cid };
        return {
          id: n.uri,
          thread: n.uri,
          kind: n.reason === 'reply' ? 'reply' : 'mention',
          author: n.author.displayName || n.author.handle,
          handle: n.author.handle,
          avatar: n.author.avatar,
          text: n.record?.text ?? '',
          at: Date.parse(n.indexedAt),
          url: `https://bsky.app/profile/${n.author.handle}/post/${n.uri.split('/').pop()}`,
          ref: { root, parent: { uri: n.uri, cid: n.cid } },
        };
      });
  },
  async reply(c, ref, text) {
    const r = await bskyPut(c, await rkey(crypto.randomUUID()), text, { reply: ref });
    return { id: r.uri };
  },
  async competitor(env, handle) {
    const actor = handle.replace(/^@/, '').replace(/^https:\/\/bsky\.app\/profile\//, '');
    const p = await json(env, `${PUB}/xrpc/app.bsky.actor.getProfile?` + qs({ actor }));
    const f = await json(env, `${PUB}/xrpc/app.bsky.feed.getAuthorFeed?` + qs({ actor: p.did, limit: 100, filter: 'posts_no_replies' }));
    return {
      id: p.did,
      name: p.displayName || p.handle,
      avatar: p.avatar,
      url: `https://bsky.app/profile/${p.handle}`,
      metrics: { followers: num(p.followersCount), following: num(p.followsCount), posts: num(p.postsCount) },
      posts: own(f, p.did),
    };
  },
};

// ---------------------------------------------------------------- Mastodon
const strip = (h: string) =>
  h
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<\/p>\s*<p>/g, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
const mpost = (s: any): RemotePost => ({
  id: s.id,
  text: strip(s.content ?? ''),
  url: s.url,
  format: s.media_attachments?.[0]?.type === 'image' ? 'image' : s.media_attachments?.length ? 'video' : s.card ? 'link' : 'text',
  thumb: s.media_attachments?.[0]?.preview_url,
  at: Date.parse(s.created_at),
  likes: num(s.favourites_count),
  comments: num(s.replies_count),
  shares: num(s.reblogs_count),
});
export const mastodon: Provider = {
  async connect(env, f) {
    const service = safeUrl(env, /^https?:/.test(f.service) ? f.service.trim() : 'https://' + f.service.trim()).origin;
    const p = await json(env, `${service}/api/v1/accounts/verify_credentials`, { token: f.token.trim() });
    return {
      remoteId: `${new URL(service).host}/${p.id}`,
      name: p.display_name || p.username,
      username: `${p.username}@${new URL(service).host}`,
      avatar: p.avatar,
      type: p.bot ? 'Bot' : 'Profile',
      creds: { service, token: f.token.trim(), id: p.id },
    };
  },
  async publish(c) {
    const st = c.state,
      s = c.creds.service,
      token = c.creds.token;
    st.media ??= {};
    st.parts ??= [];
    for (const m of c.media)
      if (!st.media[m.id]) {
        const fd = new FormData();
        fd.append('file', new File([await c.bytes(m)], m.name, { type: m.mime }));
        if (m.alt) fd.append('description', m.alt);
        const r = await json(c.env, `${s}/api/v2/media`, { method: 'POST', body: fd, token });
        st.media[m.id] = { id: r.id, ready: !!r.url };
        await c.save();
      }
    for (const m of c.media)
      if (!st.media[m.id].ready) {
        const r = await raw(c.env, `${s}/api/v1/media/${st.media[m.id].id}`, { headers: { authorization: 'Bearer ' + token } });
        if (r.status === 206) return { wait: 10 };
        st.media[m.id].ready = true;
        await c.save();
      }
    const texts = [c.text, ...((c.options.thread as string[]) ?? []).filter((t) => t.trim())];
    for (let i = st.parts.length; i < texts.length; i++) {
      await c.commit();
      const r = await json(c.env, `${s}/api/v1/statuses`, {
        token,
        headers: { 'Idempotency-Key': `${c.targetId}:${i}` },
        body: {
          status: texts[i],
          visibility: c.options.visibility || 'public',
          spoiler_text: c.options.spoiler || undefined,
          media_ids: i ? undefined : c.media.map((m) => st.media[m.id].id),
          in_reply_to_id: i ? st.parts[i - 1].id : undefined,
        },
      });
      st.parts.push({ id: r.id, url: r.url });
      await c.save();
    }
    return { done: st.parts[0] };
  },
  async metrics(c) {
    const p = await json(c.env, `${c.creds.service}/api/v1/accounts/verify_credentials`, { token: c.creds.token });
    return { followers: num(p.followers_count), following: num(p.following_count), posts: num(p.statuses_count) };
  },
  async posts(c) {
    return (
      await json(c.env, `${c.creds.service}/api/v1/accounts/${c.creds.id}/statuses?limit=40&exclude_replies=true&exclude_reblogs=true`, {
        token: c.creds.token,
      })
    ).map(mpost);
  },
  async inbox(c) {
    return (await json(c.env, `${c.creds.service}/api/v1/notifications?types[]=mention&limit=40`, { token: c.creds.token }))
      .filter((n: any) => n.status)
      .map((n: any) => ({
        id: n.status.id,
        thread: n.status.id,
        kind: n.status.in_reply_to_id ? 'reply' : 'mention',
        author: n.account.display_name || n.account.username,
        handle: n.account.acct,
        avatar: n.account.avatar,
        text: strip(n.status.content),
        at: Date.parse(n.created_at),
        url: n.status.url,
        ref: { id: n.status.id, acct: n.account.acct, visibility: n.status.visibility },
      }));
  },
  async reply(c, ref, text) {
    return {
      id: (
        await json(c.env, `${c.creds.service}/api/v1/statuses`, {
          token: c.creds.token,
          body: {
            status: text.includes('@' + ref.acct) ? text : `@${ref.acct} ${text}`,
            in_reply_to_id: ref.id,
            visibility: ref.visibility,
          },
        })
      ).id,
    };
  },
  async competitor(env, handle) {
    const m = /^@?([^@\s/]+)@([^@\s/]+)$/.exec(handle);
    if (!m) throw new ProviderError('invalid', 'Use the full address, such as name@mastodon.social.');
    const s = safeUrl(env, 'https://' + m[2]).origin;
    const p = await json(env, `${s}/api/v1/accounts/lookup?` + qs({ acct: m[1] }));
    const l = await json(env, `${s}/api/v1/accounts/${p.id}/statuses?limit=40&exclude_replies=true&exclude_reblogs=true`);
    return {
      id: p.id,
      name: p.display_name || p.username,
      avatar: p.avatar,
      url: p.url,
      metrics: { followers: num(p.followers_count), following: num(p.following_count), posts: num(p.statuses_count) },
      posts: l.map(mpost),
    };
  },
};

// ---------------------------------------------------------------- Telegram
const tg = (env: any, token: string, method: string, body?: any) =>
  json(env, `https://api.telegram.org/bot${token}/${method}`, body ? { method: 'POST', body } : {});
export const telegram: Provider = {
  async connect(env, f) {
    const token = f.token.trim();
    if (!/^\d+:[\w-]{20,}$/.test(token)) throw new ProviderError('invalid', 'That does not look like a bot token.');
    const me = (await tg(env, token, 'getMe')).result,
      chat = (await tg(env, token, 'getChat', { chat_id: f.chat.trim() })).result,
      mem = (await tg(env, token, 'getChatMember', { chat_id: chat.id, user_id: me.id })).result;
    if (mem.status !== 'creator' && !(mem.status === 'administrator' && mem.can_post_messages !== false))
      throw new ProviderError('invalid', 'Make the bot a channel administrator that may post messages, then try again.');
    return {
      remoteId: String(chat.id),
      name: chat.title ?? f.chat,
      username: chat.username,
      type: chat.type === 'channel' ? 'Channel' : 'Group',
      creds: { token, chat: chat.id },
    };
  },
  async publish(c) {
    const { token, chat } = c.creds;
    const link = (r: any) => (c.account.username ? `https://t.me/${c.account.username}/${r.message_id}` : undefined);
    let r: any;
    if (!c.media.length) {
      await c.commit();
      r = (await tg(c.env, token, 'sendMessage', { chat_id: chat, text: c.text, disable_notification: !!c.options.silent })).result;
    } else {
      const fd = new FormData();
      fd.append('chat_id', String(chat));
      if (c.options.silent) fd.append('disable_notification', 'true');
      for (const [i, m] of c.media.entries())
        fd.append(
          c.media.length > 1 ? 'f' + i : m.kind === 'video' ? 'video' : 'photo',
          new File([await c.bytes(m)], m.name, { type: m.mime }),
        );
      if (c.media.length > 1)
        fd.append(
          'media',
          JSON.stringify(
            c.media.map((m, i) => ({
              type: m.kind === 'video' ? 'video' : 'photo',
              media: 'attach://f' + i,
              ...(i ? {} : { caption: c.text }),
            })),
          ),
        );
      else fd.append('caption', c.text);
      await c.commit();
      r = (await tg(c.env, token, c.media.length > 1 ? 'sendMediaGroup' : c.media[0].kind === 'video' ? 'sendVideo' : 'sendPhoto', fd))
        .result;
      if (Array.isArray(r)) r = r[0];
    }
    return { done: { id: String(r.message_id), url: link(r) } };
  },
  async metrics(c) {
    return { followers: num((await tg(c.env, c.creds.token, 'getChatMemberCount', { chat_id: c.creds.chat })).result) };
  },
};

// ---------------------------------------------------------------- Discord
export const discord: Provider = {
  async connect(env, f) {
    const u = f.url.trim();
    if (!/^https:\/\/(\w+\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(u))
      throw new ProviderError('invalid', 'That is not a Discord webhook address.');
    const w = await json(env, u);
    return {
      remoteId: w.id,
      name: w.name ?? 'Discord webhook',
      type: 'Webhook',
      avatar: w.avatar ? `https://cdn.discordapp.com/avatars/${w.id}/${w.avatar}.png` : undefined,
      creds: { url: u },
      meta: { guild: w.guild_id, channel: w.channel_id },
    };
  },
  async publish(c) {
    const fd = new FormData();
    fd.append('payload_json', JSON.stringify({ content: c.text, allowed_mentions: { parse: [] } }));
    for (const [i, m] of c.media.entries()) fd.append(`files[${i}]`, new File([await c.bytes(m)], m.name, { type: m.mime }));
    await c.commit();
    const r = await json(c.env, c.creds.url + '?wait=true', { method: 'POST', body: fd });
    return {
      done: {
        id: r.id,
        url: c.meta.guild ? `https://discord.com/channels/${c.meta.guild}/${r.channel_id ?? c.meta.channel}/${r.id}` : undefined,
      },
    };
  },
};
