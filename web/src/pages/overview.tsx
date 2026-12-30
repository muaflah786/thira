import { useState } from 'react';
import { Link } from 'wouter';
import { ArrowDownRight, ArrowUpRight, CalendarPlus, CheckCircle2, Plug, Plus } from 'lucide-react';
import { addDays, dayKey } from '../../../shared/time';
import { api, refresh, useApi } from '../api';
import { COLORS, TimeChart } from '../charts';
import { AccountAvatar, AccountPicker, Btn, Empty, Head, Input, Load, Mark, Note, Panel, Pick, Pill, Status, fail } from '../ui';
import { ago, cx, dayLabel, fmt, num, short, signed, timeOf, useSession } from '../util';

export const Delta = ({ v }: { v: number | null | undefined }) =>
  v === null || v === undefined ? null : (
    <span className={cx('delta', v > 0 ? 'up' : v < 0 ? 'down' : 'muted')}>
      {v > 0 ? <ArrowUpRight size={14} /> : v < 0 ? <ArrowDownRight size={14} /> : null}
      {Math.abs(v)}%
    </span>
  );
export function Kpi({
  label,
  value,
  delta,
  note,
}: {
  label: string;
  value: number | null | undefined;
  delta?: number | null;
  note?: string;
}) {
  const na = value === null || value === undefined;
  return (
    <div className="kpi">
      <div className="muted small">{label}</div>
      <div className={cx('v', na && 'na')} title={na ? undefined : num(value)}>
        {na ? 'Not available' : short(value)}
      </div>
      <div className="small row" style={{ gap: 6, minHeight: 21 }}>
        <Delta v={delta} />
        {note && <span className="muted clip">{note}</span>}
      </div>
    </div>
  );
}
export function useRange() {
  const s = useSession(),
    today = dayKey(Date.now(), s.ws.timezone),
    [r, set] = useState(() => {
      try {
        return JSON.parse(sessionStorage.getItem('thira.range')!) ?? { d: 30 };
      } catch {
        return { d: 30 };
      }
    }),
    [acc, setAcc] = useState<string[]>([]);
  const save = (x: any) => {
    set(x);
    sessionStorage.setItem('thira.range', JSON.stringify(x));
  };
  const from = r.d ? addDays(today, -r.d + 1) : r.from,
    to = r.d ? today : r.to;
  const all = useApi<any[]>('/accounts');
  const bar = (
    <div className="row wrap top">
      <Pick
        aria-label="Period"
        style={{ width: 170 }}
        value={String(r.d || 'custom')}
        options={[
          ['7', 'Last 7 days'],
          ['30', 'Last 30 days'],
          ['90', 'Last 90 days'],
          ['365', 'Last 12 months'],
          ['custom', 'Choose dates'],
        ]}
        onValue={(v) => save(v === 'custom' ? { d: 0, from, to } : { d: Number(v) })}
      />
      {!r.d && (
        <>
          <Input
            type="date"
            aria-label="From"
            style={{ width: 155 }}
            max={to}
            value={from}
            onValue={(v) => v && save({ d: 0, from: v, to })}
          />
          <Input
            type="date"
            aria-label="To"
            style={{ width: 155 }}
            min={from}
            max={today}
            value={to}
            onValue={(v) => v && save({ d: 0, from, to: v })}
          />
        </>
      )}
      {(all.data?.length ?? 0) > 1 && <AccountPicker accounts={all.data!} value={acc} onValue={setAcc} />}
    </div>
  );
  return { bar, from, to, acc, accounts: all, query: `from=${from}&to=${to}${acc.length ? '&accounts=' + acc.join(',') : ''}` };
}
const ACT: Record<string, string> = {
  'post.schedule': 'scheduled a post',
  'post.cancel': 'cancelled a post',
  'post.unschedule': 'moved a post to drafts',
  'post.delete': 'deleted a post',
  'post.retry': 'retried a post',
  'post.approve': 'approved a post',
  'post.request_changes': 'asked for changes',
  'account.connect': 'connected an account',
  'account.disconnect': 'disconnected an account',
  'team.invite': 'invited someone',
  'team.update': 'changed a member',
  'team.remove': 'removed a member',
  'inbox.reply': 'replied in the inbox',
  'settings.update': 'changed settings',
  'integration.configure': 'set up an integration',
  'ai.configure': 'changed the AI provider',
  'key.create': 'created an API key',
  'workspace.export': 'exported the workspace',
};
export const actionText = (a: string) => ACT[a] ?? a.replace('.', ' ');

