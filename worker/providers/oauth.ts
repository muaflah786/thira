// Networks that need a developer app. Scopes and endpoints follow each platform's current documentation.
import { Provider, ProviderError, Profile, json, raw, host, qs, num, soft, Ctx, PubCtx, MediaRow, RemotePost, Metrics } from './types';
import type { Env } from '../lib';
const later = (s?: number) => (s ? Date.now() + s * 1000 : undefined);
const std =
  (url: string, basic = false) =>
  async (env: Env, app: any, c: any) => {
    if (!c.refresh) throw new ProviderError('auth', 'The sign-in has expired. Reconnect the account.');
    const r = await json(env, url, {
      form: {
        grant_type: 'refresh_token',
        refresh_token: c.refresh,
        client_id: app.clientId,
        client_secret: basic ? undefined : app.secret,
      },
      headers: basic ? { authorization: 'Basic ' + btoa(`${app.clientId}:${app.secret}`) } : {},
    }).catch((e) => {
      if (e instanceof ProviderError && e.kind === 'invalid')
        throw new ProviderError('auth', 'The sign-in has expired or was revoked. Reconnect the account.');
      throw e;
    });
    return { creds: { ...c, access: r.access_token, refresh: r.refresh_token ?? c.refresh }, expiresAt: later(r.expires_in) };
  };
const tok = (t: any) => ({ access: t.access_token, refresh: t.refresh_token });

