import { Env, J, mediaUrl, now, one, run } from '../lib';
import { dayKey } from '../../shared/time';
const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const THEMES: Record<string, { bg: string; ink: string; btn: string; btnInk: string }> = {
  tide: { bg: '#0d3b3a', ink: '#eef6f3', btn: '#f4c04e', btnInk: '#1d2a26' },
  paper: { bg: '#f3f5f1', ink: '#17211e', btn: '#17211e', btnInk: '#ffffff' },
  clay: { bg: '#a63c22', ink: '#fff4ee', btn: '#fff4ee', btnInk: '#7a2814' },
  night: { bg: '#14171d', ink: '#f1f3f7', btn: '#2b3140', btnInk: '#f1f3f7' },
  leaf: { bg: '#dfeccf', ink: '#1e3312', btn: '#2f5a1c', btnInk: '#ffffff' },
};
const hit = (env: Env, s: string, item: string) =>
  run(env, 'INSERT INTO hits(subject_id,item,day,n) VALUES(?,?,?,1) ON CONFLICT DO UPDATE SET n=n+1', s, item, dayKey(now()));
const gone = (m: string) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${m}</title><body style="font:16px system-ui;display:grid;place-items:center;height:90vh">${m}`,
    { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );
/** Public link page. No cookies and no visitor identifiers: only daily totals are stored. */
export async function bioPage(env: Env, u: URL) {
  const [, , slug, go, lid] = u.pathname.split('/'),
    p = await one(env, 'SELECT * FROM bio_pages WHERE slug=? AND published=1', slug);
  if (!p) return gone('This page is not available.');
  const links = J(p.links, [] as any[]).filter((l) => l.on !== false);
  if (go === 'go') {
    const l = links.find((x) => x.id === lid);
    if (!l) return gone('This link is not available.');
    await hit(env, p.id, l.id);
    return Response.redirect(l.url, 302);
  }
  await hit(env, p.id, '');
  const t = THEMES[p.theme] ?? THEMES.tide,
    av = p.avatar_media ? await mediaUrl(env, u.origin, p.avatar_media, 864e5) : null;
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.title)}</title><meta name="description" content="${esc(p.bio)}"><meta property="og:title" content="${esc(p.title)}"><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;background:${t.bg};color:${t.ink};font:17px/1.5 system-ui,sans-serif;padding:56px 20px}main{max-width:460px;margin:auto;text-align:center}img{width:96px;height:96px;border-radius:50%;object-fit:cover}h1{font-size:28px;line-height:1.15;margin:16px 0 6px;letter-spacing:-.02em;overflow-wrap:anywhere}p{margin:0 0 28px;opacity:.85;white-space:pre-line}a{display:block;padding:15px 18px;margin:12px 0;border-radius:12px;background:${t.btn};color:${t.btnInk};text-decoration:none;font-weight:600;overflow-wrap:anywhere}a:focus-visible{outline:3px solid ${t.ink};outline-offset:3px}</style></head><body><main>${av ? `<img src="${esc(av)}" alt="">` : ''}<h1>${esc(p.title)}</h1><p>${esc(p.bio)}</p>${links.map((l) => `<a href="/b/${esc(slug)}/go/${esc(l.id)}" rel="noopener">${esc(l.label)}</a>`).join('')}</main></body></html>`,
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      },
    },
  );
}
export async function follow(env: Env, slug: string) {
  const l = await one(env, 'SELECT id,url FROM links WHERE slug=?', slug);
  if (!l) return gone('This link is not available.');
  await hit(env, l.id, '');
  return Response.redirect(l.url, 302);
}