export default function Overview() {
  const s = useSession(),
    tz = s.ws.timezone,
    r = useRange(),
    an = useApi(s.can('analytics.view') ? '/analytics?' + r.query : null),
    ov = useApi('/overview', { every: 60000 }),
    accounts = r.accounts.data,
    today = dayKey(Date.now(), tz),
    [task, setTask] = useState('');
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i)),
    up = useApi<any[]>(`/posts?status=scheduled&from=${Date.now() - (Date.now() % 36e5)}&to=${Date.parse(addDays(today, 8) + 'T00:00Z')}`);
  const T = an.data?.totals;
  return (
    <div className="page">
      <Head title="Overview" />
      {accounts && !accounts.length && (
        <Panel>
          <Empty
            icon={<Plug size={30} />}
            title="Connect your first account"
            action={
              <Link className="btn primary" href="/integrations">
                Connect an account
              </Link>
            }
          >
            Bluesky, Mastodon, Telegram and Discord work in a minute with no developer app. The others need a free app of your own, with
            steps for each.
          </Empty>
        </Panel>
      )}
      <section className="tide">
        <div className="row between wrap">
          <h2>The week ahead</h2>
          <Link href="/planner" className="btn s">
            Open the planner
          </Link>
        </div>
        <div className="days">
          {week.map((d, i) => {
            const l = (up.data ?? []).filter((p) => dayKey(p.scheduled_at, tz) === d);
            return (
              <div className="day" key={d}>
                <b>{i === 0 ? 'Today' : dayLabel(d, { weekday: 'short', day: 'numeric' })}</b>
                {l.slice(0, 4).map((p) => (
                  <Link key={p.id} href={'/compose/' + p.id}>
                    {p.targets[0] ? <Mark p={p.targets[0].platform} size={17} /> : <span />}
                    <span className="num strong">{timeOf(p.scheduled_at, tz)}</span>
                    <span className="clip" style={{ gridColumn: '1 / -1' }}>
                      {p.title || p.body || 'Media post'}
                    </span>
                  </Link>
                ))}
                {l.length > 4 && <span>{l.length - 4} more</span>}
                {!l.length && <span>Nothing planned</span>}
              </div>
            );
          })}
        </div>
      </section>
      {ov.data && (ov.data.failures.length > 0 || ov.data.approvals > 0) && (
        <Panel
          title="Needs attention"
          action={
            <Link href="/publish" className="btn s">
              Open Publish
            </Link>
          }
        >
          <div className="list">
            {ov.data.approvals > 0 && (
              <div className="row between wrap">
                <span>
                  {ov.data.approvals} {ov.data.approvals === 1 ? 'post is' : 'posts are'} waiting for approval
                </span>
                <Link href="/content?tab=pending" className="btn s">
                  Review
                </Link>
              </div>
            )}
            {ov.data.failures.map((f: any) => (
              <div key={f.id} className="row top">
                <Mark p={f.platform} />
                <div className="grow">
                  <div className="clip strong">{f.title || f.body || 'Media post'}</div>
                  <div className="muted small">{f.error}</div>
                </div>
                <Status s={f.status} />
                <Link href={'/compose/' + f.post_id} className="btn s">
                  Open
                </Link>
              </div>
            ))}
          </div>
        </Panel>
      )}
      {s.can('analytics.view') && !!accounts?.length && (
        <>
          {r.bar}
          <Load q={an}>
            {(d) => (
              <>
                <div className="kpis">
                  <Kpi label="Followers" value={T.followers} note={T.growth !== null ? `${signed(T.growth)} in the period` : undefined} />
                  <Kpi label="Posts published" value={T.posts.value} delta={T.posts.change} />
                  <Kpi label="Interactions" value={T.interactions.value} delta={T.interactions.change} />
                  <Kpi
                    label="Engagement rate"
                    value={T.engagementRate}
                    note={T.engagementRate !== null ? '% of followers, per post' : undefined}
                  />
                  <Kpi label="Views" value={T.views.value} delta={T.views.change} />
                  <Kpi label="Reach" value={T.reach.value} delta={T.reach.change} />
                  <Kpi label="Impressions" value={T.impressions.value} delta={T.impressions.change} />
                </div>
                <div className="cols-main">
                  <Panel title="Interactions by day">
                    <TimeChart
                      label="Interactions by day"
                      kind="bar"
                      days={d.days}
                      series={[{ name: 'Interactions', color: COLORS[0], values: d.daily.map((x: any) => x.interactions) }]}
                    />
                  </Panel>
                  <Panel
                    title="Top posts"
                    action={
                      <Link href="/analytics" className="small">
                        All analytics
                      </Link>
                    }
                  >
                    {d.top.length ? (
                      <div className="list">
                        {d.top.slice(0, 5).map((p: any) => (
                          <div key={p.remote_id} className="row top">
                            <Mark p={p.platform} />
                            <a className="grow clamp" href={p.url} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>
                              {p.text || 'Media post'}
                            </a>
                            <b className="num" title="Interactions">
                              {num(p.interactions)}
                            </b>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="muted">No posts in this period.</p>
                    )}
                  </Panel>
                </div>
              </>
            )}
          </Load>
        </>
      )}
      <div className="cols-main">
        <Panel
          title="Accounts"
          action={
            <Link href="/integrations" className="small">
              Manage
            </Link>
          }
        >
          <Load q={r.accounts} h={90}>
            {(l) =>
              l.length ? (
                <div className="list">
                  {l.map((a: any) => {
                    const m = an.data?.accounts.find((x: any) => x.id === a.id);
                    return (
                      <div key={a.id} className="row">
                        <AccountAvatar a={a} />
                        <div className="grow">
                          <div className="strong clip">{a.name}</div>
                          <div className="muted small">Updated {ago(a.last_sync_at)}</div>
                        </div>
                        {m && (
                          <div className="num" style={{ textAlign: 'right' }}>
                            <b>{num(m.followers)}</b>
                            <div className="muted small">{m.growth !== null ? signed(m.growth) : 'followers'}</div>
                          </div>
                        )}
                        {a.status === 'connected' ? (
                          <Pill kind={a.last_error ? 'warn' : 'good'} icon={<CheckCircle2 size={13} />}>
                            {a.last_error ? 'Partial' : 'Connected'}
                          </Pill>
                        ) : (
                          <Pill kind="bad">Reconnect</Pill>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="muted">No accounts yet.</p>
              )
            }
          </Load>
        </Panel>
        <div className="stack l">
          <Panel title="Tasks">
            {s.can('post.create') && (
              <form
                className="row"
                style={{ marginBottom: 12 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (task.trim())
                    api.post('/tasks', { title: task.trim() }).then(() => {
                      setTask('');
                      refresh('/overview', '/tasks');
                    }, fail);
                }}
              >
                <Input aria-label="New task" placeholder="Add a task" value={task} onValue={setTask} />
                <Btn type="submit" icon={<Plus size={17} />} aria-label="Add task" />
              </form>
            )}
            {ov.data?.tasks.length ? (
              <div className="list">
                {ov.data.tasks.map((t: any) => (
                  <label key={t.id} className="check">
                    <input
                      type="checkbox"
                      checked={false}
                      onChange={() => api.patch('/tasks/' + t.id, { done: true }).then(() => refresh('/overview', '/tasks'), fail)}
                    />
                    <span>
                      {t.title}
                      {t.due_at && <span className="muted small"> · {fmt(t.due_at, tz, { day: 'numeric', month: 'short' })}</span>}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="muted small">No open tasks.</p>
            )}
          </Panel>
          <Panel title="Recent activity">
            {ov.data?.activity.length ? (
              <div className="list small">
                {ov.data.activity.slice(0, 7).map((x: any, i: number) => (
                  <div key={i} className="row between">
                    <span className="clip">
                      <b>{x.name ?? 'System'}</b> {actionText(x.action)}
                    </span>
                    <span className="muted nowrap">{ago(x.at)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted small">Changes by your team appear here.</p>
            )}
          </Panel>
        </div>
      </div>
      {accounts && accounts.length > 0 && up.data?.length === 0 && s.can('post.create') && (
        <Note>
          <div className="row between wrap">
            <span>No posts are scheduled for the next seven days.</span>
            <Link href="/compose" className="btn s">
              <CalendarPlus size={15} />
              Write a post
            </Link>
          </div>
        </Note>
      )}
    </div>
  );
}
