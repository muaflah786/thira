import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import Papa from 'papaparse';
import { Download, ExternalLink } from 'lucide-react';
import { useApi } from '../api';
import { Bars, COLORS, Heat, TimeChart } from '../charts';
import { AccountAvatar, Btn, Empty, Head, Input, Load, Mark, Note, Panel, Pick, Tabs, pf } from '../ui';
import { FORMAT, NA, WEEKDAYS, ago, download, fmt, num, signed, useSession } from '../util';
import { Kpi, useRange } from './overview';
const M: [string, string][] = [
  ['interactions', 'Interactions'],
  ['likes', 'Likes'],
  ['comments', 'Comments'],
  ['shares', 'Shares'],
  ['saves', 'Saves'],
  ['views', 'Views'],
  ['reach', 'Reach'],
  ['impressions', 'Impressions'],
];

export default function Analytics() {
  const s = useSession(),
    r = useRange(),
    q = useApi('/analytics?' + r.query),
    [tab, setTab] = useState<'overview' | 'posts' | 'accounts' | 'times'>('overview'),
    best = useApi('/analytics/best-times' + (r.acc.length ? '?accounts=' + r.acc.join(',') : ''));
  const none = r.accounts.data && !r.accounts.data.length;
  if (none)
    return (
      <div className="page">
        <Head title="Analytics" />
        <Panel>
          <Empty
            title="No data yet"
            action={
              <Link href="/integrations" className="btn primary">
                Connect an account
              </Link>
            }
          >
            Connect an account and Thira collects its real figures every six hours.
          </Empty>
        </Panel>
      </div>
    );
  return (
    <div className="page">
      <Head
        title="Analytics"
        sub="Figures come from each network. “Not available” means the network does not share that number; it is never shown as zero."
      />
      {r.bar}
      <Tabs
        value={tab}
        onValue={setTab}
        tabs={[
          ['overview', 'Overview'],
          ['posts', 'Posts'],
          ['accounts', 'Accounts'],
          ['times', 'Best times'],
        ]}
      />
      {tab === 'times' ? (
        <Load q={best}>
          {(b) => (
            <Panel title="When your posts do best">
              <p className="muted" style={{ marginBottom: 14 }}>
                From {b.sample} of your own posts in the last 180 days, in {b.timezone.replace(/_/g, ' ')}. Each post is compared with its
                account’s average, so 1.5 means 50% more interactions than usual.
              </p>
              {b.enough ? (
                <div className="stack l">
                  <div className="chips">
                    {b.best.map((x: any) => (
                      <span key={x.weekday + '-' + x.hour} className="chip plain">
                        <b>
                          {WEEKDAYS[x.weekday]} {String(x.hour).padStart(2, '0')}:00
                        </b>
                        {x.score}×
                      </span>
                    ))}
                  </div>
                  <Heat grid={b.grid} />
                </div>
              ) : (
                <Empty title="Not enough posts yet">At least 10 posts with results are needed for a fair comparison.</Empty>
              )}
            </Panel>
          )}
        </Load>
      ) : (
        <Load q={q} h={420}>
          {(d) => {
            const T = d.totals,
              rep = (k: string) => (T[k].reporting?.length ? T[k].reporting.map((p: string) => pf(p).name).join(', ') : undefined);
            return tab === 'overview' ? (
              <>
                <div className="kpis">
                  <Kpi label="Followers" value={T.followers} note={T.growth !== null ? signed(T.growth) : 'No history yet'} />
                  <Kpi label="Posts" value={T.posts.value} delta={T.posts.change} />
                  <Kpi label="Engagement rate" value={T.engagementRate} note={T.engagementRate !== null ? '% per post' : undefined} />
                  {M.map(([k, l]) => (
                    <Kpi
                      key={k}
                      label={l}
                      value={T[k].value}
                      delta={T[k].change}
                      note={k !== 'interactions' && T[k].value !== null ? rep(k) : undefined}
                    />
                  ))}
                </div>
                <p className="hint">
                  Changes compare with the {d.range.days} days before. Networks under a figure are the ones that report it.
                </p>
                <Panel title="Followers">
                  <FollowersChart d={d} />
                </Panel>
                <div className="cols2">
                  <Panel title="Interactions by day">
                    <TimeChart
                      label="Interactions by day"
                      kind="bar"
                      days={d.days}
                      series={[{ name: 'Interactions', color: COLORS[0], values: d.daily.map((x: any) => x.interactions) }]}
                    />
                  </Panel>
                  <Panel title="Posts by day">
                    <TimeChart
                      label="Posts by day"
                      kind="bar"
                      days={d.days}
                      series={[{ name: 'Posts', color: COLORS[2], values: d.daily.map((x: any) => x.posts) }]}
                    />
                  </Panel>
                  <Panel title="Interactions per post, by format">
                    {d.byFormat.length ? (
                      <Bars
                        rows={d.byFormat.map((x: any) => ({ label: FORMAT[x.key] ?? x.key, value: x.perPost, note: `${x.posts} posts` }))}
                        unit="interactions per post"
                      />
                    ) : (
                      <p className="muted">No posts in this period.</p>
                    )}
                  </Panel>
                  <Panel title="Interactions per post, by network">
                    {d.byPlatform.length ? (
                      <Bars
                        rows={d.byPlatform.map((x: any) => ({ label: pf(x.key).name, value: x.perPost, note: `${x.posts} posts` }))}
                        unit="interactions per post"
                      />
                    ) : (
                      <p className="muted">No posts in this period.</p>
                    )}
                  </Panel>
                  <Panel title="Strongest posts">
                    <PostList l={d.top} />
                  </Panel>
                  <Panel title="Weakest posts">
                    {d.worst.length ? <PostList l={d.worst} /> : <p className="muted">Shown once there are more than five posts.</p>}
                  </Panel>
                </div>
              </>
            ) : tab === 'posts' ? (
              <Posts d={d} tz={s.ws.timezone} />
            ) : (
              <Panel flush>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Account</th>
                        <th className="r">Followers</th>
                        <th className="r">Growth</th>
                        <th className="r">Posts</th>
                        <th className="r">Interactions</th>
                        <th className="r">Per post</th>
                        <th className="r">Rate</th>
                        <th className="r">Views</th>
                        <th className="r">Reach</th>
                        <th className="r">Profile visits</th>
                        <th className="r">Link clicks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.accounts.map((a: any) => (
                        <tr key={a.id}>
                          <td>
                            <div className="row">
                              <AccountAvatar a={a} size={30} />
                              <div>
                                <b>{a.name}</b>
                                <div className="muted small">Updated {ago(a.last_sync_at)}</div>
                              </div>
                            </div>
                          </td>
                          {[
                            num(a.followers),
                            signed(a.growth),
                            num(a.posts),
                            num(a.interactions),
                            num(a.perPost),
                            a.rate === null ? NA : a.rate + '%',
                            num(a.views),
                            num(a.reach ?? a.profileReach),
                            num(a.profileVisits),
                            num(a.linkClicks),
                          ].map((v, i) => (
                            <td key={i} className="r">
                              {v}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            );
          }}
        </Load>
      )}
    </div>
  );
}
function FollowersChart({ d }: { d: any }) {
  const l = d.accounts.filter((a: any) => a.series.some((v: any) => v !== null)),
    known = new Set(l.map((a: any) => a.series.filter((v: any) => v !== null).length));
  if (!l.length)
    return <Empty title="No follower history yet">Networks only share today’s number, so the line starts on the day you connect.</Empty>;
  return (
    <div className="stack s">
      <TimeChart
        label="Followers by day"
        days={d.days}
        series={l
          .slice(0, 8)
          .map((a: any, i: number) => ({ name: a.name, color: COLORS[d.accounts.indexOf(a) % 8] ?? COLORS[i], values: a.series }))}
      />
      {l.length > 8 && <p className="hint">Showing 8 of {l.length} accounts. Use the filter above to compare others.</p>}
      {Math.max(...(known as any)) < 3 && <Note>History starts on the day an account is connected. The line grows from here.</Note>}
    </div>
  );
}
const PostList = ({ l }: { l: any[] }) =>
  l.length ? (
    <div className="list">
      {l.slice(0, 5).map((p) => (
        <div key={p.account_id + p.remote_id} className="row top">
          <Mark p={p.platform} />
          <a className="grow clamp" style={{ color: 'inherit' }} href={p.url} target="_blank" rel="noreferrer">
            {p.text || 'Media post'}
          </a>
          <b className="num">{num(p.interactions)}</b>
        </div>
      ))}
    </div>
  ) : (
    <p className="muted">No posts in this period.</p>
  );
function Posts({ d, tz }: { d: any; tz: string }) {
  const [sort, setSort] = useState('published_at'),
    [q, setQ] = useState(''),
    [f, setF] = useState(''),
    l = useMemo(
      () =>
        d.posts
          .filter((p: any) => (!q || p.text.toLowerCase().includes(q.toLowerCase())) && (!f || p.format === f))
          .sort((a: any, b: any) => (b[sort] ?? -1) - (a[sort] ?? -1)),
      [d, sort, q, f],
    );
  return (
    <>
      <div className="row wrap between">
        <div className="row wrap">
          <Input type="search" aria-label="Search posts" placeholder="Search" style={{ width: 200 }} value={q} onValue={setQ} />
          <Pick
            aria-label="Format"
            style={{ width: 'auto' }}
            value={f}
            options={[['', 'All formats'], ...d.byFormat.map((x: any) => [x.key, FORMAT[x.key] ?? x.key] as [string, string])]}
            onValue={setF}
          />
          <Pick
            aria-label="Sort"
            style={{ width: 'auto' }}
            value={sort}
            options={[['published_at', 'Newest first'], ...M.map(([k, x]) => [k, 'Most ' + x.toLowerCase()] as [string, string])]}
            onValue={setSort}
          />
        </div>
        <Btn
          icon={<Download size={16} />}
          onClick={() =>
            download(
              'thira-posts.csv',
              '\ufeff' +
                Papa.unparse(
                  l.map((p: any) => ({
                    network: p.platform,
                    published: new Date(p.published_at).toISOString(),
                    format: p.format,
                    text: p.text,
                    url: p.url,
                    ...Object.fromEntries(M.map(([k]) => [k, p[k] ?? ''])),
                  })),
                  { escapeFormulae: true },
                ),
              'text/csv',
            )
          }
        >
          CSV
        </Btn>
      </div>
      <Panel flush>
        {l.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Post</th>
                  <th>Published</th>
                  <th>Format</th>
                  {M.map(([k, x]) => (
                    <th key={k} className="r">
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {l.slice(0, 200).map((p: any) => (
                  <tr key={p.account_id + p.remote_id}>
                    <td style={{ minWidth: 240, maxWidth: 380 }}>
                      <div className="row">
                        <Mark p={p.platform} size={19} />
                        <span className="clip grow">{p.text || 'Media post'}</span>
                        {p.url && (
                          <a href={p.url} target="_blank" rel="noreferrer" aria-label="Open post">
                            <ExternalLink size={14} />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="nowrap small">{fmt(p.published_at, tz)}</td>
                    <td>{FORMAT[p.format] ?? p.format}</td>
                    {M.map(([k]) => (
                      <td key={k} className="r">
                        {num(p[k])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No posts match" />
        )}
      </Panel>
    </>
  );
}
