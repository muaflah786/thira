import { useState } from 'react';
import { Link } from 'wouter';
import { AlertTriangle, CheckCircle2, Clock, Loader2, Plus, Recycle, Trash2, X } from 'lucide-react';
import { api, refresh, useApi } from '../api';
import {
  AccountPicker,
  Btn,
  Checkbox,
  Empty,
  Field,
  Head,
  Input,
  Load,
  Mark,
  Modal,
  Note,
  Panel,
  Pick,
  Pill,
  Status,
  Switch,
  Tabs,
  confirm,
  pf,
  useAction,
} from '../ui';
import { WEEKDAYS, ago, cx, fmt, useSession } from '../util';
const KIND: Record<string, string> = {
  publish: 'Publish',
  sync: 'Update account data',
  competitor: 'Update competitor',
  feed: 'Read feed',
  evergreen: 'Recycle a post',
  workflow: 'Run automation',
  agent: 'Run agents',
  webhook: 'Send webhook',
};

export default function Publish() {
  const s = useSession(),
    [tab, setTab] = useState<'attention' | 'jobs' | 'queue' | 'evergreen'>('attention');
  return (
    <div className="page">
      <Head title="Publish" sub="What is going out, what went wrong, and your standing schedules." />
      <Tabs
        value={tab}
        onValue={setTab}
        tabs={[
          ['attention', 'Needs attention'],
          ['jobs', 'Activity'],
          ['queue', 'Queue times'],
          ['evergreen', 'Evergreen'],
        ]}
      />
      {tab === 'attention' ? <Attention /> : tab === 'jobs' ? <Jobs tz={s.ws.timezone} /> : tab === 'queue' ? <Queue /> : <Evergreen />}
    </div>
  );
}
function Attention() {
  const q = useApi<any[]>('/posts?status=failed,manual,partial', { every: 15000 }),
    s = useSession(),
    act = useAction();
  return (
    <Panel flush>
      <Load q={q}>
        {(l) => {
          const t = l.flatMap((p: any) =>
            p.targets.filter((x: any) => ['failed', 'manual'].includes(x.status)).map((x: any) => ({ ...x, post: p })),
          );
          return t.length ? (
            <div className="list pad">
              {t.map((x: any) => (
                <div key={x.id} className="row wrap">
                  <Mark p={x.platform} size={26} />
                  <div className="grow" style={{ minWidth: 200 }}>
                    <div className="strong clip">{x.post.title || x.post.body || 'Media post'}</div>
                    <div className="small muted">
                      {x.account_name} · {fmt(x.scheduled_at, s.ws.timezone)}
                    </div>
                    <div className="small">{x.error}</div>
                  </div>
                  <Status s={x.status} />
                  {s.can('post.publish') && x.phase !== 'approval' && (
                    <Btn
                      small
                      busy={act.busy === x.id}
                      onClick={async () => {
                        if (
                          x.phase === 'unknown' &&
                          !(await confirm({
                            title: 'Is it already online?',
                            body: `The last attempt may have worked. Retry only if the post is not on ${pf(x.platform).name}.`,
                            action: 'It is not there, retry',
                          }))
                        )
                          return;
                        act.run(
                          x.id,
                          async () => {
                            await api.post(`/targets/${x.id}/retry`);
                            refresh('/posts?', '/overview');
                          },
                          'Queued again',
                        );
                      }}
                    >
                      Retry
                    </Btn>
                  )}
                  <Link className="btn s" href={'/compose/' + x.post_id}>
                    Open
                  </Link>
                </div>
              ))}
            </div>
          ) : (
            <Empty icon={<CheckCircle2 size={30} />} title="Nothing needs you">
              Posts that fail, or that a network requires you to finish by hand, appear here with the reason.
            </Empty>
          );
        }}
      </Load>
    </Panel>
  );
}
function Jobs({ tz }: { tz: string }) {
  const q = useApi<any[]>('/jobs', { every: 5000 }),
    [kind, setKind] = useState('publish'),
    ic: any = {
      running: <Loader2 size={13} className="spin" />,
      pending: <Clock size={13} />,
      done: <CheckCircle2 size={13} />,
      failed: <AlertTriangle size={13} />,
    };
  return (
    <>
      <div className="row">
        <Pick
          aria-label="Kind"
          style={{ width: 'auto' }}
          value={kind}
          options={[
            ['publish', 'Publishing only'],
            ['', 'All background work'],
          ]}
          onValue={setKind}
        />
      </div>
      <Panel flush>
        <Load q={q}>
          {(all) => {
            const l = all.filter((j: any) => !kind || j.kind === kind);
            return l.length ? (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Work</th>
                      <th>State</th>
                      <th>When</th>
                      <th className="r">Attempts</th>
                      <th>Last message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {l.map((j: any) => (
                      <tr key={j.id}>
                        <td style={{ maxWidth: 330 }}>
                          {j.post_id ? (
                            <Link href={'/compose/' + j.post_id} className="row" style={{ color: 'inherit' }}>
                              <Mark p={j.platform} size={19} />
                              <span className="clip">{j.title || j.body || 'Media post'}</span>
                            </Link>
                          ) : (
                            (KIND[j.kind] ?? j.kind)
                          )}
                        </td>
                        <td>
                          <Pill
                            kind={j.status === 'done' ? 'good' : j.status === 'failed' ? 'bad' : j.status === 'running' ? 'warn' : 'info'}
                            icon={ic[j.status]}
                          >
                            {
                              { done: 'Finished', failed: 'Failed', running: 'Running', pending: j.attempts ? 'Will retry' : 'Waiting' }[
                                j.status as string
                              ]
                            }
                          </Pill>
                        </td>
                        <td className="nowrap small">{j.status === 'pending' ? fmt(j.run_at, tz) : ago(j.finished_at)}</td>
                        <td className="r">
                          {j.attempts} of {j.max_attempts}
                        </td>
                        <td className="small" style={{ maxWidth: 340, overflowWrap: 'anywhere' }}>
                          {j.last_error}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No activity yet">Scheduled posts and background work show their real state here.</Empty>
            );
          }}
        </Load>
      </Panel>
    </>
  );
}
function Queue() {
  const s = useSession(),
    q = useApi<any[]>('/queue'),
    [t, setT] = useState('10:00'),
    act = useAction(),
    can = s.can('post.publish'),
    save = (l: any[]) =>
      act.run('q', async () => {
        await api.put(
          '/queue',
          l.map(({ weekday, minute }) => ({ weekday, minute })),
        );
        refresh('/queue');
      }),
    hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return (
    <Panel title="Weekly posting times">
      <p className="muted" style={{ marginBottom: 14 }}>
        “Next free queue time” in the composer fills these times in order. They are in {s.ws.timezone.replace(/_/g, ' ')}.
      </p>
      <Load q={q}>
        {(l) => (
          <div className="list">
            {[1, 2, 3, 4, 5, 6, 0].map((w) => {
              const d = l.filter((x: any) => x.weekday === w);
              return (
                <div key={w} className="row wrap">
                  <b style={{ width: 98 }}>{WEEKDAYS[w]}</b>
                  {d.map((x: any) => (
                    <span key={x.id} className="chip plain num">
                      {hm(x.minute)}
                      {can && (
                        <button
                          className="btn quiet s icon"
                          style={{ minHeight: 22, width: 22 }}
                          aria-label={`Remove ${WEEKDAYS[w]} ${hm(x.minute)}`}
                          onClick={() => save(l.filter((y: any) => y.id !== x.id))}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </span>
                  ))}
                  {can && (
                    <Btn
                      small
                      kind="quiet"
                      icon={<Plus size={15} />}
                      aria-label={`Add ${t} on ${WEEKDAYS[w]}`}
                      onClick={() => save([...l, { weekday: w, minute: Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) }])}
                    >
                      {t}
                    </Btn>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Load>
      {can && (
        <div className="row wrap" style={{ marginTop: 16 }}>
          <Field label="Time to add">
            <Input type="time" value={t} onValue={(v) => v && setT(v)} style={{ width: 130 }} />
          </Field>
          <Btn
            small
            style={{ alignSelf: 'end' }}
            onClick={() =>
              save([
                ...(q.data ?? []),
                ...[1, 2, 3, 4, 5].map((weekday) => ({ weekday, minute: Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) })),
              ])
            }
          >
            Add to every weekday
          </Btn>
        </div>
      )}
    </Panel>
  );
}
function Evergreen() {
  const s = useSession(),
    q = useApi<any[]>('/evergreen'),
    acc = useApi<any[]>('/accounts'),
    [make, setMake] = useState(false),
    act = useAction(),
    can = s.can('post.publish');
  return (
    <>
      <div className="row between wrap">
        <p className="muted">Lists of lasting posts that Thira shares again, one at a time, on a rhythm you choose.</p>
        {can && (
          <Btn icon={<Plus size={16} />} onClick={() => setMake(true)}>
            New list
          </Btn>
        )}
      </div>
      <Load q={q}>
        {(l) =>
          l.length ? (
            <div className="cols3">
              {l.map((e: any) => (
                <section key={e.id} className={cx('panel stack s')}>
                  <div className="row between">
                    <h3>{e.name}</h3>
                    {can && (
                      <Switch
                        label={'Active: ' + e.name}
                        checked={!!e.active}
                        onValue={(active) =>
                          act.run('t', async () => {
                            await api.patch('/evergreen/' + e.id, { active });
                            refresh('/evergreen');
                          })
                        }
                      />
                    )}
                  </div>
                  <p className="small">
                    {e.items.length} posts, one every{' '}
                    {e.every_hours % 24 ? `${e.every_hours} hours` : e.every_hours === 24 ? 'day' : `${e.every_hours / 24} days`}
                  </p>
                  <p className="muted small">{e.active ? `Next ${fmt(e.next_at, s.ws.timezone)}` : 'Paused'}</p>
                  <div className="row between">
                    <span className="row" style={{ gap: 4 }}>
                      {e.account_ids.map((i: string) => {
                        const a = acc.data?.find((x) => x.id === i);
                        return a && <Mark key={i} p={a.platform} />;
                      })}
                    </span>
                    {can && (
                      <Btn
                        small
                        kind="quiet"
                        icon={<Trash2 size={15} />}
                        aria-label={'Delete ' + e.name}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: `Delete “${e.name}”?`,
                              body: 'The posts in it are kept.',
                              action: 'Delete',
                              danger: true,
                            })
                          )
                            act.run('d', async () => {
                              await api.del('/evergreen/' + e.id);
                              refresh('/evergreen');
                            });
                        }}
                      />
                    )}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <Panel>
              <Empty icon={<Recycle size={30} />} title="No evergreen lists">
                Choose posts that stay useful, and keep quiet weeks filled.
              </Empty>
            </Panel>
          )
        }
      </Load>
      {make && <NewList accounts={acc.data ?? []} onClose={() => setMake(false)} />}
    </>
  );
}
function NewList({ accounts, onClose }: { accounts: any[]; onClose: () => void }) {
  const [f, set] = useState({ name: '', acc: [] as string[], items: [] as string[], days: '3' }),
    posts = useApi<any[]>('/posts?status=published,draft,ready,partial&limit=100'),
    act = useAction();
  return (
    <Modal
      title="New evergreen list"
      onClose={onClose}
      foot={
        <Btn
          kind="primary"
          busy={!!act.busy}
          disabled={!f.name.trim() || !f.acc.length || !f.items.length}
          onClick={() =>
            act.run(
              's',
              async () => {
                await api.post('/evergreen', {
                  name: f.name,
                  account_ids: f.acc,
                  items: f.items,
                  every_hours: Math.max(1, Math.round(Number(f.days) * 24)),
                  active: true,
                  start_at: Date.now() + 36e5,
                });
                refresh('/evergreen');
                onClose();
              },
              'List created',
            )
          }
        >
          Create
        </Btn>
      }
    >
      <Field label="Name">
        <Input value={f.name} onValue={(name) => set({ ...f, name })} />
      </Field>
      <div className="stack s">
        <span className="label">Accounts</span>
        <AccountPicker
          accounts={accounts.filter((a) => pf(a.platform).caps.schedule !== 'no')}
          value={f.acc}
          onValue={(acc) => set({ ...f, acc })}
        />
      </div>
      <Field label="Days between posts" hint="The first one goes out about an hour from now">
        <Input type="number" min={0.5} max={90} step={0.5} value={f.days} onValue={(days) => set({ ...f, days })} />
      </Field>
      <div className="stack s">
        <span className="label">Posts to recycle</span>
        <Load q={posts}>
          {(l) =>
            l.length ? (
              <div className="stack s" style={{ maxHeight: 260, overflowY: 'auto' }}>
                {l.map((p: any) => (
                  <Checkbox
                    key={p.id}
                    checked={f.items.includes(p.id)}
                    onValue={(v) => set({ ...f, items: v ? [...f.items, p.id] : f.items.filter((x) => x !== p.id) })}
                  >
                    <span className="clamp">{p.title || p.body || 'Media post'}</span>
                  </Checkbox>
                ))}
              </div>
            ) : (
              <p className="muted">Write some posts first.</p>
            )
          }
        </Load>
      </div>
      <Note>X and some other networks reject repeated identical text. Leave weeks between repeats there.</Note>
    </Modal>
  );
}
