import { DurableObject } from 'cloudflare:workers';
import { app } from './routes/app';
import { Env, hmac, now, one, safeEqual, insert } from './lib';
import { tick } from './engine';
import { readMedia } from './media-store';
import { sessionUser } from './auth';
import { bioPage, follow } from './routes/public';
export { Engine } from './engine';
export { MediaStore } from './media-store';
/** The API runs inside Durable Objects: the free plan gives them 30 s of CPU per request instead of 10 ms. */
export class Api extends DurableObject<Env> {
  async fetch(req: Request) {
    return app.fetch(req, this.env);
  }
}
const SEC: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000',
};
const secure = (r: Response) => {
  const o = new Response(r.body, r);
  for (const k in SEC) o.headers.set(k, SEC[k]);
  return o;
};
let learned = false;
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const u = new URL(req.url),
      p = u.pathname;
    if (!learned && !env.APP_URL) {
      learned = true;
      if (!(await one(env, "SELECT 1 x FROM rate_limits WHERE k LIKE 'base:%'")))
        await insert(env, 'rate_limits', { k: 'base:' + u.origin, window: 0, n: 0 }, 'ON CONFLICT DO NOTHING');
    }
    if (p.startsWith('/m/')) return secure(await media(env, req, p.slice(3)));
    if (p.startsWith('/b/')) return secure(await bioPage(env, u));
    if (p.startsWith('/l/')) return secure(await follow(env, p.slice(3)));
    if (p.startsWith('/api/') || p === '/mcp' || p.startsWith('/hooks/')) {
      const h = (req.headers.get('cookie') ?? req.headers.get('authorization') ?? req.headers.get('cf-connecting-ip') ?? '').slice(-6);
      let n = 0;
      for (const c of h) n = (n * 31 + c.charCodeAt(0)) >>> 0;
      return secure(await env.API.get(env.API.idFromName('api-' + (n % 4))).fetch(req as any));
    }
    return env.ASSETS.fetch(req as any) as any;
  },
  async scheduled(_c: ScheduledController, env: Env) {
    await tick(env);
  },
};
/** Serves a file to signed-in members, or to anyone holding a signed, expiring address (used by the social networks). */
async function media(env: Env, req: Request, mid: string): Promise<Response> {
  const u = new URL(req.url),
    e = Number(u.searchParams.get('e')),
    s = u.searchParams.get('s') ?? '';
  const m = await one(env, "SELECT id,workspace_id,mime,size,name FROM media WHERE id=? AND status='ready'", mid),
    no = new Response('Not found', { status: 404 });
  if (!m) return no;
  if (!(e > now() && safeEqual(s, await hmac(env, `media:${mid}:${e}`)))) {
    const usr = await sessionUser(env, req);
    if (!usr || !(await one(env, 'SELECT 1 x FROM members WHERE workspace_id=? AND user_id=?', m.workspace_id, usr.id))) return no;
  }
  let a = 0,
    b = m.size - 1,
    status = 200;
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');
  if (r && (r[1] || r[2])) {
    if (r[1]) {
      a = +r[1];
      if (r[2]) b = Math.min(b, +r[2]);
    } else a = Math.max(0, m.size - +r[2]);
    if (a > b) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${m.size}` } });
    status = 206;
  }
  const h: Record<string, string> = {
    'content-type': m.mime,
    'content-length': String(b - a + 1),
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=86400',
    'content-security-policy': "default-src 'none'; sandbox",
    ...(status === 206 ? { 'content-range': `bytes ${a}-${b}/${m.size}` } : {}),
    ...(u.searchParams.get('dl') ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(m.name)}` } : {}),
  };
  return new Response(req.method === 'HEAD' ? null : await readMedia(env, mid, a, b), { status, headers: h });
}
