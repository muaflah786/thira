import { Env, J, all, marks, one } from './lib';
import { addDays, dayKey, utcToZoned, zonedToUtc } from '../shared/time';
import { PLATFORMS } from '../shared/platforms';
export interface Range {
  from: string;
  to: string;
  accounts?: string[] | null;
}
const METRICS = ['likes', 'comments', 'shares', 'saves', 'views', 'reach', 'impressions'] as const;
/** null when no post reported the metric, so the UI can say "not available" instead of 0. */
const total = (rows: any[], k: string): number | null => {
  const v = rows.map((r) => r[k]).filter((x) => x !== null && x !== undefined);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
};
export const interactions = (r: any): number | null =>
  r.likes === null && r.comments === null && r.shares === null && (r.saves ?? null) === null
    ? null
    : (r.likes ?? 0) + (r.comments ?? 0) + (r.shares ?? 0) + (r.saves ?? 0);
const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
export const pct = (a: number | null, b: number | null) =>
  a === null || b === null || b === 0 ? null : Math.round(((a - b) / b) * 1000) / 10;

/** Today's date where the workspace is, not in UTC. */
export const today = async (env: Env, ws: string) =>
  dayKey(Date.now(), (await one(env, 'SELECT timezone FROM workspaces WHERE id=?', ws))?.timezone);