// ---------------------------------------------------------------- YouTube
const YT = 'https://www.googleapis.com/youtube/v3';
const GTOKEN = 'https://oauth2.googleapis.com/token';
const secs = (iso: string) => {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso ?? '');
  return m ? +(m[1] || 0) * 3600 + +(m[2] || 0) * 60 + +(m[3] || 0) : 0;
};
async function ytVideos(c: { env: Env; creds: any }, uploads: string): Promise<RemotePost[]> {
  const l = await soft(
    json(c.env, `${YT}/playlistItems?` + qs({ part: 'contentDetails', playlistId: uploads, maxResults: 50 }), { token: c.creds.access }),
  );
  const ids = (l?.items ?? []).map((i: any) => i.contentDetails.videoId);
  if (!ids.length) return [];
  const v = await json(c.env, `${YT}/videos?` + qs({ part: 'snippet,statistics,contentDetails', id: ids.join(','), maxResults: 50 }), {
    token: c.creds.access,
  });
  return v.items.map((i: any) => ({
    id: i.id,
    text: i.snippet.title,
    url: `https://www.youtube.com/watch?v=${i.id}`,
    format: secs(i.contentDetails.duration) <= 60 ? 'short' : 'video',
    thumb: i.snippet.thumbnails?.medium?.url,
    at: Date.parse(i.snippet.publishedAt),
    views: num(i.statistics.viewCount),
    likes: num(i.statistics.likeCount),
    comments: num(i.statistics.commentCount),
  }));
}
/** Streams a file through a Google resumable session in 8 MiB parts, resuming from the confirmed byte. */
async function resumable(c: PubCtx, m: MediaRow, key = 'offset'): Promise<any | null> {
  const PART = 8 * 1048576;
  let parts = 0;
  for (;;) {
    const start = c.state[key] ?? 0,
      end = Math.min(start + PART, m.size) - 1;
    const r = await raw(c.env, c.state.session, {
      method: 'PUT',
      headers: { 'content-range': `bytes ${start}-${end}/${m.size}`, 'content-type': m.mime },
      body: await new Response(await c.read(m, start, end)).arrayBuffer(),
    });
    if (r.status === 308) {
      const rg = /bytes=0-(\d+)/.exec(r.headers.get('range') ?? '');
      c.state[key] = rg ? +rg[1] + 1 : end + 1;
      await r.body?.cancel();
      await c.save();
      if (++parts >= 12) return null;
      continue;
    }
    return r.json();
  }
}
export const youtube: Provider = {
  oauth: {
    url: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: GTOKEN,
    pkce: true,
    params: { access_type: 'offline', prompt: 'consent' },
    scopes: [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/youtube.force-ssl',
    ],
    async profiles(env, t) {
      const r = await json(env, `${YT}/channels?part=snippet,contentDetails&mine=true`, { token: t.access_token });
      return (r.items ?? []).map((i: any): Profile => ({
        remoteId: i.id,
        name: i.snippet.title,
        username: i.snippet.customUrl,
        avatar: i.snippet.thumbnails?.default?.url,
        type: 'Channel',
        creds: tok(t),
        expiresAt: later(t.expires_in),
        meta: { uploads: i.contentDetails.relatedPlaylists.uploads },
      }));
    },
  },
  refresh: std(GTOKEN),
  async publish(c) {
    const m = c.media[0],
      o = c.options,
      st = c.state,
      token = c.creds.access;
    if (!st.video) {
      if (!st.session) {
        const r = await raw(c.env, 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
          method: 'POST',
          headers: {
            authorization: 'Bearer ' + token,
            'content-type': 'application/json',
            'x-upload-content-type': m.mime,
            'x-upload-content-length': String(m.size),
          },
          body: JSON.stringify({
            snippet: {
              title: o.title,
              description: c.text,
              categoryId: o.category || '22',
              tags: String(o.tags || '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            },
            status: { privacyStatus: o.privacy || 'private', selfDeclaredMadeForKids: !!o.madeForKids },
          }),
        });
        st.session = r.headers.get('location');
        st.offset = 0;
        if (!st.session) throw new ProviderError('transient', 'YouTube did not open an upload session.');
        await c.save();
      }
      // The final byte is what creates the video, so everything up to it can safely resume.
      if ((st.offset ?? 0) + 8 * 1048576 * 12 >= m.size) await c.commit();
      const v = await resumable(c, m);
      if (!v) return { wait: 1 };
      st.video = v.id;
      st.privacy = v.status?.privacyStatus;
      await c.save();
    }
    if (o.thumbnail && !st.thumb) {
      const t = await c.mediaById(o.thumbnail);
      if (t)
        try {
          await json(c.env, `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${st.video}`, {
            method: 'POST',
            token,
            headers: { 'content-type': t.mime },
            body: await c.bytes(t),
          });
        } catch (e: any) {
          await c.log('The thumbnail was not accepted: ' + e.message);
        }
      st.thumb = true;
      await c.save();
    }
    if (o.playlist && !st.list) {
      try {
        await json(c.env, `${YT}/playlistItems?part=snippet`, {
          token,
          body: { snippet: { playlistId: o.playlist, resourceId: { kind: 'youtube#video', videoId: st.video } } },
        });
      } catch (e: any) {
        await c.log('Could not add to the playlist: ' + e.message);
      }
      st.list = true;
      await c.save();
    }
    if (o.firstComment && !st.comment) {
      try {
        await json(c.env, `${YT}/commentThreads?part=snippet`, {
          token,
          body: { snippet: { videoId: st.video, topLevelComment: { snippet: { textOriginal: o.firstComment } } } },
        });
      } catch (e: any) {
        await c.log('The first comment was not posted: ' + e.message);
      }
      st.comment = true;
      await c.save();
    }
    if (st.privacy && o.privacy && st.privacy !== o.privacy)
      await c.log(`YouTube set this video to ${st.privacy}. Projects that have not passed the API audit cannot publish publicly.`);
    return { done: { id: st.video, url: `https://www.youtube.com/watch?v=${st.video}` } };
  },
  async metrics(c) {
    const s =
      (await json(c.env, `${YT}/channels?part=statistics&id=${c.account.remote_id}`, { token: c.creds.access })).items?.[0]?.statistics ??
      {};
    return { followers: s.hiddenSubscriberCount ? null : num(s.subscriberCount), posts: num(s.videoCount), views: num(s.viewCount) };
  },
  posts: (c) => ytVideos(c, c.meta.uploads),
  async inbox(c) {
    const r = await soft(
      json(
        c.env,
        `${YT}/commentThreads?` + qs({ part: 'snippet', allThreadsRelatedToChannelId: c.account.remote_id, order: 'time', maxResults: 50 }),
        { token: c.creds.access },
      ),
    );
    return (r?.items ?? []).map((i: any) => {
      const s = i.snippet.topLevelComment.snippet;
      return {
        id: i.id,
        thread: i.id,
        kind: 'comment',
        author: s.authorDisplayName,
        avatar: s.authorProfileImageUrl,
        text: s.textOriginal ?? s.textDisplay,
        at: Date.parse(s.publishedAt),
        url: `https://www.youtube.com/watch?v=${i.snippet.videoId}&lc=${i.id}`,
        mine: s.authorChannelId?.value === c.account.remote_id,
        ref: { id: i.id },
      };
    });
  },
  async reply(c, ref, text) {
    return {
      id: (
        await json(c.env, `${YT}/comments?part=snippet`, {
          token: c.creds.access,
          body: { snippet: { parentId: ref.id, textOriginal: text } },
        })
      ).id,
    };
  },
  competitorNeedsAccount: true,
  async competitor(env, handle, c) {
    const h = handle.replace(/^https?:\/\/(www\.)?youtube\.com\//, '');
    const q = /^(channel\/)?(UC[\w-]{22})$/.exec(h);
    const r = await json(
      env,
      `${YT}/channels?` +
        qs({ part: 'snippet,statistics,contentDetails', ...(q ? { id: q[2] } : { forHandle: h.startsWith('@') ? h : '@' + h }) }),
      { token: c!.creds.access },
    );
    const i = r.items?.[0];
    if (!i) throw new ProviderError('invalid', 'No channel has that handle.');
    return {
      id: i.id,
      name: i.snippet.title,
      avatar: i.snippet.thumbnails?.default?.url,
      url: `https://www.youtube.com/channel/${i.id}`,
      metrics: {
        followers: i.statistics.hiddenSubscriberCount ? null : num(i.statistics.subscriberCount),
        posts: num(i.statistics.videoCount),
        views: num(i.statistics.viewCount),
      },
      posts: await ytVideos(c!, i.contentDetails.relatedPlaylists.uploads),
    };
  },
};

// ---------------------------------------------------------------- Meta: Instagram (Unified Login) and Facebook Pages
const G = 'https://graph.facebook.com/v27.0';
const g = (c: Ctx, path: string, o: any = {}) => json(c.env, `${G}/${path}`, { ...o, token: c.creds.access });
const META = { url: 'https://www.facebook.com/v27.0/dialog/oauth', token: `${G}/oauth/access_token` };
const longLived = async (env: Env, t: any, app: any) => {
  const r = await soft(
    json(
      env,
      `${G}/oauth/access_token?` +
        qs({ grant_type: 'fb_exchange_token', client_id: app.clientId, client_secret: app.secret, fb_exchange_token: t.access_token }),
    ),
  );
  return r?.access_token ? r : t;
};
const val = (r: any, n: string) => {
  const d = r?.data?.find((x: any) => x.name === n);
  return num(d?.total_value?.value ?? d?.values?.at(-1)?.value);
};
/** Container flow shared by Instagram and Threads: create → wait until FINISHED → publish. */
async function waitReady(c: PubCtx, idv: string, field: string, get: (p: string) => Promise<any>) {
  const s = await get(`${idv}?fields=${field},${field === 'status' ? 'error_message' : 'status'}`),
    v = s[field];
  if (v === 'FINISHED' || v === 'PUBLISHED') return true;
  if (v === 'ERROR' || v === 'EXPIRED')
    throw new ProviderError('invalid', 'The platform could not process the media: ' + (s.error_message || s.status || v));
  c.state.polls = (c.state.polls ?? 0) + 1;
  if (c.state.polls > 90) throw new ProviderError('invalid', 'The platform took too long to process the media.');
  await c.save();
  return false;
}
export const instagram: Provider = {
  oauth: {
    ...META,
    configId: true,
    scopes: [],
    params: { prompt: 'login' },
    async profiles(env, t) {
      const r = await json(env, `${G}/me/assigned_instagram_accounts?fields=id,username,name,profile_picture_url`, {
        token: t.access_token,
      });
      if (!r.data?.length) throw new ProviderError('invalid', 'No Instagram professional account was shared. Try again and select one.');
      return r.data.map((a: any): Profile => ({
        remoteId: a.id,
        name: a.name || a.username,
        username: a.username,
        avatar: a.profile_picture_url,
        type: 'Professional',
        creds: tok(t),
        expiresAt: later(t.expires_in),
      }));
    },
  },
  async publish(c) {
    const st = c.state,
      me = c.account.remote_id,
      o = c.options,
      story = o.format === 'story';
    st.items ??= [];
    const item = async (m: MediaRow, extra: any) =>
      (
        await g(c, `${me}/media`, {
          form: {
            ...(m.kind === 'video' ? { video_url: await c.url(m) } : { image_url: await c.url(m), alt_text: story ? undefined : m.alt }),
            ...extra,
          },
        })
      ).id;
    if (!st.container) {
      if (c.media.length === 1) {
        const m = c.media[0],
          cover = o.cover && (await c.mediaById(o.cover));
        st.container = await item(
          m,
          story
            ? { media_type: 'STORIES' }
            : {
                caption: c.text,
                ...(m.kind === 'video'
                  ? { media_type: 'REELS', share_to_feed: o.shareToFeed !== false, cover_url: cover ? await c.url(cover) : undefined }
                  : {}),
              },
        );
      } else {
        for (let i = st.items.length; i < c.media.length; i++) {
          st.items.push(
            await item(c.media[i], { is_carousel_item: true, ...(c.media[i].kind === 'video' ? { media_type: 'VIDEO' } : {}) }),
          );
          await c.save();
        }
        for (const i of st.items) if (!(await waitReady(c, i, 'status_code', (p) => g(c, p)))) return { wait: 10 };
        st.container = (await g(c, `${me}/media`, { form: { media_type: 'CAROUSEL', caption: c.text, children: st.items.join(',') } })).id;
      }
      await c.save();
    }
    if (!st.media) {
      if (!(await waitReady(c, st.container, 'status_code', (p) => g(c, p)))) return { wait: 10 };
      await c.commit();
      st.media = (await g(c, `${me}/media_publish`, { form: { creation_id: st.container } })).id;
      await c.save();
    }
    if (o.firstComment && !st.comment && !story) {
      try {
        await g(c, `${st.media}/comments`, { form: { message: o.firstComment } });
      } catch (e: any) {
        await c.log('The first comment was not posted: ' + e.message);
      }
      st.comment = true;
      await c.save();
    }
    const p = await soft(g(c, `${st.media}?fields=permalink`));
    return { done: { id: st.media, url: p?.permalink } };
  },
  async metrics(c) {
    const p = await g(c, `${c.account.remote_id}?fields=followers_count,follows_count,media_count`);
    const i = await soft(
      g(c, `${c.account.remote_id}/insights?metric=reach,views,profile_views,website_clicks&period=day&metric_type=total_value`),
    );
    return {
      followers: num(p.followers_count),
      following: num(p.follows_count),
      posts: num(p.media_count),
      reach: val(i, 'reach'),
      views: val(i, 'views'),
      profile_visits: val(i, 'profile_views'),
      link_clicks: val(i, 'website_clicks'),
    };
  },
  async posts(c) {
    const r = await g(
      c,
      `${c.account.remote_id}/media?fields=id,caption,permalink,media_type,media_product_type,thumbnail_url,media_url,timestamp,like_count,comments_count&limit=50`,
    );
    const out: RemotePost[] = [];
    for (const [n, m] of r.data.entries()) {
      const i = n < 15 ? await soft(g(c, `${m.id}/insights?metric=reach,views,saved,shares`)) : null;
      out.push({
        id: m.id,
        text: m.caption ?? '',
        url: m.permalink,
        format: m.media_product_type === 'REELS' ? 'short' : m.media_type === 'CAROUSEL_ALBUM' ? 'carousel' : m.media_type.toLowerCase(),
        thumb: m.thumbnail_url ?? m.media_url,
        at: Date.parse(m.timestamp),
        likes: num(m.like_count),
        comments: num(m.comments_count),
        reach: val(i, 'reach'),
        views: val(i, 'views'),
        saves: val(i, 'saved'),
        shares: val(i, 'shares'),
      });
    }
    return out;
  },
  async inbox(c) {
    const r = await g(
      c,
      `${c.account.remote_id}/media?fields=id,permalink,caption,comments.limit(25){id,text,username,timestamp}&limit=15`,
    );
    return r.data.flatMap((m: any) =>
      (m.comments?.data ?? []).map((k: any) => ({
        id: k.id,
        thread: k.id,
        kind: 'comment',
        author: k.username,
        handle: k.username,
        text: k.text,
        at: Date.parse(k.timestamp),
        url: m.permalink,
        context: m.caption?.slice(0, 140),
        mine: k.username === c.account.username,
        ref: { id: k.id },
      })),
    );
  },
  async reply(c, ref, text) {
    return { id: (await g(c, `${ref.id}/replies`, { form: { message: text } })).id };
  },
  competitorNeedsAccount: true,
  async competitor(env, handle, c) {
    const h = handle
      .replace(/^@/, '')
      .replace(/^https?:\/\/(www\.)?instagram\.com\//, '')
      .replace(/\/$/, '');
    if (!/^[\w.]+$/.test(h)) throw new ProviderError('invalid', 'That is not an Instagram username.');
    const r = (
      await g(
        c!,
        `${c!.account.remote_id}?fields=business_discovery.username(${h}){id,name,username,profile_picture_url,followers_count,follows_count,media_count,media.limit(50){id,caption,permalink,media_type,timestamp,like_count,comments_count}}`,
      )
    ).business_discovery;
    return {
      id: r.id,
      name: r.name || r.username,
      avatar: r.profile_picture_url,
      url: `https://www.instagram.com/${r.username}/`,
      metrics: { followers: num(r.followers_count), following: num(r.follows_count), posts: num(r.media_count) },
      posts: (r.media?.data ?? []).map((m: any) => ({
        id: m.id,
        text: m.caption ?? '',
        url: m.permalink,
        format: m.media_type === 'CAROUSEL_ALBUM' ? 'carousel' : m.media_type.toLowerCase(),
        at: Date.parse(m.timestamp),
        likes: num(m.like_count),
        comments: num(m.comments_count),
      })),
    };
  },
};
export const facebook: Provider = {
  oauth: {
    ...META,
    configId: true,
    scopes: [
      'pages_show_list',
      'pages_manage_posts',
      'pages_read_engagement',
      'pages_read_user_content',
      'pages_manage_engagement',
      'read_insights',
    ],
    async profiles(env, t, app) {
      const l = await longLived(env, t, app);
      const r = await json(env, `${G}/me/accounts?fields=id,name,username,access_token,category,picture{url}&limit=100`, {
        token: l.access_token,
      });
      return (r.data ?? []).map((p: any): Profile => ({
        remoteId: p.id,
        name: p.name,
        username: p.username,
        avatar: p.picture?.data?.url,
        type: p.category || 'Page',
        creds: { access: p.access_token },
      }));
    },
  },
  async publish(c) {
    const st = c.state,
      me = c.account.remote_id,
      o = c.options,
      m = c.media;
    let idv = st.id;
    if (!idv) {
      if (m[0]?.kind === 'video' && o.format === 'reel') {
        if (!st.reel) {
          const r = await g(c, `${me}/video_reels`, { form: { upload_phase: 'start' } });
          st.reel = r.video_id;
          await c.save();
        }
        if (!st.up) {
          await json(c.env, `https://rupload.facebook.com/video-upload/v27.0/${st.reel}`, {
            method: 'POST',
            headers: { authorization: 'OAuth ' + c.creds.access, file_url: await c.url(m[0]) },
          });
          st.up = true;
          await c.save();
        }
        await c.commit();
        await g(c, `${me}/video_reels`, {
          form: { upload_phase: 'finish', video_id: st.reel, video_state: 'PUBLISHED', description: c.text },
        });
        idv = st.reel;
      } else if (m[0]?.kind === 'video') {
        const file_url = await c.url(m[0]);
        await c.commit();
        idv = (await g(c, `${me}/videos`, { form: { file_url, description: c.text } })).id;
      } else if (m.length === 1) {
        const url = await c.url(m[0]);
        await c.commit();
        const r = await g(c, `${me}/photos`, { form: { url, message: c.text, alt_text_custom: m[0].alt } });
        idv = r.post_id ?? r.id;
      } else {
        st.photos ??= [];
        for (let i = st.photos.length; i < m.length; i++) {
          st.photos.push(
            (await g(c, `${me}/photos`, { form: { url: await c.url(m[i]), published: false, alt_text_custom: m[i].alt } })).id,
          );
          await c.save();
        }
        await c.commit();
        idv = (
          await g(c, `${me}/feed`, {
            body: {
              message: c.text,
              link: o.link || undefined,
              attached_media: st.photos.length ? st.photos.map((p: string) => ({ media_fbid: p })) : undefined,
            },
          })
        ).id;
      }
      st.id = idv;
      await c.save();
    }
    if (o.firstComment && !st.comment) {
      try {
        await g(c, `${idv}/comments`, { form: { message: o.firstComment } });
      } catch (e: any) {
        await c.log('The first comment was not posted: ' + e.message);
      }
      st.comment = true;
      await c.save();
    }
    return { done: { id: idv, url: `https://www.facebook.com/${idv}` } };
  },
  async metrics(c) {
    const p = await g(c, `${c.account.remote_id}?fields=followers_count`);
    const i = await soft(g(c, `${c.account.remote_id}/insights?metric=page_views_total,page_impressions_unique&period=day`));
    return { followers: num(p.followers_count), profile_visits: val(i, 'page_views_total'), reach: val(i, 'page_impressions_unique') };
  },
  async posts(c) {
    const r = await g(
      c,
      `${c.account.remote_id}/published_posts?fields=id,message,permalink_url,created_time,full_picture,attachments{media_type},shares,likes.summary(true).limit(0),comments.summary(true).limit(0)&limit=50`,
    );
    return r.data.map((p: any) => ({
      id: p.id,
      text: p.message ?? '',
      url: p.permalink_url,
      format:
        ({ photo: 'image', video: 'video', album: 'carousel', link: 'link', share: 'link' } as any)[p.attachments?.data?.[0]?.media_type] ??
        'text',
      thumb: p.full_picture,
      at: Date.parse(p.created_time),
      likes: num(p.likes?.summary?.total_count),
      comments: num(p.comments?.summary?.total_count),
      shares: num(p.shares?.count ?? 0),
    }));
  },
  async inbox(c) {
    const r = await g(
      c,
      `${c.account.remote_id}/published_posts?fields=id,message,comments.limit(25){id,from,message,created_time,permalink_url}&limit=15`,
    );
    return r.data.flatMap((p: any) =>
      (p.comments?.data ?? []).map((k: any) => ({
        id: k.id,
        thread: k.id,
        kind: 'comment',
        author: k.from?.name ?? 'Facebook user',
        text: k.message ?? '',
        at: Date.parse(k.created_time),
        url: k.permalink_url,
        context: p.message?.slice(0, 140),
        mine: k.from?.id === c.account.remote_id,
        ref: { id: k.id },
      })),
    );
  },
  async reply(c, ref, text) {
    return { id: (await g(c, `${ref.id}/comments`, { form: { message: text } })).id };
  },
};

// ---------------------------------------------------------------- Threads
const TH = 'https://graph.threads.com';
const th = (c: Ctx, p: string, o: any = {}) => json(c.env, `${TH}/v1.0/${p}`, { ...o, token: c.creds.access });
export const threads: Provider = {
  oauth: {
    url: 'https://threads.com/oauth/authorize',
    token: `${TH}/oauth/access_token`,
    sep: ',',
    scopes: ['threads_basic', 'threads_content_publish', 'threads_manage_insights', 'threads_manage_replies', 'threads_read_replies'],
    async profiles(env, t, app) {
      const l = await json(
        env,
        `${TH}/access_token?` + qs({ grant_type: 'th_exchange_token', client_secret: app.secret, access_token: t.access_token }),
      );
      const p = await json(env, `${TH}/v1.0/me?fields=id,username,name,threads_profile_picture_url`, { token: l.access_token });
      return [
        {
          remoteId: p.id,
          name: p.name || p.username,
          username: p.username,
          avatar: p.threads_profile_picture_url,
          type: 'Profile',
          creds: { access: l.access_token },
          expiresAt: later(l.expires_in),
        },
      ];
    },
  },
  async refresh(env, _a, c) {
    const r = await json(env, `${TH}/refresh_access_token?` + qs({ grant_type: 'th_refresh_token', access_token: c.access }));
    return { creds: { access: r.access_token }, expiresAt: later(r.expires_in) };
  },
  async publish(c) {
    const st = c.state,
      me = c.account.remote_id;
    st.parts ??= [];
    st.items ??= [];
    const texts = [c.text, ...((c.options.thread as string[]) ?? []).filter((t) => t.trim())];
    const f = async (m: MediaRow) =>
      m.kind === 'video' ? { media_type: 'VIDEO', video_url: await c.url(m) } : { media_type: 'IMAGE', image_url: await c.url(m) };
    for (let i = st.parts.length; i < texts.length; i++) {
      if (!st.container) {
        const reply = i ? { reply_to_id: st.parts[i - 1] } : {};
        let form: any = { media_type: 'TEXT', text: texts[i], ...reply };
        if (!i && c.media.length === 1) form = { ...(await f(c.media[0])), alt_text: c.media[0].alt, text: texts[i] };
        if (!i && c.media.length > 1) {
          for (let k = st.items.length; k < c.media.length; k++) {
            st.items.push((await th(c, `${me}/threads`, { form: { ...(await f(c.media[k])), is_carousel_item: true } })).id);
            await c.save();
          }
          for (const k of st.items) if (!(await waitReady(c, k, 'status', (p) => th(c, p)))) return { wait: 10 };
          form = { media_type: 'CAROUSEL', children: st.items.join(','), text: texts[i] };
        }
        st.container = (await th(c, `${me}/threads`, { form })).id;
        await c.save();
      }
      if (!(await waitReady(c, st.container, 'status', (p) => th(c, p)))) return { wait: 5 };
      await c.commit();
      st.parts.push((await th(c, `${me}/threads_publish`, { form: { creation_id: st.container } })).id);
      st.container = null;
      await c.save();
    }
    const p = await soft(th(c, `${st.parts[0]}?fields=permalink`));
    return { done: { id: st.parts[0], url: p?.permalink } };
  },
  async metrics(c) {
    const r = await soft(th(c, `${c.account.remote_id}/threads_insights?metric=views,followers_count`));
    return { followers: val(r, 'followers_count'), views: val(r, 'views') };
  },
  async posts(c) {
    const r = await th(c, `${c.account.remote_id}/threads?fields=id,text,permalink,media_type,timestamp,thumbnail_url,media_url&limit=30`);
    const out: RemotePost[] = [];
    for (const [n, p] of r.data.entries()) {
      const i = n < 20 ? await soft(th(c, `${p.id}/insights?metric=views,likes,replies,reposts,quotes`)) : null;
      out.push({
        id: p.id,
        text: p.text ?? '',
        url: p.permalink,
        format: ({ TEXT_POST: 'text', IMAGE: 'image', VIDEO: 'video', CAROUSEL_ALBUM: 'carousel' } as any)[p.media_type] ?? 'text',
        thumb: p.thumbnail_url ?? p.media_url,
        at: Date.parse(p.timestamp),
        views: val(i, 'views'),
        likes: val(i, 'likes'),
        comments: val(i, 'replies'),
        shares: i ? (val(i, 'reposts') ?? 0) + (val(i, 'quotes') ?? 0) : null,
      });
    }
    return out;
  },
  async inbox(c) {
    const r = await th(c, `${c.account.remote_id}/threads?fields=id,text&limit=10`),
      out: any[] = [];
    for (const p of r.data) {
      const q = await soft(th(c, `${p.id}/replies?fields=id,text,username,timestamp,permalink`));
      for (const k of q?.data ?? [])
        out.push({
          id: k.id,
          thread: k.id,
          kind: 'reply',
          author: k.username,
          handle: k.username,
          text: k.text ?? '',
          at: Date.parse(k.timestamp),
          url: k.permalink,
          context: p.text?.slice(0, 140),
          mine: k.username === c.account.username,
          ref: { id: k.id },
        });
    }
    return out;
  },
  async reply(c, ref, text) {
    const k = await th(c, `${c.account.remote_id}/threads`, { form: { media_type: 'TEXT', text, reply_to_id: ref.id } });
    for (let i = 0; i < 10 && (await th(c, `${k.id}?fields=status`)).status === 'IN_PROGRESS'; i++)
      await new Promise((r) => setTimeout(r, 1000));
    return { id: (await th(c, `${c.account.remote_id}/threads_publish`, { form: { creation_id: k.id } })).id };
  },
};

// ---------------------------------------------------------------- TikTok
const TT = 'https://open.tiktokapis.com/v2';
const tt = async (c: { env: Env; creds: any }, p: string, body?: any) => {
  const t = await (
      await raw(c.env, `${TT}/${p}`, {
        method: body ? 'POST' : 'GET',
        body: body && JSON.stringify(body),
        headers: { authorization: 'Bearer ' + c.creds.access, 'content-type': 'application/json; charset=UTF-8' },
      })
    ).text(),
    r = JSON.parse(t);
  if (r.error && r.error.code !== 'ok')
    throw new ProviderError(
      /token/.test(r.error.code) ? 'auth' : /rate|spam/.test(r.error.code) ? 'rate' : 'invalid',
      r.error.message || r.error.code,
      3600,
    );
  // Post ids are 64-bit numbers, which JSON.parse would round to a different post.
  const pid = /"publicaly_available_post_id"\s*:\s*\[\s*"?(\d+)/.exec(t)?.[1];
  return pid ? { ...r.data, post_id: pid } : r.data;
};
export const tiktok: Provider = {
  oauth: {
    url: 'https://www.tiktok.com/v2/auth/authorize/',
    token: `${TT}/oauth/token/`,
    clientKey: 'client_key',
    sep: ',',
    scopes: ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.publish', 'video.list'],
    async profiles(env, t) {
      const u = (await tt({ env, creds: { access: t.access_token } }, 'user/info/?fields=open_id,display_name,username,avatar_url')).user;
      return [
        {
          remoteId: u.open_id,
          name: u.display_name,
          username: u.username,
          avatar: u.avatar_url,
          type: 'Creator',
          creds: tok(t),
          expiresAt: later(t.expires_in),
        },
      ];
    },
  },
  async refresh(env, app, c) {
    const r = await json(env, `${TT}/oauth/token/`, {
      form: { client_key: app!.clientId, client_secret: app!.secret, grant_type: 'refresh_token', refresh_token: c.refresh },
    });
    if (!r.access_token) throw new ProviderError('auth', 'The sign-in has expired. Reconnect the account.');
    return { creds: { access: r.access_token, refresh: r.refresh_token }, expiresAt: later(r.expires_in) };
  },
  async publish(c) {
    const st = c.state,
      m = c.media[0],
      o = c.options,
      PART = 8 * 1048576;
    if (!st.pid) {
      const info = await tt(c, 'post/publish/creator_info/query/', {});
      if (!info.privacy_level_options.includes(o.privacy))
        throw new ProviderError(
          'invalid',
          `TikTok does not allow this visibility for the account. Allowed: ${info.privacy_level_options.join(', ')}.`,
        );
      const single = m.size <= PART * 2,
        size = single ? m.size : PART,
        count = single ? 1 : Math.floor(m.size / PART);
      const r = await tt(c, 'post/publish/video/init/', {
        post_info: {
          title: c.text,
          privacy_level: o.privacy,
          disable_comment: !o.allowComment,
          disable_duet: !o.allowDuet,
          disable_stitch: !o.allowStitch,
        },
        source_info: { source: 'FILE_UPLOAD', video_size: m.size, chunk_size: size, total_chunk_count: count },
      });
      Object.assign(st, { pid: r.publish_id, up: r.upload_url, n: 0, count, size });
      await c.save();
    }
    for (let k = 0; st.n < st.count; k++) {
      if (k >= 10) return { wait: 1 };
      const a = st.n * st.size,
        b = st.n === st.count - 1 ? m.size - 1 : a + st.size - 1;
      if (st.n === st.count - 1) await c.commit();
      const r = await fetch(host(c.env, st.up), {
        method: 'PUT',
        headers: { 'content-type': m.mime, 'content-range': `bytes ${a}-${b}/${m.size}` },
        body: await new Response(await c.read(m, a, b)).arrayBuffer(),
        signal: AbortSignal.timeout(120000),
      }).catch(() => null);
      await r?.body?.cancel();
      // 416 means TikTok already holds this part: an earlier attempt delivered it, but the answer was lost.
      if (!r?.ok && r?.status !== 416)
        throw new ProviderError(!r || r.status >= 500 ? 'transient' : 'invalid', 'The video could not be uploaded to TikTok.');
      st.n++;
      await c.save();
    }
    const s = await tt(c, 'post/publish/status/fetch/', { publish_id: st.pid });
    if (s.status === 'FAILED') throw new ProviderError('invalid', 'TikTok rejected the video: ' + s.fail_reason);
    if (s.status !== 'PUBLISH_COMPLETE') {
      st.polls = (st.polls ?? 0) + 1;
      if (st.polls > 120) throw new ProviderError('invalid', 'TikTok took too long to process the video.');
      await c.save();
      return { wait: 15 };
    }
    const vid = s.post_id;
    return {
      done: {
        id: String(vid ?? st.pid),
        url: vid && c.account.username ? `https://www.tiktok.com/@${c.account.username}/video/${vid}` : undefined,
      },
    };
  },
  async metrics(c) {
    const u = (await tt(c, 'user/info/?fields=follower_count,following_count,video_count')).user;
    return { followers: num(u.follower_count), following: num(u.following_count), posts: num(u.video_count) };
  },
  async posts(c) {
    return (
      (
        await tt(
          c,
          'video/list/?fields=id,title,video_description,share_url,cover_image_url,create_time,like_count,comment_count,share_count,view_count',
          { max_count: 20 },
        )
      ).videos ?? []
    ).map((v: any) => ({
      id: v.id,
      text: v.video_description || v.title || '',
      url: v.share_url,
      format: 'short',
      thumb: v.cover_image_url,
      at: v.create_time * 1000,
      likes: num(v.like_count),
      comments: num(v.comment_count),
      shares: num(v.share_count),
      views: num(v.view_count),
    }));
  },
};

// ---------------------------------------------------------------- LinkedIn
const LI = 'https://api.linkedin.com';
const lih = (c: Ctx) => ({ authorization: 'Bearer ' + c.creds.access, 'linkedin-version': '202601', 'x-restli-protocol-version': '2.0.0' });
export const linkedin: Provider = {
  oauth: {
    url: 'https://www.linkedin.com/oauth/v2/authorization',
    token: 'https://www.linkedin.com/oauth/v2/accessToken',
    scopes: ['openid', 'profile', 'w_member_social'],
    async profiles(env, t) {
      const p = await json(env, `${LI}/v2/userinfo`, { token: t.access_token });
      return [
        {
          remoteId: `urn:li:person:${p.sub}`,
          name: p.name,
          avatar: p.picture,
          type: 'Profile',
          creds: tok(t),
          expiresAt: later(t.expires_in),
        },
      ];
    },
  },
  refresh: std('https://www.linkedin.com/oauth/v2/accessToken'),
  async publish(c) {
    const st = c.state,
      owner = c.account.remote_id;
    st.assets ??= [];
    const h = lih(c);
    for (let i = st.assets.length; i < c.media.length; i++) {
      const m = c.media[i];
      if (m.kind === 'image') {
        const r = (
          await json(c.env, `${LI}/rest/images?action=initializeUpload`, { headers: h, body: { initializeUploadRequest: { owner } } })
        ).value;
        await raw(c.env, r.uploadUrl, {
          method: 'PUT',
          headers: { authorization: h.authorization, 'content-type': m.mime },
          body: await c.bytes(m),
        });
        st.assets.push(r.image);
      } else {
        st.vid ??= (
          await json(c.env, `${LI}/rest/videos?action=initializeUpload`, {
            headers: h,
            body: { initializeUploadRequest: { owner, fileSizeBytes: m.size, uploadCaptions: false, uploadThumbnail: false } },
          })
        ).value;
        st.tags ??= [];
        await c.save();
        const ins = st.vid.uploadInstructions;
        let k = 0;
        while (st.tags.length < ins.length) {
          if (k++ >= 10) return { wait: 1 };
          const p = ins[st.tags.length];
          const r = await raw(c.env, p.uploadUrl, {
            method: 'PUT',
            headers: { 'content-type': 'application/octet-stream' },
            body: await new Response(await c.read(m, p.firstByte, p.lastByte)).arrayBuffer(),
          });
          st.tags.push(r.headers.get('etag'));
          await c.save();
        }
        await json(c.env, `${LI}/rest/videos?action=finalizeUpload`, {
          headers: h,
          body: { finalizeUploadRequest: { video: st.vid.video, uploadToken: st.vid.uploadToken ?? '', uploadedPartIds: st.tags } },
        });
        st.assets.push(st.vid.video);
      }
      await c.save();
    }
    if (c.media[0]?.kind === 'video') {
      const v = await json(c.env, `${LI}/rest/videos/${encodeURIComponent(st.assets[0])}`, { headers: h });
      if (v.status === 'PROCESSING_FAILED') throw new ProviderError('invalid', 'LinkedIn could not process the video.');
      if (v.status !== 'AVAILABLE') {
        st.polls = (st.polls ?? 0) + 1;
        if (st.polls > 90) throw new ProviderError('invalid', 'LinkedIn took too long to process the video.');
        await c.save();
        return { wait: 10 };
      }
    }
    const content =
      st.assets.length > 1
        ? { multiImage: { images: st.assets.map((a: string, i: number) => ({ id: a, altText: c.media[i].alt || undefined })) } }
        : st.assets.length
          ? {
              media: {
                id: st.assets[0],
                ...(c.media[0].alt ? { altText: c.media[0].alt } : {}),
                ...(c.media[0].kind === 'video' ? { title: c.media[0].name } : {}),
              },
            }
          : undefined;
    // LinkedIn's "little text" format reserves these characters.
    const commentary = c.text.replace(/[\\|{}@[\]()<>*_~]/g, '\\$&');
    await c.commit();
    const r = await raw(c.env, `${LI}/rest/posts`, {
      method: 'POST',
      headers: { ...h, 'content-type': 'application/json' },
      body: JSON.stringify({
        author: owner,
        commentary,
        visibility: c.options.visibility || 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        content,
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
      }),
    });
    const urn = r.headers.get('x-restli-id');
    if (!urn) throw new ProviderError('transient', 'LinkedIn did not return a post id.');
    return { done: { id: urn, url: `https://www.linkedin.com/feed/update/${urn}/` } };
  },
};

// ---------------------------------------------------------------- X
const X = 'https://api.x.com/2';
const x = (c: { env: Env; creds: any }, p: string, o: any = {}) => json(c.env, `${X}/${p}`, { ...o, token: c.creds.access });
const xposts = async (c: any, uid: string, user: string, mine: boolean): Promise<RemotePost[]> =>
  (
    (
      await x(
        c,
        `users/${uid}/tweets?` +
          qs({ max_results: 50, exclude: 'replies,retweets', 'tweet.fields': 'created_at,public_metrics,attachments' }),
      )
    ).data ?? []
  ).map((t: any) => ({
    id: t.id,
    text: t.text,
    url: `https://x.com/${user}/status/${t.id}`,
    format: t.attachments?.media_keys ? 'image' : 'text',
    at: Date.parse(t.created_at),
    likes: num(t.public_metrics?.like_count),
    comments: num(t.public_metrics?.reply_count),
    shares: num((t.public_metrics?.retweet_count ?? 0) + (t.public_metrics?.quote_count ?? 0)),
    saves: mine ? num(t.public_metrics?.bookmark_count) : null,
    impressions: num(t.public_metrics?.impression_count),
  }));
export const xProvider: Provider = {
  oauth: {
    url: 'https://x.com/i/oauth2/authorize',
    token: `${X}/oauth2/token`,
    pkce: true,
    basic: true,
    scopes: ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'],
    async profiles(env, t) {
      const u = (await x({ env, creds: { access: t.access_token } }, 'users/me?user.fields=profile_image_url')).data;
      return [
        {
          remoteId: u.id,
          name: u.name,
          username: u.username,
          avatar: u.profile_image_url,
          type: 'Profile',
          creds: tok(t),
          expiresAt: later(t.expires_in),
        },
      ];
    },
  },
  refresh: std(`${X}/oauth2/token`, true),
  async publish(c) {
    const st = c.state,
      PART = 4 * 1048576;
    st.ids ??= [];
    st.parts ??= [];
    for (let i = st.ids.length; i < c.media.length; i++) {
      const m = c.media[i];
      if (!st.cur) {
        st.cur = {
          id: (
            await x(c, 'media/upload/initialize', {
              body: {
                media_type: m.mime,
                total_bytes: m.size,
                media_category: m.kind === 'video' ? 'tweet_video' : m.mime === 'image/gif' ? 'tweet_gif' : 'tweet_image',
              },
            })
          ).data.id,
          n: 0,
        };
        await c.save();
      }
      for (let k = 0; st.cur.n * PART < m.size; k++) {
        if (k >= 20) return { wait: 1 };
        const a = st.cur.n * PART,
          b = Math.min(a + PART, m.size) - 1;
        const fd = new FormData();
        fd.append('segment_index', String(st.cur.n));
        fd.append('media', new Blob([await new Response(await c.read(m, a, b)).arrayBuffer()]));
        await x(c, `media/upload/${st.cur.id}/append`, { method: 'POST', body: fd });
        st.cur.n++;
        await c.save();
      }
      if (!st.cur.fin) {
        await x(c, `media/upload/${st.cur.id}/finalize`, { method: 'POST' });
        st.cur.fin = true;
        if (m.alt && m.kind === 'image')
          await soft(x(c, 'media/metadata', { body: { id: st.cur.id, metadata: { alt_text: { text: m.alt.slice(0, 1000) } } } }));
        await c.save();
      }
      if (m.kind === 'video') {
        const p = (await x(c, `media/upload?command=STATUS&media_id=${st.cur.id}`)).data?.processing_info;
        if (p?.state === 'failed') throw new ProviderError('invalid', 'X could not process the video.');
        if (p && p.state !== 'succeeded') return { wait: Math.max(5, p.check_after_secs ?? 5) };
      }
      st.ids.push(st.cur.id);
      st.cur = null;
      await c.save();
    }
    const texts = [c.text, ...((c.options.thread as string[]) ?? []).filter((t) => t.trim())];
    for (let i = st.parts.length; i < texts.length; i++) {
      await c.commit();
      const r = await x(c, 'tweets', {
        body: {
          text: texts[i],
          ...(i ? { reply: { in_reply_to_tweet_id: st.parts[i - 1] } } : st.ids.length ? { media: { media_ids: st.ids } } : {}),
        },
      });
      st.parts.push(r.data.id);
      await c.save();
    }
    return { done: { id: st.parts[0], url: `https://x.com/${c.account.username}/status/${st.parts[0]}` } };
  },
  async metrics(c) {
    const m = (await x(c, 'users/me?user.fields=public_metrics')).data.public_metrics;
    return { followers: num(m.followers_count), following: num(m.following_count), posts: num(m.tweet_count) };
  },
  posts: (c) => xposts(c, c.account.remote_id, c.account.username!, true),
  async inbox(c) {
    const r = await x(
      c,
      `users/${c.account.remote_id}/mentions?` +
        qs({
          max_results: 50,
          expansions: 'author_id',
          'tweet.fields': 'created_at,referenced_tweets',
          'user.fields': 'profile_image_url',
        }),
    );
    return (r.data ?? []).map((t: any) => {
      const u = r.includes?.users?.find((v: any) => v.id === t.author_id) ?? {};
      return {
        id: t.id,
        thread: t.id,
        kind: t.referenced_tweets?.some((q: any) => q.type === 'replied_to') ? 'reply' : 'mention',
        author: u.name ?? 'X user',
        handle: u.username,
        avatar: u.profile_image_url,
        text: t.text,
        at: Date.parse(t.created_at),
        url: `https://x.com/i/status/${t.id}`,
        ref: { id: t.id },
      };
    });
  },
  async reply(c, ref, text) {
    return { id: (await x(c, 'tweets', { body: { text, reply: { in_reply_to_tweet_id: ref.id } } })).data.id };
  },
  competitorNeedsAccount: true,
  async competitor(_e, handle, c) {
    const h = handle.replace(/^@/, '').replace(/^https?:\/\/(x|twitter)\.com\//, '');
    if (!/^\w+$/.test(h)) throw new ProviderError('invalid', 'That is not an X username.');
    const u = (await x(c!, `users/by/username/${h}?user.fields=public_metrics,profile_image_url`)).data;
    if (!u) throw new ProviderError('invalid', 'No account has that username.');
    const m = u.public_metrics;
    return {
      id: u.id,
      name: u.name,
      avatar: u.profile_image_url,
      url: `https://x.com/${u.username}`,
      metrics: { followers: num(m.followers_count), following: num(m.following_count), posts: num(m.tweet_count) },
      posts: await xposts(c, u.id, u.username, false),
    };
  },
};

// ---------------------------------------------------------------- Pinterest
const PI = 'https://api.pinterest.com/v5';
const pi = (c: { env: Env; creds: any }, p: string, o: any = {}) => json(c.env, `${PI}/${p}`, { ...o, token: c.creds.access });
export const pinterest: Provider = {
  oauth: {
    url: 'https://www.pinterest.com/oauth/',
    token: `${PI}/oauth/token`,
    basic: true,
    sep: ',',
    scopes: ['user_accounts:read', 'boards:read', 'pins:read', 'pins:write'],
    async profiles(env, t) {
      const c = { env, creds: { access: t.access_token } },
        u = await pi(c, 'user_account'),
        b = await pi(c, 'boards?page_size=100');
      return [
        {
          remoteId: u.username,
          name: u.business_name || u.username,
          username: u.username,
          avatar: u.profile_image,
          type: u.account_type,
          creds: tok(t),
          expiresAt: later(t.expires_in),
          meta: { boards: b.items.map((i: any) => ({ id: i.id, name: i.name })) },
        },
      ];
    },
  },
  refresh: std(`${PI}/oauth/token`, true),
  async publish(c) {
    const url = await c.url(c.media[0]);
    await c.commit();
    const r = await pi(c, 'pins', {
      body: {
        board_id: c.options.board,
        title: c.options.title || undefined,
        description: c.text,
        link: c.options.link || undefined,
        alt_text: c.media[0].alt || undefined,
        media_source: { source_type: 'image_url', url },
      },
    });
    return { done: { id: r.id, url: `https://www.pinterest.com/pin/${r.id}/` } };
  },
  async metrics(c) {
    const u = await pi(c, 'user_account');
    return { followers: num(u.follower_count), following: num(u.following_count), posts: num(u.pin_count), views: num(u.monthly_views) };
  },
  async posts(c) {
    return ((await pi(c, 'pins?page_size=50&pin_metrics=true')).items ?? []).map((p: any) => {
      const m = p.pin_metrics?.lifetime_metrics ?? p.pin_metrics?.all_time;
      return {
        id: p.id,
        text: p.title || p.description || '',
        url: `https://www.pinterest.com/pin/${p.id}/`,
        format: p.media?.media_type === 'video' ? 'video' : 'image',
        thumb: p.media?.images?.['400x300']?.url,
        at: Date.parse(p.created_at),
        impressions: num(m?.impression),
        saves: num(m?.save),
        comments: num(m?.comment),
        likes: num(m?.reaction),
      };
    });
  },
};

// ---------------------------------------------------------------- Google Business Profile
export const gbp: Provider = {
  oauth: {
    url: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: GTOKEN,
    pkce: true,
    params: { access_type: 'offline', prompt: 'consent' },
    scopes: ['https://www.googleapis.com/auth/business.manage'],
    async profiles(env, t) {
      const token = t.access_token,
        out: Profile[] = [];
      for (const a of (await json(env, 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts', { token })).accounts ?? [])
        for (const l of (
          await json(env, `https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?readMask=name,title&pageSize=100`, {
            token,
          })
        ).locations ?? [])
          out.push({ remoteId: `${a.name}/${l.name}`, name: l.title, type: 'Location', creds: tok(t), expiresAt: later(t.expires_in) });
      return out;
    },
  },
  refresh: std(GTOKEN),
  async publish(c) {
    const media = c.media.length ? [{ mediaFormat: 'PHOTO', sourceUrl: await c.url(c.media[0]) }] : undefined;
    await c.commit();
    const r = await json(c.env, `https://mybusiness.googleapis.com/v4/${c.account.remote_id}/localPosts`, {
      token: c.creds.access,
      body: {
        languageCode: 'en',
        summary: c.text,
        topicType: 'STANDARD',
        media,
        callToAction: c.options.cta ? { actionType: c.options.cta, url: c.options.link } : undefined,
      },
    });
    return { done: { id: r.name, url: r.searchUrl } };
  },
  async inbox(c) {
    const r = await json(c.env, `https://mybusiness.googleapis.com/v4/${c.account.remote_id}/reviews?pageSize=50`, {
      token: c.creds.access,
    });
    return (r.reviews ?? []).map((v: any) => ({
      id: v.reviewId,
      thread: v.reviewId,
      kind: 'review',
      author: v.reviewer?.displayName ?? 'Customer',
      avatar: v.reviewer?.profilePhotoUrl,
      text: `${v.starRating} star${v.starRating === 'ONE' ? '' : 's'}${v.comment ? ': ' + v.comment : ''}`,
      at: Date.parse(v.updateTime),
      ref: { id: v.reviewId },
    }));
  },
  async reply(c, ref, text) {
    await json(c.env, `https://mybusiness.googleapis.com/v4/${c.account.remote_id}/reviews/${ref.id}/reply`, {
      method: 'PUT',
      token: c.creds.access,
      body: { comment: text },
    });
    return { id: ref.id + ':reply' };
  },
};

// ---------------------------------------------------------------- Twitch
const TW = 'https://api.twitch.tv/helix';
const tw = (c: { env: Env; creds: any }, p: string) =>
  json(c.env, `${TW}/${p}`, { token: c.creds.access, headers: { 'client-id': c.creds.client } });
const twv = async (c: any, uid: string): Promise<RemotePost[]> =>
  ((await tw(c, `videos?user_id=${uid}&first=50`)).data ?? []).map((v: any) => ({
    id: v.id,
    text: v.title,
    url: v.url,
    format: 'video',
    thumb: v.thumbnail_url?.replace('%{width}', '320').replace('%{height}', '180'),
    at: Date.parse(v.created_at),
    views: num(v.view_count),
  }));
export const twitch: Provider = {
  oauth: {
    url: 'https://id.twitch.tv/oauth2/authorize',
    token: 'https://id.twitch.tv/oauth2/token',
    scopes: ['moderator:read:followers'],
    async profiles(env, t, app) {
      const creds = { ...tok(t), client: app.clientId },
        u = (await tw({ env, creds }, 'users')).data[0];
      return [
        {
          remoteId: u.id,
          name: u.display_name,
          username: u.login,
          avatar: u.profile_image_url,
          type: u.broadcaster_type || 'Channel',
          creds,
          expiresAt: later(t.expires_in),
        },
      ];
    },
  },
  refresh: std('https://id.twitch.tv/oauth2/token'),
  async metrics(c): Promise<Metrics> {
    return { followers: num((await tw(c, `channels/followers?broadcaster_id=${c.account.remote_id}`)).total) };
  },
  posts: (c) => twv(c, c.account.remote_id),
  competitorNeedsAccount: true,
  async competitor(_e, handle, c) {
    const h = handle.replace(/^@/, '').replace(/^https?:\/\/(www\.)?twitch\.tv\//, '');
    const u = (await tw(c!, 'users?' + qs({ login: h }))).data?.[0];
    if (!u) throw new ProviderError('invalid', 'No channel has that name.');
    return {
      id: u.id,
      name: u.display_name,
      avatar: u.profile_image_url,
      url: `https://www.twitch.tv/${u.login}`,
      metrics: { followers: num((await tw(c!, `channels/followers?broadcaster_id=${u.id}`)).total) },
      posts: await twv(c, u.id),
    };
  },
};
