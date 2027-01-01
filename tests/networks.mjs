// Protocol doubles for ten networks. Each one checks what the real API documents as required, and refuses anything else.
// Used only by the automated tests.
export const BASES = {
  'https://masto.example': '/n/mastodon',
  'https://api.telegram.org': '/n/telegram',
  'https://rupload.facebook.com': '/n/rupload',
  'https://graph.threads.com': '/n/threads',
  'https://open.tiktokapis.com': '/n/tiktok',
  'https://www.linkedin.com': '/n/linkedin-auth',
  'https://api.linkedin.com': '/n/linkedin',
  'https://api.x.com': '/n/x',
  'https://api.pinterest.com': '/n/pinterest',
  'https://mybusinessaccountmanagement.googleapis.com': '/n/gbp',
  'https://mybusinessbusinessinformation.googleapis.com': '/n/gbp',
  'https://mybusiness.googleapis.com': '/n/gbp',
  'https://id.twitch.tv': '/n/twitch-auth',
  'https://api.twitch.tv': '/n/twitch',
};
export const freshNetworks = () => ({ calls: [], uploads: {}, polls: {}, keys: {}, n: 0, expiresIn: 7200, revoked: [], refreshed: [] });
const WHEN = '2026-12-20T10:00:00.000Z';
/** Returns [status, body, headers], or null when the path is not one of ours. */
export async function networks({ q, u, p, buf, N, port }) {
  const facebook = /^\/graph\/v\d+\.\d\/(me\/accounts|fb1|fbp|fbr|fbv|fbk)/.exec(p);
  const m = /^\/n\/([\w-]+)(\/.*)$/.exec(p);
  if (!m && !facebook) return null;
  const net = m ? m[1] : 'facebook',
    path = m ? m[2] : p.replace(/^\/graph\/v\d+\.\d/, ''),
    type = q.headers['content-type'] ?? '',
    auth = q.headers.authorization ?? '',
    here = `http://127.0.0.1:${port}/n/${net}`;
  let data = {},
    files = [];
  if (/json/.test(type)) data = JSON.parse(buf.toString() || '{}');
  else if (/urlencoded/.test(type)) data = Object.fromEntries(new URLSearchParams(buf.toString()));
  else if (/multipart/.test(type))
    for (const [k, v] of await new Response(buf, { headers: { 'content-type': type } }).formData())
      if (typeof v === 'string') data[k] = v;
      else files.push({ field: k, name: v.name, type: v.type, size: v.size });
  N.calls.push({ net, method: q.method, path, query: Object.fromEntries(u.searchParams), data, files, headers: q.headers });
  const post = q.method === 'POST',
    bad = (why, s = 400) => [s, { error: { message: why }, message: why }],
    bearer = auth === `Bearer ${net}-token`,
    next = () => ++N.n;
  /** The network downloads the file itself, as the real ones do. */
  const fetched = async (url) => {
    const r = await fetch(url);
    return r.ok && /^(image|video)\//.test(r.headers.get('content-type')) && (await r.arrayBuffer()).byteLength > 0;
  };
  /** A standard OAuth token endpoint. */
  const tokens = (name, { basic = false, clientKey = 'client_id', list = false } = {}) => {
    if (!post || !/urlencoded/.test(type)) return bad('Token requests are form posts');
    if (basic ? auth !== 'Basic ' + btoa('cid:sec') : data[clientKey] !== 'cid' || data.client_secret !== 'sec')
      return [401, { error: 'invalid_client', error_description: 'Client authentication failed' }];
    if (data.grant_type === 'authorization_code' && (data.code !== 'good' || !data.redirect_uri?.endsWith('/api/oauth/callback')))
      return [400, { error: 'invalid_grant', error_description: 'Bad code' }];
    if (data.grant_type === 'refresh_token') {
      if (data.refresh_token !== name + '-refresh' || N.revoked.includes(name))
        return [400, { error: 'invalid_grant', error_description: 'Refresh token revoked' }];
      N.refreshed.push(name);
      N.expiresIn = 7200;
    }
    return [
      200,
      { access_token: name + '-token', refresh_token: name + '-refresh', expires_in: N.expiresIn, scope: list ? ['a', 'b'] : 'a b' },
    ];
  };
  const unauthorised = [401, { message: 'Invalid access token' }];

  if (net === 'mastodon') {
    const person = { id: '7', username: 'asha', acct: 'asha', display_name: 'Asha M', url: 'https://masto.example/@asha', bot: false };
    const counts = { followers_count: 31, following_count: 4, statuses_count: 9 };
    const status = { id: '900', content: '<p>Hello &amp; <b>welcome</b></p>', url: 'https://masto.example/@asha/900', created_at: WHEN };
    const post1 = { ...status, favourites_count: 5, replies_count: 2, reblogs_count: 1, media_attachments: [], account: person };
    if (path === '/api/v1/accounts/lookup') return [200, { ...person, ...counts }];
    if (/^\/api\/v1\/accounts\/7\/statuses/.test(path)) return [200, [post1]];
    if (!bearer) return unauthorised;
    if (path.endsWith('verify_credentials')) return [200, { ...person, ...counts }];
    if (path === '/api/v2/media' && post) {
      if (files[0]?.field !== 'file' || !files[0].size) return bad('file is required', 422);
      return [202, { id: 'mm' + next(), url: null }];
    }
    const md = /^\/api\/v1\/media\/(mm\d+)$/.exec(path);
    if (md) {
      N.polls[md[1]] = (N.polls[md[1]] ?? 0) + 1;
      return N.polls[md[1]] > 1 ? [200, { id: md[1], url: 'https://masto.example/m.jpg' }] : [206, { id: md[1], url: null }];
    }
    if (path === '/api/v1/statuses' && post) {
      const key = q.headers['idempotency-key'];
      if (!data.status) return bad('Text can’t be blank', 422);
      if (data.media_ids?.some((i) => !(N.polls[i] > 1))) return bad('Cannot attach files that have not finished processing', 422);
      const id = (key && N.keys[key]) || 'st' + next();
      if (key) N.keys[key] = id;
      return [200, { id, url: 'https://masto.example/@asha/' + id }];
    }
    if (path === '/api/v1/notifications')
      return [
        200,
        [
          {
            id: '1',
            type: 'mention',
            created_at: WHEN,
            account: { ...person, username: 'fan', acct: 'fan@other.example', display_name: 'Fan' },
            status: { ...status, id: '901', visibility: 'unlisted', in_reply_to_id: '900' },
          },
        ],
      ];
  }

  if (net === 'telegram') {
    const t = /^\/bot123456:ABCDEFGHIJKLMNOPQRSTUV\/(\w+)$/.exec(path);
    if (!t) return [401, { ok: false, error_code: 401, description: 'Unauthorized' }];
    const ok = (result) => [200, { ok: true, result }];
    const msg = () => ({ message_id: 40 + next(), chat: { id: -1001, username: 'treks' } });
    if (t[1] === 'getMe') return ok({ id: 5, is_bot: true });
    if (t[1] === 'getChat')
      return data.chat_id === '@treks'
        ? ok({ id: -1001, title: 'Treks', username: 'treks', type: 'channel' })
        : [400, { ok: false, description: 'Bad Request: chat not found' }];
    if (t[1] === 'getChatMember') return ok({ status: 'administrator', can_post_messages: true });
    if (t[1] === 'getChatMemberCount') return ok(77);
    if (t[1] === 'sendMessage')
      return data.chat_id === -1001 && data.text ? ok(msg()) : [400, { ok: false, description: 'Bad Request: message text is empty' }];
    if (t[1] === 'sendPhoto')
      return data.chat_id === '-1001' && files[0]?.field === 'photo'
        ? ok(msg())
        : [400, { ok: false, description: 'Bad Request: there is no photo in the request' }];
    if (t[1] === 'sendMediaGroup') {
      const list = JSON.parse(data.media ?? '[]');
      if (list.length < 2 || list.some((i) => !files.some((f) => 'attach://' + f.field === i.media)))
        return [400, { ok: false, description: 'Bad Request: wrong file' }];
      return ok(list.map(msg));
    }
  }

  if (net === 'rupload') {
    if (auth !== 'OAuth facebook-token') return unauthorised;
    return (await fetched(q.headers.file_url)) ? [200, { success: true }] : bad('file_url could not be downloaded');
  }
  if (net === 'facebook') {
    if (path === '/me/accounts')
      return [200, { data: [{ id: 'fb1', name: 'Trek Page', username: 'trekpage', access_token: 'facebook-token', category: 'Travel' }] }];
    if (!bearer) return [401, { error: { message: 'Invalid OAuth access token', code: 190 } }];
    if (path === '/fb1/photos' && post) {
      if (!(await fetched(data.url))) return bad('The image could not be downloaded');
      const id = 'fbphoto' + next();
      return [200, data.published === 'false' ? { id } : { id, post_id: 'fbp' + N.n }];
    }
    if (path === '/fb1/videos' && post) return (await fetched(data.file_url)) ? [200, { id: 'fbv' + next() }] : bad('No video');
    if (path === '/fb1/video_reels' && post) {
      if (data.upload_phase === 'start') return [200, { video_id: 'fbr' + next(), upload_url: 'https://rupload.facebook.com/x' }];
      return data.upload_phase === 'finish' && data.video_state === 'PUBLISHED' ? [200, { success: true }] : bad('Wrong phase');
    }
    if (path === '/fb1/feed' && post) return data.message || data.attached_media ? [200, { id: 'fbp' + next() }] : bad('Empty post');
    if (/\/comments$/.test(path) && post) return [200, { id: 'fbc' + next() }];
    if (path === '/fb1/insights')
      return [
        200,
        {
          data: [
            { name: 'page_views_total', values: [{ value: 3 }, { value: 8 }] },
            { name: 'page_impressions_unique', values: [{ value: 55 }] },
          ],
        },
      ];
    if (path === '/fb1/published_posts') {
      const comments = {
        summary: { total_count: 1 },
        data: [
          {
            id: 'fbk1',
            from: { id: '9', name: 'Ravi' },
            message: 'How much?',
            created_time: WHEN,
            permalink_url: 'https://facebook.com/c',
          },
        ],
      };
      return [
        200,
        {
          data: [
            {
              id: 'fbp0',
              message: 'Old post',
              permalink_url: 'https://facebook.com/p',
              created_time: WHEN,
              attachments: { data: [{ media_type: 'photo' }] },
              likes: { summary: { total_count: 4 } },
              comments,
            },
          ],
        },
      ];
    }
    if (path === '/fb1') return [200, { id: 'fb1', followers_count: 210 }];
  }

  if (net === 'threads') {
    if (path === '/oauth/access_token')
      return data.client_id === 'cid' && data.code === 'good' ? [200, { access_token: 'short', user_id: 1 }] : bad('Bad code');
    if (path === '/access_token')
      return u.searchParams.get('access_token') === 'short' && u.searchParams.get('client_secret') === 'sec'
        ? [200, { access_token: 'threads-token', expires_in: 5184000 }]
        : bad('Bad token');
    if (path === '/refresh_access_token') {
      N.refreshed.push(net);
      return [200, { access_token: 'threads-token', expires_in: 5184000 }];
    }
    if (!bearer) return [401, { error: { message: 'Invalid token', code: 190 } }];
    if (path === '/v1.0/me') return [200, { id: 'th1', username: 'asha.threads', name: 'Asha' }];
    if (path === '/v1.0/th1/threads' && post) {
      const url = data.image_url ?? data.video_url;
      if (!['TEXT', 'IMAGE', 'VIDEO', 'CAROUSEL'].includes(data.media_type)) return bad('media_type is required');
      if (url && !(await fetched(url))) return bad('The media could not be downloaded');
      if (data.media_type === 'CAROUSEL' && data.children.split(',').some((c) => !(N.polls[c] > 1))) return bad('A child is not ready');
      const id = 'tc' + next();
      N.polls[id] = 0;
      return [200, { id }];
    }
    if (path === '/v1.0/th1/threads_publish' && post)
      return N.polls[data.creation_id] > 1 ? [200, { id: 'tp' + next() }] : bad('The container is not ready');
    const c = /^\/v1\.0\/(tc\d+)$/.exec(path);
    if (c) return [200, { id: c[1], status: ++N.polls[c[1]] > 1 ? 'FINISHED' : 'IN_PROGRESS' }];
    if (/^\/v1\.0\/tp\d+$/.test(path)) return [200, { permalink: 'https://www.threads.com/@asha.threads/post/' + path.split('/').pop() }];
    if (path === '/v1.0/th1/threads')
      return [
        200,
        { data: [{ id: 'tpold', text: 'Old thread', permalink: 'https://threads.com/p', media_type: 'TEXT_POST', timestamp: WHEN }] },
      ];
    if (path === '/v1.0/th1/threads_insights')
      return [
        200,
        {
          data: [
            { name: 'views', values: [{ value: 12 }] },
            { name: 'followers_count', total_value: { value: 65 } },
          ],
        },
      ];
    if (path === '/v1.0/tpold/insights')
      return [
        200,
        {
          data: ['views:100', 'likes:6', 'replies:2', 'reposts:1', 'quotes:1'].map((x) => ({
            name: x.split(':')[0],
            values: [{ value: +x.split(':')[1] }],
          })),
        },
      ];
    if (path === '/v1.0/tpold/replies')
      return [
        200,
        {
          data: [
            { id: 'tr1', text: 'Nice view', username: 'fan', timestamp: WHEN, permalink: 'https://threads.com/r' },
            { id: 'tr2', text: 'Thanks', username: 'asha.threads', timestamp: WHEN },
          ],
        },
      ];
  }

  if (net === 'tiktok') {
    if (path === '/v2/oauth/token/') return tokens(net, { clientKey: 'client_key' });
    const up = /^\/up\/(\w+)$/.exec(path);
    if (up) {
      const s = N.uploads[up[1]],
        r = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(q.headers['content-range'] ?? '');
      if (q.method !== 'PUT' || !r || +r[1] !== s.got || +r[3] !== s.size || buf.length !== +r[2] - +r[1] + 1) return [416, {}];
      s.got += buf.length;
      s.parts++;
      return [s.got === s.size ? 201 : 206, {}];
    }
    if (!bearer) return [401, { error: { code: 'access_token_invalid', message: 'Invalid token' } }];
    const ok = (d) => [200, { data: d, error: { code: 'ok', message: '' } }],
      no = (code, message) => [200, { data: {}, error: { code, message } }];
    if (path === '/v2/user/info/')
      return ok({
        user: { open_id: 'tt1', display_name: 'Asha TT', username: 'asha.tt', follower_count: 300, following_count: 2, video_count: 8 },
      });
    if (path.endsWith('creator_info/query/')) return ok({ privacy_level_options: ['SELF_ONLY'], max_video_post_duration_sec: 600 });
    if (path.endsWith('video/init/')) {
      const s = data.source_info,
        MB = 1048576;
      if (data.post_info?.privacy_level !== 'SELF_ONLY') return no('unaudited_client_can_only_post_to_private_accounts', 'Not audited');
      if (s.total_chunk_count !== Math.max(1, Math.floor(s.video_size / s.chunk_size)))
        return no('invalid_params', 'Wrong total_chunk_count');
      if (s.video_size > 64 * MB && (s.chunk_size < 5 * MB || s.chunk_size > 64 * MB)) return no('invalid_params', 'Wrong chunk_size');
      const id = 'u' + next();
      N.uploads[id] = { size: s.video_size, got: 0, parts: 0, wanted: s.total_chunk_count };
      return ok({ publish_id: 'v_pub~' + id, upload_url: `${here}/up/${id}` });
    }
    if (path.endsWith('status/fetch/')) {
      const s = N.uploads[data.publish_id.split('~')[1]];
      if (s.got !== s.size || s.parts !== s.wanted) return no('invalid_params', 'The upload is incomplete');
      s.polls = (s.polls ?? 0) + 1;
      // The id is a 64-bit number, as in the real answer.
      if (s.polls < 2) return ok({ status: 'PROCESSING_UPLOAD' });
      return [200, '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7412345678901234567]},"error":{"code":"ok"}}'];
    }
    if (path === '/v2/video/list/')
      return ok({
        videos: [
          {
            id: '7400000000000000001',
            title: 'Old clip',
            share_url: 'https://tiktok.com/v',
            create_time: 1766000000,
            like_count: 9,
            comment_count: 1,
            share_count: 2,
            view_count: 500,
          },
        ],
      });
  }

  if (net === 'linkedin-auth') return tokens('linkedin');
  if (net === 'linkedin') {
    const up = /^\/up\/(\w+)$/.exec(path);
    if (up) {
      N.uploads[up[1]] = (N.uploads[up[1]] ?? 0) + buf.length;
      return [201, '', { etag: `"etag-${up[1]}-${N.uploads[up[1]]}"` }];
    }
    if (!bearer) return [401, { message: 'Invalid access token', status: 401 }];
    if (path === '/v2/userinfo') return [200, { sub: 'li1', name: 'Asha L' }];
    if (!/^20\d{4}$/.test(q.headers['linkedin-version'] ?? '')) return bad('A version must be present');
    if (q.headers['x-restli-protocol-version'] !== '2.0.0') return bad('Wrong protocol version');
    if (path === '/rest/images') return [200, { value: { uploadUrl: `${here}/up/i${next()}`, image: 'urn:li:image:' + N.n } }];
    if (path === '/rest/videos' && u.searchParams.get('action') === 'initializeUpload') {
      const size = data.initializeUploadRequest.fileSizeBytes,
        part = 4194304,
        id = 'v' + next();
      const uploadInstructions = Array.from({ length: Math.ceil(size / part) }, (_, i) => ({
        uploadUrl: `${here}/up/${id}`,
        firstByte: i * part,
        lastByte: Math.min(size, (i + 1) * part) - 1,
      }));
      N.uploads.video = { id, size, parts: uploadInstructions.length };
      return [200, { value: { video: 'urn:li:video:' + id, uploadToken: '', uploadInstructions } }];
    }
    if (path === '/rest/videos') {
      const v = N.uploads.video,
        ids = data.finalizeUploadRequest.uploadedPartIds;
      return N.uploads[v.id] === v.size && ids.length === v.parts && ids.every(Boolean) ? [200, ''] : bad('The upload is incomplete');
    }
    if (path.startsWith('/rest/videos/')) return [200, { status: (N.polls.li = (N.polls.li ?? 0) + 1) > 1 ? 'AVAILABLE' : 'PROCESSING' }];
    if (path === '/rest/posts' && post) {
      if (data.author !== 'urn:li:person:li1' || data.lifecycleState !== 'PUBLISHED' || !data.distribution)
        return bad('Required field missing', 422);
      return [201, '', { 'x-restli-id': 'urn:li:share:' + next() }];
    }
  }

  if (net === 'x') {
    if (path === '/2/oauth2/token') return tokens(net, { basic: true });
    if (!bearer) return unauthorised;
    const user = {
      id: 'x1',
      name: 'Asha X',
      username: 'asha_x',
      public_metrics: { followers_count: 18, following_count: 3, tweet_count: 44 },
    };
    if (path === '/2/users/me') return [200, { data: user }];
    if (path === '/2/users/by/username/rival') return [200, { data: { ...user, id: 'x2', username: 'rival', name: 'Rival' } }];
    if (path === '/2/media/upload/initialize') {
      if (!data.media_type || !data.total_bytes || !data.media_category) return bad('Required field missing');
      const id = 'xm' + next();
      N.uploads[id] = { size: data.total_bytes, got: 0, seg: 0 };
      return [200, { data: { id } }];
    }
    const md = /^\/2\/media\/upload\/(xm\d+)\/(append|finalize)$/.exec(path);
    if (md) {
      const s = N.uploads[md[1]];
      if (md[2] === 'append') {
        if (data.segment_index !== String(s.seg) || !files[0]?.size || files[0].size > 5 * 1048576) return bad('Wrong segment');
        s.got += files[0].size;
        s.seg++;
        return [204, ''];
      }
      return s.got === s.size ? [200, { data: { id: md[1] } }] : bad('The upload is incomplete');
    }
    if (path === '/2/media/metadata') return [200, { data: {} }];
    if (path === '/2/media/upload')
      return [
        200,
        { data: { processing_info: { state: (N.polls.x = (N.polls.x ?? 0) + 1) > 1 ? 'succeeded' : 'in_progress', check_after_secs: 1 } } },
      ];
    if (path === '/2/tweets' && post)
      return data.text || data.media ? [201, { data: { id: 'tw' + next(), text: data.text } }] : bad('Empty post');
    if (/^\/2\/users\/x\d\/tweets$/.test(path))
      return [
        200,
        {
          data: [
            {
              id: 'twold',
              text: 'Old post',
              created_at: WHEN,
              public_metrics: { like_count: 7, reply_count: 1, retweet_count: 2, quote_count: 1, bookmark_count: 3, impression_count: 640 },
            },
          ],
        },
      ];
    if (path === '/2/users/x1/mentions')
      return [
        200,
        {
          data: [{ id: 'twm', text: '@asha_x hello', author_id: 'x9', created_at: WHEN }],
          includes: { users: [{ id: 'x9', name: 'Fan X', username: 'fanx' }] },
        },
      ];
  }

  if (net === 'pinterest') {
    if (path === '/v5/oauth/token') return tokens(net, { basic: true });
    if (!bearer) return [401, { code: 2, message: 'Authentication failed.' }];
    if (path === '/v5/user_account')
      return [
        200,
        { username: 'ashapins', account_type: 'BUSINESS', follower_count: 90, following_count: 1, pin_count: 12, monthly_views: 3000 },
      ];
    if (path === '/v5/boards') return [200, { items: [{ id: 'b1', name: 'Treks' }] }];
    if (path === '/v5/pins' && post) {
      if (data.board_id !== 'b1') return [404, { code: 40, message: 'Board not found.' }];
      if (data.media_source?.source_type !== 'image_url' || !(await fetched(data.media_source.url))) return bad('Bad image');
      return [201, { id: 'pin' + next() }];
    }
    if (path === '/v5/pins')
      return [
        200,
        {
          items: [
            {
              id: 'pinold',
              title: 'Old pin',
              created_at: '2026-12-20T10:00:00',
              media: { media_type: 'image' },
              pin_metrics: { lifetime_metrics: { impression: 70, save: 4, comment: 0, reaction: 5 } },
            },
          ],
        },
      ];
  }

  if (net === 'gbp') {
    if (!/^Bearer g\d+$/.test(auth)) return unauthorised;
    if (path === '/v1/accounts') return [200, { accounts: [{ name: 'accounts/1' }] }];
    if (path === '/v1/accounts/1/locations')
      return u.searchParams.get('readMask')
        ? [200, { locations: [{ name: 'locations/5', title: 'Trek Shop' }] }]
        : bad('readMask is required');
    if (path === '/v4/accounts/1/locations/5/localPosts' && post) {
      if (!data.summary || !data.topicType || (data.media && !(await fetched(data.media[0].sourceUrl)))) return bad('Bad post');
      return [200, { name: 'accounts/1/locations/5/localPosts/' + next(), searchUrl: 'https://local.google.com/place?id=1' }];
    }
    if (path === '/v4/accounts/1/locations/5/reviews')
      return [
        200,
        {
          reviews: [{ reviewId: 'rv1', reviewer: { displayName: 'Meera' }, starRating: 'FIVE', comment: 'Great guides', updateTime: WHEN }],
        },
      ];
    if (path === '/v4/accounts/1/locations/5/reviews/rv1/reply')
      return q.method === 'PUT' && data.comment ? [200, { comment: data.comment }] : bad('Bad reply');
  }

  if (net === 'twitch-auth') return tokens('twitch', { list: true });
  if (net === 'twitch') {
    if (!bearer || q.headers['client-id'] !== 'cid') return [401, { status: 401, message: 'Client ID and OAuth token do not match' }];
    const login = u.searchParams.get('login');
    if (path === '/helix/users')
      return [
        200,
        {
          data: [
            login
              ? { id: 'tv2', login, display_name: 'Rival TV' }
              : { id: 'tv1', login: 'ashatv', display_name: 'Asha TV', broadcaster_type: 'affiliate' },
          ],
        },
      ];
    if (path === '/helix/channels/followers') return [200, { total: 1234, data: [] }];
    if (path === '/helix/videos')
      return [
        200,
        {
          data: [
            {
              id: 'vod1',
              title: 'Night trek',
              url: 'https://twitch.tv/videos/1',
              created_at: WHEN,
              view_count: 88,
              thumbnail_url: 'https://x/%{width}x%{height}.jpg',
            },
          ],
        },
      ];
  }
  return [404, { message: `No route for ${net} ${q.method} ${path}` }];
}