export async function analytics(env: Env, ws: string, r: Range) {
  const tz = (await one(env, 'SELECT timezone FROM workspaces WHERE id=?', ws))!.timezone,
    days = Math.min(400, Math.round((Date.parse(r.to) - Date.parse(r.from)) / 864e5) + 1),
    pf = addDays(r.from, -days);
  let acc = await all(env, 'SELECT id,platform,name,username,avatar_url,status,last_sync_at FROM accounts WHERE workspace_id=?', ws);
  if (r.accounts) acc = acc.filter((a) => r.accounts!.includes(a.id));
  const ids = acc.map((a) => a.id),
    inA = ids.length ? marks(ids) : "''",
    t0 = zonedToUtc(pf + 'T00:00', tz),
    t1 = zonedToUtc(r.from + 'T00:00', tz),
    t2 = zonedToUtc(addDays(r.to, 1) + 'T00:00', tz);
  const rows = (
    await all(
      env,
      `SELECT account_id,remote_id,text,url,format,thumb,published_at,${METRICS.join(',')},watch_seconds FROM remote_posts WHERE workspace_id=? AND published_at>=? AND published_at<? AND account_id IN (${inA}) ORDER BY published_at DESC LIMIT 4000`,
      ws,
      t0,
      t2,
      ...ids,
    )
  ).map((p) => ({ ...p, platform: acc.find((a) => a.id === p.account_id)!.platform, interactions: interactions(p) }));
  const cur = rows.filter((p) => p.published_at >= t1),
    prev = rows.filter((p) => p.published_at < t1);
  const am = await all(
    env,
    `SELECT * FROM account_metrics WHERE account_id IN (${inA}) AND day>=? AND day<=? ORDER BY day`,
    ...ids,
    addDays(pf, -30),
    r.to,
  );
  const list = Array.from({ length: days }, (_, i) => addDays(r.from, i));
  const at = (id: string, day: string, k: string) => {
    const l = am.filter((m) => m.account_id === id && m.day <= day && m[k] !== null);
    return l.length ? (l[l.length - 1][k] as number) : null;
  };
  const firstIn = (id: string, k: string) =>
    at(id, r.from, k) ?? am.find((m) => m.account_id === id && m.day >= r.from && m[k] !== null)?.[k] ?? null;
  const accounts = acc.map((a) => {
    const p = cur.filter((x) => x.account_id === a.id),
      f = at(a.id, r.to, 'followers'),
      f0 = firstIn(a.id, 'followers'),
      inter = total(p, 'interactions'),
      inR = am.filter((m) => m.account_id === a.id && m.day >= r.from);
    return {
      ...a,
      followers: f,
      growth: f !== null && f0 !== null ? f - f0 : null,
      posts: p.length,
      interactions: inter,
      perPost: inter !== null ? Math.round((inter / p.filter((x) => x.interactions !== null).length) * 10) / 10 : null,
      rate: inter !== null && f && p.length ? Math.round((inter / p.length / f) * 10000) / 100 : null,
      ...Object.fromEntries(METRICS.map((k) => [k, total(p, k)])),
      profileVisits: total(inR, 'profile_visits'),
      linkClicks: total(inR, 'link_clicks'),
      profileReach: total(inR, 'reach'),
      series: list.map((d) =>
        am.some((m) => m.account_id === a.id && m.day <= d && m.followers !== null) ? at(a.id, d, 'followers') : null,
      ),
    };
  });
  const byDay = new Map<string, any[]>();
  for (const p of cur) {
    const d = dayKey(p.published_at, tz);
    byDay.set(d, [...(byDay.get(d) ?? []), p]);
  }
  const kpi = (k: string) => {
    const a = k === 'posts' ? cur.length : total(cur, k),
      b = k === 'posts' ? prev.length : total(prev, k);
    return {
      value: a,
      previous: prev.length || k === 'posts' ? b : null,
      change: pct(a, b),
      reporting: [...new Set(cur.filter((p) => k === 'posts' || p[k] !== null).map((p) => p.platform))],
    };
  };
  const group = (key: (p: any) => string) => {
    const m = new Map<string, any[]>();
    for (const p of cur) m.set(key(p), [...(m.get(key(p)) ?? []), p]);
    return [...m]
      .map(([k, p]) => ({
        key: k,
        posts: p.length,
        interactions: total(p, 'interactions'),
        views: total(p, 'views'),
        perPost: avg(p.filter((x) => x.interactions !== null).map((x) => x.interactions)),
      }))
      .sort((a, b) => (b.perPost ?? -1) - (a.perPost ?? -1));
  };
  const f = accounts.filter((a) => a.followers !== null),
    ranked = cur.filter((p) => p.interactions !== null).sort((a, b) => b.interactions! - a.interactions!),
    rated = accounts.filter((a) => a.rate !== null);
  return {
    range: { from: r.from, to: r.to, days, previousFrom: pf, timezone: tz },
    days: list,
    accounts,
    totals: {
      followers: f.length ? f.reduce((s, a) => s + a.followers!, 0) : null,
      growth: f.some((a) => a.growth !== null) ? f.reduce((s, a) => s + (a.growth ?? 0), 0) : null,
      engagementRate: rated.length ? Math.round(avg(rated.map((a) => a.rate!))! * 100) / 100 : null,
      posts: kpi('posts'),
      interactions: kpi('interactions'),
      ...Object.fromEntries(METRICS.map((k) => [k, kpi(k)])),
    } as any,
    daily: list.map((d) => ({
      day: d,
      posts: byDay.get(d)?.length ?? 0,
      interactions: byDay.has(d) ? total(byDay.get(d)!, 'interactions') : 0,
      views: byDay.has(d) ? total(byDay.get(d)!, 'views') : 0,
    })),
    byPlatform: group((p) => p.platform),
    byFormat: group((p) => p.format),
    top: ranked.slice(0, 10),
    worst: ranked.length > 5 ? ranked.slice(-5).reverse() : [],
    posts: cur.slice(0, 300),
  };
}
/** Average interactions per weekday and hour, from the workspace's own posts in the last 180 days. */
export async function bestTimes(env: Env, ws: string, accounts?: string[] | null) {
  const tz = (await one(env, 'SELECT timezone FROM workspaces WHERE id=?', ws))!.timezone;
  let rows = await all(
    env,
    'SELECT account_id,published_at,likes,comments,shares,saves FROM remote_posts WHERE workspace_id=? AND published_at>? ORDER BY published_at DESC LIMIT 1500',
    ws,
    Date.now() - 180 * 864e5,
  );
  if (accounts) rows = rows.filter((r) => accounts.includes(r.account_id));
  const per = new Map<string, number[]>();
  for (const r of rows) {
    const i = interactions(r);
    if (i !== null) per.set(r.account_id, [...(per.get(r.account_id) ?? []), i]);
  }
  // Each post is scored against its own account's average, so large accounts do not drown out small ones.
  const cells = new Map<string, number[]>();
  let n = 0;
  for (const r of rows) {
    const i = interactions(r),
      m = avg(per.get(r.account_id) ?? []);
    if (i === null || !m) continue;
    n++;
    const z = utcToZoned(r.published_at, tz),
      k = new Date(z.slice(0, 10) + 'T00:00Z').getUTCDay() + ':' + +z.slice(11, 13);
    cells.set(k, [...(cells.get(k) ?? []), i / m]);
  }
  const grid = [...cells]
    .map(([k, v]) => {
      const [d, h] = k.split(':').map(Number);
      return { weekday: d, hour: h, score: Math.round(((v.reduce((a, b) => a + b, 0) + 2) / (v.length + 2)) * 100) / 100, posts: v.length };
    })
    .sort((a, b) => b.score - a.score);
  return { timezone: tz, sample: n, enough: n >= 10, grid, best: n >= 10 ? grid.slice(0, 5) : [] };
}
export async function competitorData(env: Env, ws: string, cid?: string) {
  const c = await all(
    env,
    `SELECT * FROM competitors WHERE workspace_id=? ${cid ? 'AND id=?' : ''} ORDER BY group_name,name`,
    ws,
    ...(cid ? [cid] : []),
  );
  if (!c.length) return [];
  const ids = c.map((x) => x.id),
    since = Date.now() - 30 * 864e5;
  const m = await all(
      env,
      `SELECT * FROM competitor_metrics WHERE competitor_id IN (${marks(ids)}) AND day>=? ORDER BY day`,
      ...ids,
      dayKey(Date.now() - 90 * 864e5),
    ),
    p = await all(
      env,
      `SELECT * FROM competitor_posts WHERE competitor_id IN (${marks(ids)}) ORDER BY published_at DESC LIMIT 2000`,
      ...ids,
    );
  return c.map((x) => {
    const mm = m.filter((y) => y.competitor_id === x.id),
      pp = p.filter((y) => y.competitor_id === x.id).map((y) => ({ ...y, interactions: interactions({ ...y, saves: null }) })),
      rec = pp.filter((y) => y.published_at > since),
      last = mm[mm.length - 1],
      month = mm.find((y) => y.day >= dayKey(since)),
      it = rec.filter((y) => y.interactions !== null).map((y) => y.interactions!),
      a = avg(it),
      span = Math.min(30, Math.max(1, (Date.now() - Math.min(...rec.map((y) => y.published_at), Date.now())) / 864e5));
    const words = new Map<string, number>();
    for (const y of rec)
      for (const t of new Set<string>((y.text ?? '').match(/#[\p{L}\p{N}_]+/gu) ?? []))
        words.set(t.toLowerCase(), (words.get(t.toLowerCase()) ?? 0) + 1);
    const fm = new Map<string, number>();
    for (const y of rec) fm.set(y.format, (fm.get(y.format) ?? 0) + 1);
    return {
      ...x,
      followers: last?.followers ?? null,
      following: last?.following ?? null,
      postCount: last?.posts ?? null,
      growth:
        last && month && last.day !== month.day && last.followers !== null && month.followers !== null
          ? last.followers - month.followers
          : null,
      history: mm.map((y) => ({ day: y.day, followers: y.followers })),
      postsPerWeek: rec.length ? Math.round((rec.length / span) * 70) / 10 : 0,
      avgInteractions: a === null ? null : Math.round(a * 10) / 10,
      rate: a !== null && last?.followers ? Math.round((a / last.followers) * 10000) / 100 : null,
      hashtags: [...words].sort((q, w) => w[1] - q[1]).slice(0, 8),
      formats: [...fm].sort((q, w) => w[1] - q[1]),
      top: pp
        .filter((y) => y.interactions !== null)
        .sort((q, w) => w.interactions! - q.interactions!)
        .slice(0, 5),
    };
  });
}
const fmtN = (n: any) => (n === null || n === undefined ? 'not available' : typeof n === 'number' ? n.toLocaleString('en') : String(n));
const pname = (i: string) => PLATFORMS.find((p) => p.id === i)?.name ?? i;
/** Plain statements computed from stored data. The assistant may only rephrase these. */
export async function facts(env: Env, ws: string, accounts?: string[] | null, days = 30) {
  const to = await today(env, ws),
    a = await analytics(env, ws, { from: addDays(to, -days + 1), to, accounts }),
    b = await bestTimes(env, ws, accounts),
    out: string[] = [],
    D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    T = a.totals;
  if (!a.accounts.length) return { lines: ['No social accounts are connected, so there is no performance data.'], data: a, best: b };
  out.push(
    `Period: ${a.range.from} to ${a.range.to} (${days} days), compared with the ${days} days before.`,
    `Posts published: ${T.posts.value} (previous period ${fmtN(T.posts.previous)}).`,
    `Interactions: ${fmtN(T.interactions.value)}${T.interactions.change !== null ? ` (${T.interactions.change > 0 ? '+' : ''}${T.interactions.change}%)` : ''}.`,
  );
  for (const k of ['views', 'reach', 'impressions'])
    out.push(
      T[k].value === null
        ? `${k[0].toUpperCase() + k.slice(1)}: not available from the connected networks.`
        : `${k[0].toUpperCase() + k.slice(1)}: ${fmtN(T[k].value)} (reported by ${T[k].reporting.map(pname).join(', ')} only).`,
    );
  for (const x of a.accounts)
    out.push(
      `${x.name} on ${pname(x.platform)}: ${fmtN(x.followers)} followers, change ${x.growth === null ? 'not available yet' : (x.growth >= 0 ? '+' : '') + x.growth}, ${x.posts} posts, ${fmtN(x.perPost)} interactions per post.`,
    );
  const g = a.accounts
    .filter((x) => x.growth !== null && x.followers)
    .sort((p, q) => q.growth! / q.followers! - p.growth! / p.followers!)[0];
  if (g) out.push(`Fastest growing: ${g.name} on ${pname(g.platform)}.`);
  a.top
    .slice(0, 3)
    .forEach((p, i) =>
      out.push(
        `Top post ${i + 1}: “${p.text.slice(0, 90).replace(/\s+/g, ' ')}” on ${pname(p.platform)} with ${p.interactions} interactions.`,
      ),
    );
  for (const f of a.byFormat.filter((x) => x.perPost !== null))
    out.push(`Format ${f.key}: ${f.posts} posts, ${Math.round(f.perPost! * 10) / 10} interactions per post.`);
  out.push(
    b.enough
      ? `Best times (${b.timezone}), from ${b.sample} posts: ${b.best
          .slice(0, 3)
          .map((x) => `${D[x.weekday]} ${x.hour}:00`)
          .join(', ')}.`
      : `Best times: not enough data (${b.sample} posts; at least 10 are needed).`,
  );
  return { lines: out, data: a, best: b };
}
export { J };
