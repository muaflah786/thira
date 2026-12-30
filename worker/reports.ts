import { Actor, Env, J, all, bad, id, insert, need, now, one, marks } from './lib';
import { analytics, bestTimes, competitorData, facts, today } from './analytics';
import { addDays } from '../shared/time';
export const SECTIONS = ['summary', 'accounts', 'trend', 'platforms', 'formats', 'top', 'times', 'competitors', 'campaign'];
export interface ReportConfig {
  name: string;
  kind: string;
  from?: string;
  to?: string;
  days?: number;
  accounts?: string[] | null;
  campaignId?: string | null;
  sections?: string[];
  note?: string;
}
/** A report stores a snapshot, so it reads the same later even after new data arrives. */
export async function buildReport(env: Env, a: Actor, c: ReportConfig) {
  need(a, 'analytics.view');
  const to = c.to || (await today(env, a.workspaceId)),
    from = c.from || addDays(to, -(c.days || 30) + 1);
  if (!/^\d{4}-\d\d-\d\d$/.test(from + '') || from > to) throw bad('The date range is not valid.');
  const acc = a.accountIds ? (c.accounts ?? a.accountIds).filter((x) => a.accountIds!.includes(x)) : (c.accounts ?? null),
    def: Record<string, string[]> = {
      overview: ['summary', 'accounts', 'trend', 'platforms', 'formats', 'top', 'times'],
      platforms: ['summary', 'platforms', 'accounts'],
      content: ['summary', 'formats', 'top', 'times'],
      competitors: ['competitors'],
      campaign: ['campaign'],
    },
    sections = (c.sections?.length ? c.sections : (def[c.kind] ?? def.overview)).filter((s) => SECTIONS.includes(s));
  const d = await analytics(env, a.workspaceId, { from, to, accounts: acc }),
    data: any = {
      range: d.range,
      days: d.days,
      totals: d.totals,
      accounts: d.accounts,
      daily: d.daily,
      byPlatform: d.byPlatform,
      byFormat: d.byFormat,
      top: d.top,
      sections,
      note: c.note?.slice(0, 3000),
      generatedAt: now(),
    };
  if (sections.includes('times')) data.times = await bestTimes(env, a.workspaceId, acc);
  if (sections.includes('competitors')) data.competitors = (await competitorData(env, a.workspaceId)).map(({ history, ...x }) => x);
  if (sections.includes('campaign')) {
    if (!c.campaignId) throw bad('Choose a campaign.');
    const k = await one(env, 'SELECT * FROM campaigns WHERE id=? AND workspace_id=?', c.campaignId, a.workspaceId);
    if (!k) throw bad('Choose a campaign.');
    data.campaign = {
      name: k.name,
      goal: k.goal,
      posts: await all(
        env,
        'SELECT p.title,p.body,t.platform,t.status,t.remote_url url,t.published_at,r.likes,r.comments,r.shares,r.views FROM posts p JOIN targets t ON t.post_id=p.id LEFT JOIN remote_posts r ON r.account_id=t.account_id AND r.remote_id=t.remote_id WHERE p.campaign_id=? ORDER BY t.published_at LIMIT 300',
        k.id,
      ),
      links: await all(
        env,
        'SELECT l.label,l.slug,l.url,COALESCE(SUM(h.n),0) clicks FROM links l LEFT JOIN hits h ON h.subject_id=l.id WHERE l.campaign_id=? GROUP BY l.id',
        k.id,
      ),
    };
  }
  const missing = ['views', 'reach', 'impressions', 'saves', 'shares'].filter((k) => d.totals[k].value === null);
  data.missing = missing;
  const row = {
    id: id('rep'),
    workspace_id: a.workspaceId,
    name: c.name.slice(0, 120) || 'Report',
    config: JSON.stringify(c),
    data: JSON.stringify(data),
    created_by: a.userId,
    created_at: now(),
  };
  await insert(env, 'reports', row);
  return { ...row, data };
}
export { J, facts, marks };
