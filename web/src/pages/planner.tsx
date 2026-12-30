import { useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { AlertTriangle, ChevronLeft, ChevronRight, Flag, Plus } from 'lucide-react';
import { PLATFORMS } from '../../../shared/platforms';
import { addDays, dayKey, utcToZoned, zonedToUtc } from '../../../shared/time';
import { api, refresh, useApi } from '../api';
import { Btn, Empty, Field, Head, Input, Load, Mark, Modal, Panel, Pick, Seg, Status, confirm, fail, toast, useAction } from '../ui';
import { cx, dayLabel, fmt, timeOf, useSession } from '../util';

type View = 'month' | 'week' | 'day' | 'list' | 'campaigns';
const dow = (d: string) => new Date(d + 'T00:00Z').getUTCDay(),
  monday = (d: string) => addDays(d, -((dow(d) + 6) % 7));
const EV: Record<string, string> = {
  published: 'var(--good)',
  failed: 'var(--bad)',
  manual: 'var(--warn)',
  partial: 'var(--warn)',
  scheduled: 'var(--info)',
  cancelled: 'var(--line-strong)',
};
export default function Planner() {
  const s = useSession(),
    tz = s.ws.timezone,
    today = dayKey(Date.now(), tz),
    [, go] = useLocation();
  const [view, setView] = useState<View>(() => (innerWidth < 700 ? 'list' : 'month')),
    [at, setAt] = useState(today),
    [f, setF] = useState({ platform: '', status: '', campaign: '', format: '', brand: '' }),
    [open, setOpen] = useState<any>(null),
    [over, setOver] = useState('');
  const [from, to] = useMemo(() => {
    if (view === 'month') {
      const a = monday(at.slice(0, 7) + '-01');
      return [a, addDays(a, 42)];
    }
    if (view === 'week') {
      const a = monday(at);
      return [a, addDays(a, 7)];
    }
    if (view === 'day') return [at, addDays(at, 1)];
    return [at, addDays(at, 30)];
  }, [view, at]);
  const q = useApi<any[]>(`/posts?limit=500&from=${zonedToUtc(from + 'T00:00', tz)}&to=${zonedToUtc(to + 'T00:00', tz)}`, { every: 30000 }),
    drafts = useApi<any[]>('/posts?status=draft,ready&limit=60'),
    camps = useApi<any[]>('/campaigns'),
    accounts = useApi<any[]>('/accounts'),
    brands = useApi<any[]>('/brands'),
    tasks = useApi<any[]>('/tasks');
  const brandAcc = f.brand ? (accounts.data ?? []).filter((a) => a.brand_id === f.brand).map((a) => a.id) : null,
    match = (p: any) =>
      (!f.platform || p.targets.some((t: any) => t.platform === f.platform)) &&
      (!f.status || p.status === f.status) &&
      (!f.campaign || p.campaign_id === f.campaign) &&
      (!brandAcc || p.targets.some((t: any) => brandAcc.includes(t.account_id))) &&
      (!f.format || (f.format === 'text' ? !p.media.length : p.media.length > 0));
  const list = (q.data ?? []).filter((p) => p.status !== 'cancelled' || f.status === 'cancelled').filter(match);
  const clash = useMemo(() => {
    const m = new Set<string>(),
      l = (q.data ?? []).filter((p) => p.status === 'scheduled');
    for (let i = 0; i < l.length; i++)
      for (let j = i + 1; j < l.length && l[j].scheduled_at - l[i].scheduled_at < 15 * 6e4; j++)
        if (l[i].targets.some((t: any) => l[j].targets.some((u: any) => u.account_id === t.account_id))) {
          m.add(l[i].id);
          m.add(l[j].id);
        }
    return m;
  }, [q.data]);
  const move = async (id: string, when: string) => {
    const p = [...(q.data ?? []), ...(drafts.data ?? [])].find((x) => x.id === id);
    if (!p) return;
    const ts = zonedToUtc(when.length > 10 ? when : `${when}T${p.scheduled_at ? utcToZoned(p.scheduled_at, tz).slice(11) : '10:00'}`, tz);
    if (ts < Date.now()) return toast('That time has passed. Choose a later one.', { bad: true });
    try {
      const old = p.scheduled_at;
      await api.post(`/posts/${id}/schedule`, { at: ts });
      refresh('/posts?', '/overview');
      toast(
        'Moved to ' + fmt(ts, tz),
        old && p.status === 'scheduled'
          ? { action: { label: 'Undo', run: () => api.post(`/posts/${id}/schedule`, { at: old }).then(() => refresh('/posts?'), fail) } }
          : {},
      );
    } catch (e) {
      fail(e);
    }
  };
  const can = s.can('post.publish'),
    drop = (key: string) => ({
      onDragOver: (e: React.DragEvent) => {
        if (can) {
          e.preventDefault();
          setOver(key);
        }
      },
      onDragLeave: () => setOver((o) => (o === key ? '' : o)),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        setOver('');
        const id = e.dataTransfer.getData('text/thira');
        if (id) move(id, key);
      },
    });
  const Ev = ({ p, time = true }: { p: any; time?: boolean }) => {
    const drag = can && ['scheduled', 'draft', 'ready'].includes(p.status),
      c = camps.data?.find((x) => x.id === p.campaign_id);
    return (
      <button
        type="button"
        className={cx('ev', clash.has(p.id) && 'clash')}
        style={{ '--ev': EV[p.status] } as any}
        draggable={drag}
        onDragStart={(e) => e.dataTransfer.setData('text/thira', p.id)}
        onClick={() => setOpen(p)}
      >
        <span className="row">
          {p.targets.slice(0, 3).map((t: any) => (
            <Mark key={t.id} p={t.platform} size={15} />
          ))}
          {p.targets.length > 3 && <span>+{p.targets.length - 3}</span>}
          {time && p.scheduled_at && <span className="t num">{timeOf(p.scheduled_at, tz)}</span>}
          {clash.has(p.id) && <AlertTriangle size={13} aria-label="Close to another post on the same account" />}
          {c && <i style={{ width: 9, height: 9, borderRadius: 3, background: c.color, marginLeft: 'auto' }} title={c.name} />}
        </span>
        <span className="clip" style={{ display: 'block' }}>
          {p.title || p.body || 'Media post'}
        </span>
      </button>
    );
  };
  const step = (n: number) => {
    if (view === 'month') {
      const d = new Date(at.slice(0, 7) + '-01T00:00Z');
      d.setUTCMonth(d.getUTCMonth() + n);
      setAt(d.toISOString().slice(0, 10));
    } else setAt(addDays(at, n * (view === 'week' ? 7 : view === 'day' ? 1 : 30)));
  };
  const title =
    view === 'month'
      ? dayLabel(at, { month: 'long', year: 'numeric' })
      : view === 'day'
        ? dayLabel(at, { weekday: 'long', day: 'numeric', month: 'long' })
        : `${dayLabel(from, { day: 'numeric', month: 'short' })} – ${dayLabel(addDays(to, -1), { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const days = Array.from({ length: view === 'month' ? 42 : view === 'week' ? 7 : 1 }, (_, i) => addDays(from, i)),
    on = (d: string) => list.filter((p) => dayKey(p.scheduled_at, tz) === d),
    due = (d: string) => (tasks.data ?? []).filter((t) => !t.done && t.due_at && dayKey(t.due_at, tz) === d);
  return (
    <div className="page">
      <Head title="Planner" sub={`Times are in ${tz.replace(/_/g, ' ')}`}>
        <Seg
          label="View"
          value={view}
          onValue={setView}
          options={[
            ['month', 'Month'],
            ['week', 'Week'],
            ['day', 'Day'],
            ['list', 'List'],
            ['campaigns', 'Campaigns'],
          ]}
        />
        {s.can('post.create') && (
          <Btn kind="primary" icon={<Plus size={16} />} onClick={() => go('/compose')}>
            New post
          </Btn>
        )}
      </Head>
      {view === 'campaigns' ? (
        <Campaigns q={camps} />
      ) : (
        <>
          <div className="row between wrap">
            <div className="row">
              <Btn small icon={<ChevronLeft size={17} />} aria-label="Earlier" onClick={() => step(-1)} />
              <Btn small onClick={() => setAt(today)}>
                Today
              </Btn>
              <Btn small icon={<ChevronRight size={17} />} aria-label="Later" onClick={() => step(1)} />
              <h2 aria-live="polite">{title}</h2>
            </div>
            <div className="row wrap">
              <Pick
                aria-label="Network"
                style={{ width: 'auto' }}
                value={f.platform}
                options={[
                  ['', 'All networks'],
                  ...PLATFORMS.filter((p) => accounts.data?.some((a) => a.platform === p.id)).map(
                    (p) => [p.id, p.name] as [string, string],
                  ),
                ]}
                onValue={(platform) => setF({ ...f, platform })}
              />
              <Pick
                aria-label="Status"
                style={{ width: 'auto' }}
                value={f.status}
                options={[
                  ['', 'All statuses'],
                  ['scheduled', 'Scheduled'],
                  ['published', 'Published'],
                  ['failed', 'Failed'],
                  ['manual', 'Needs you'],
                  ['cancelled', 'Cancelled'],
                ]}
                onValue={(status) => setF({ ...f, status })}
              />
              <Pick
                aria-label="Content"
                style={{ width: 'auto' }}
                value={f.format}
                options={[
                  ['', 'All content'],
                  ['text', 'Text only'],
                  ['media', 'With media'],
                ]}
                onValue={(format) => setF({ ...f, format })}
              />
              {!!camps.data?.length && (
                <Pick
                  aria-label="Campaign"
                  style={{ width: 'auto' }}
                  value={f.campaign}
                  options={[['', 'All campaigns'], ...camps.data.map((c) => [c.id, c.name] as [string, string])]}
                  onValue={(campaign) => setF({ ...f, campaign })}
                />
              )}
              {(brands.data?.length ?? 0) > 1 && (
                <Pick
                  aria-label="Brand"
                  style={{ width: 'auto' }}
                  value={f.brand}
                  options={[['', 'All brands'], ...brands.data!.map((c) => [c.id, c.name] as [string, string])]}
                  onValue={(brand) => setF({ ...f, brand })}
                />
              )}
            </div>
          </div>
          <Load q={q} h={420}>
            {() =>
              view === 'month' ? (
                <div className="cal">
                  <div className="cal-scroll">
                    <div className="month">
                      {days.slice(0, 7).map((d) => (
                        <div className="dow" key={d}>
                          {dayLabel(d, { weekday: 'short' })}
                        </div>
                      ))}
                      {days.map((d) => {
                        const l = on(d);
                        return (
                          <div
                            key={d}
                            className={cx('cell', d.slice(0, 7) !== at.slice(0, 7) && 'out', d === today && 'today', over === d && 'over')}
                            {...drop(d)}
                          >
                            <div className="d">
                              <span>{Number(d.slice(8))}</span>
                              {can && d >= today && (
                                <button className="add" aria-label={'New post on ' + dayLabel(d)} onClick={() => go('/compose')}>
                                  <Plus size={15} />
                                </button>
                              )}
                            </div>
                            {due(d).map((t) => (
                              <div key={t.id} className="small row" style={{ gap: 4 }}>
                                <Flag size={12} />
                                <span className="clip">{t.title}</span>
                              </div>
                            ))}
                            {l.slice(0, 4).map((p) => (
                              <Ev key={p.id} p={p} />
                            ))}
                            {l.length > 4 && (
                              <Btn
                                small
                                kind="quiet"
                                onClick={() => {
                                  setAt(d);
                                  setView('day');
                                }}
                              >
                                {l.length - 4} more
                              </Btn>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : view === 'list' ? (
                <Panel flush>
                  {list.length ? (
                    <div className="list pad">
                      {list.map((p) => (
                        <div key={p.id} className="row wrap" style={{ cursor: 'pointer' }} onClick={() => setOpen(p)}>
                          <span className="num strong" style={{ width: 168 }}>
                            {fmt(p.scheduled_at, tz)}
                          </span>
                          <span className="row" style={{ gap: 4 }}>
                            {p.targets.map((t: any) => (
                              <Mark key={t.id} p={t.platform} size={19} />
                            ))}
                          </span>
                          <button className="btn quiet s grow clip" style={{ justifyContent: 'flex-start' }}>
                            {p.title || p.body || 'Media post'}
                          </button>
                          <Status s={p.status} />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <Empty title="Nothing in these 30 days">Schedule a post or move to another period.</Empty>
                  )}
                </Panel>
              ) : (
                <div className="cal">
                  <div className="cal-scroll">
                    <div className="week" style={{ '--n': days.length } as any}>
                      <span />
                      {days.map((d) => (
                        <div key={d} className={cx('wd', d === today && 'today')}>
                          {dayLabel(d, { weekday: 'short', day: 'numeric' })}
                        </div>
                      ))}
                      {Array.from({ length: 24 }, (_, h) => h)
                        .filter((h) => h >= 6 || list.some((p) => Number(utcToZoned(p.scheduled_at, tz).slice(11, 13)) === h))
                        .flatMap((h) => [
                          <div key={'h' + h} className="hh num">
                            {String(h).padStart(2, '0')}:00
                          </div>,
                          ...days.map((d) => {
                            const k = `${d}T${String(h).padStart(2, '0')}:00`;
                            return (
                              <div key={k} className={cx('slot', over === k && 'over')} {...drop(k)}>
                                {list
                                  .filter((p) => utcToZoned(p.scheduled_at, tz).slice(0, 13) === k.slice(0, 13))
                                  .map((p) => (
                                    <Ev key={p.id} p={p} />
                                  ))}
                              </div>
                            );
                          }),
                        ])}
                    </div>
                  </div>
                </div>
              )
            }
          </Load>
          {!!drafts.data?.length && view !== 'list' && (
            <Panel title="Drafts">
              {can && (
                <p className="muted small" style={{ marginBottom: 10 }}>
                  Drag a draft to a day to schedule it, or open it to choose a time.
                </p>
              )}
              <div className="cols3">
                {drafts.data.slice(0, 12).map((p) => (
                  <Ev key={p.id} p={p} />
                ))}
              </div>
            </Panel>
          )}
        </>
      )}
      {open && (
        <Peek
          p={open}
          tz={tz}
          can={can}
          onClose={() => setOpen(null)}
          onMove={(w) => {
            move(open.id, w);
            setOpen(null);
          }}
        />
      )}
    </div>
  );
}
function Peek({ p, tz, can, onClose, onMove }: { p: any; tz: string; can: boolean; onClose: () => void; onMove: (w: string) => void }) {
  const [v, set] = useState(p.scheduled_at ? utcToZoned(p.scheduled_at, tz) : utcToZoned(Date.now() + 36e5, tz)),
    mov = can && ['scheduled', 'draft', 'ready'].includes(p.status);
  return (
    <Modal
      title={p.title || 'Post'}
      onClose={onClose}
      foot={
        <Link className="btn primary" href={'/compose/' + p.id}>
          Open post
        </Link>
      }
    >
      <div className="row wrap">
        <Status s={p.status} />
        {p.scheduled_at && <span>{fmt(p.scheduled_at, tz)}</span>}
        {p.approval === 'pending' && <span className="pill warn">Waiting for approval</span>}
      </div>
      <p className="pre">{p.body || 'No shared text'}</p>
      <div className="list">
        {p.targets.map((t: any) => (
          <div key={t.id} className="row">
            <Mark p={t.platform} />
            <span className="grow clip">{t.account_name}</span>
            <Status s={t.status} />
          </div>
        ))}
      </div>
      {mov && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            onMove(v);
          }}
        >
          <Input type="datetime-local" aria-label="New time" value={v} onValue={set} />
          <Btn type="submit">{p.status === 'scheduled' ? 'Move' : 'Schedule'}</Btn>
        </form>
      )}
    </Modal>
  );
}
const PAL = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
function Campaigns({ q }: { q: any }) {
  const s = useSession(),
    [edit, setEdit] = useState<any>(null),
    can = s.can('campaign.manage'),
    tz = s.ws.timezone;
  return (
    <>
      <div className="row end">
        {can && (
          <Btn icon={<Plus size={16} />} onClick={() => setEdit({ name: '', color: PAL[(q.data?.length ?? 0) % 8], goal: '', utm: {} })}>
            New campaign
          </Btn>
        )}
      </div>
      <Load q={q}>
        {(l) =>
          l.length ? (
            <div className="cols3">
              {l.map((c: any) => (
                <section key={c.id} className="panel stack s" style={{ borderTop: `4px solid ${c.color}` }}>
                  <h3>{c.name}</h3>
                  <p className="muted small clamp">{c.goal || 'No goal written'}</p>
                  <p className="small">
                    {c.starts_at ? fmt(c.starts_at, tz, { day: 'numeric', month: 'short' }) : 'No start'} –{' '}
                    {c.ends_at ? fmt(c.ends_at, tz, { day: 'numeric', month: 'short' }) : 'no end'}
                    {c.owner && ` · ${c.owner}`}
                  </p>
                  <p className="small num">
                    <b>{c.posts}</b> posts, {c.scheduled} scheduled, {c.published} published
                  </p>
                  <progress max={Math.max(1, c.posts)} value={c.published} aria-label="Published share" />
                  <div className="row wrap">
                    <Link className="btn s" href={'/content?campaign=' + c.id}>
                      See posts
                    </Link>
                    {s.can('post.create') && (
                      <Link className="btn s" href={'/compose?campaign=' + c.id}>
                        Add a post
                      </Link>
                    )}
                    {can && (
                      <Btn small kind="quiet" onClick={() => setEdit(c)}>
                        Edit
                      </Btn>
                    )}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <Panel>
              <Empty title="No campaigns yet">Group posts under one goal, follow their progress, and report on them together.</Empty>
            </Panel>
          )
        }
      </Load>
      {edit && <CampaignForm c={edit} tz={tz} onClose={() => setEdit(null)} />}
    </>
  );
}
function CampaignForm({ c, tz, onClose }: { c: any; tz: string; onClose: () => void }) {
  const day = (t: number | null) => (t ? dayKey(t, tz) : ''),
    [f, set] = useState({ name: c.name, color: c.color, goal: c.goal, start: day(c.starts_at), end: day(c.ends_at), utm: c.utm ?? {} }),
    act = useAction(),
    team = useApi('/team'),
    [owner, setOwner] = useState(c.owner_id ?? '');
  return (
    <Modal
      title={c.id ? 'Edit campaign' : 'New campaign'}
      onClose={onClose}
      foot={
        <>
          {c.id && (
            <Btn
              kind="danger"
              onClick={async () => {
                if (await confirm({ title: `Delete “${c.name}”?`, body: 'Its posts are kept.', action: 'Delete', danger: true }))
                  act.run('d', async () => {
                    await api.del('/campaigns/' + c.id);
                    refresh('/campaigns');
                    onClose();
                  });
              }}
            >
              Delete
            </Btn>
          )}
          <Btn
            kind="primary"
            busy={act.busy === 's'}
            disabled={!f.name.trim()}
            onClick={() =>
              act.run(
                's',
                async () => {
                  const b = {
                    name: f.name,
                    color: f.color,
                    goal: f.goal,
                    ownerId: owner || null,
                    startsAt: f.start ? zonedToUtc(f.start + 'T00:00', tz) : null,
                    endsAt: f.end ? zonedToUtc(f.end + 'T23:59', tz) : null,
                    utm: f.utm,
                  };
                  await (c.id ? api.patch('/campaigns/' + c.id, b) : api.post('/campaigns', b));
                  refresh('/campaigns');
                  onClose();
                },
                'Campaign saved',
              )
            }
          >
            Save
          </Btn>
        </>
      }
    >
      <Field label="Name">
        <Input value={f.name} onValue={(name) => set({ ...f, name })} />
      </Field>
      <Field label="Goal">
        <textarea className="in" value={f.goal} onChange={(e) => set({ ...f, goal: e.target.value })} />
      </Field>
      <div className="cols2">
        <Field label="Starts">
          <Input type="date" value={f.start} onValue={(start) => set({ ...f, start })} />
        </Field>
        <Field label="Ends">
          <Input type="date" min={f.start} value={f.end} onValue={(end) => set({ ...f, end })} />
        </Field>
        <Field label="Owner">
          <Pick
            value={owner}
            options={[['', 'Me'], ...(team.data?.members ?? []).map((m: any) => [m.id, m.name] as [string, string])]}
            onValue={setOwner}
          />
        </Field>
        <Field label="Colour">
          <Input type="color" value={f.color} onValue={(color) => set({ ...f, color })} />
        </Field>
      </div>
    </Modal>
  );
}
