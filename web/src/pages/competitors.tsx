import { useState } from 'react';
import { Plus, RefreshCw, Swords, Trash2 } from 'lucide-react';
import { PLATFORMS } from '../../../shared/platforms';
import { api, refresh, useApi } from '../api';
import { Bars, COLORS, TimeChart } from '../charts';
import { AccountAvatar, Btn, Empty, Field, Head, Input, Load, Modal, Note, Panel, Pick, confirm, pf, useAction } from '../ui';
import { FORMAT, NA, ago, num, signed, useSession } from '../util';
const HINT: Record<string, string> = {
  bluesky: 'name.bsky.social',
  mastodon: 'name@server.social',
  youtube: '@handle or channel address',
  instagram: 'Professional account name. Needs one connected Instagram account.',
  twitch: 'Channel name',
  x: 'Handle. Uses your paid X credits.',
};

export default function Competitors() {
  const s = useSession(),
    q = useApi<any[]>('/competitors', { every: 20000 }),
    mine = useApi('/analytics'),
    [add, setAdd] = useState(false),
    [group, setGroup] = useState(''),
    [open, setOpen] = useState<any>(null),
    act = useAction(),
    can = s.can('competitor.manage'),
    groups = [...new Set((q.data ?? []).map((c) => c.group_name).filter(Boolean))] as string[],
    list = (q.data ?? []).filter((c) => !group || c.group_name === group);
  const own = (mine.data?.accounts ?? [])
    .filter((a: any) => list.some((c) => c.platform === a.platform))
    .map((a: any) => ({
      name: a.name + ' (you)',
      platform: a.platform,
      followers: a.followers,
      postsPerWeek: Math.round((a.posts / 30) * 70) / 10,
      avgInteractions: a.perPost,
      rate: a.rate,
      avatar_url: a.avatar_url,
      own: true,
    }));
  return (
    <div className="page">
      <Head title="Competitors" sub="Public figures from networks that share them. Private data and paid reach are never estimated.">
        {can && (
          <Btn kind="primary" icon={<Plus size={16} />} onClick={() => setAdd(true)}>
            Track an account
          </Btn>
        )}
      </Head>
      {groups.length > 0 && (
        <div className="chips">
          <button className="chip plain" aria-pressed={!group} onClick={() => setGroup('')}>
            All
          </button>
          {groups.map((g) => (
            <button key={g} className="chip plain" aria-pressed={group === g} onClick={() => setGroup(g)}>
              {g}
            </button>
          ))}
        </div>
      )}
      <Load q={q} h={260}>
        {() =>
          list.length ? (
            <>
              <Panel flush>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Account</th>
                        <th className="r">Followers</th>
                        <th className="r">30-day growth</th>
                        <th className="r">Posts a week</th>
                        <th className="r">Interactions per post</th>
                        <th className="r">Rate</th>
                        <th>Updated</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {[...own, ...list].map((c: any, i) => (
                        <tr key={c.id ?? 'o' + i} style={c.own ? { background: 'var(--accent-soft)' } : undefined}>
                          <td>
                            <div className="row">
                              <AccountAvatar a={{ ...c, name: c.name ?? c.handle }} size={32} />
                              <div>
                                {c.own ? (
                                  <b>{c.name}</b>
                                ) : (
                                  <button
                                    className="btn quiet s"
                                    style={{ padding: 0, minHeight: 0, textDecoration: 'underline' }}
                                    onClick={() => setOpen(c)}
                                  >
                                    {c.name ?? c.handle}
                                  </button>
                                )}
                                {c.last_error ? (
                                  <div className="small" style={{ color: 'var(--bad)' }}>
                                    {c.last_error}
                                  </div>
                                ) : (
                                  c.group_name && <div className="muted small">{c.group_name}</div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="r">{num(c.followers)}</td>
                          <td className="r">{c.own ? NA : signed(c.growth)}</td>
                          <td className="r">{num(c.postsPerWeek)}</td>
                          <td className="r">{num(c.avgInteractions)}</td>
                          <td className="r">{c.rate === null || c.rate === undefined ? NA : c.rate + '%'}</td>
                          <td className="small nowrap">{c.own ? '' : c.last_sync_at ? ago(c.last_sync_at) : 'Waiting…'}</td>
                          <td>
                            {can && !c.own && (
                              <div className="row">
                                <Btn
                                  small
                                  kind="quiet"
                                  icon={<RefreshCw size={15} />}
                                  busy={act.busy === c.id}
                                  aria-label={'Update ' + c.handle}
                                  onClick={() =>
                                    act.run(
                                      c.id,
                                      async () => {
                                        await api.post(`/competitors/${c.id}/sync`);
                                        setTimeout(() => refresh('/competitors'), 2500);
                                      },
                                      'Updating',
                                    )
                                  }
                                />
                                <Btn
                                  small
                                  kind="quiet"
                                  icon={<Trash2 size={15} />}
                                  aria-label={'Stop tracking ' + c.handle}
                                  onClick={async () => {
                                    if (
                                      await confirm({
                                        title: `Stop tracking ${c.name ?? c.handle}?`,
                                        body: 'Its history is deleted.',
                                        action: 'Stop tracking',
                                        danger: true,
                                      })
                                    )
                                      act.run('d', async () => {
                                        await api.del('/competitors/' + c.id);
                                        refresh('/competitors');
                                      });
                                  }}
                                />
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
              <div className="cols2">
                <Panel title="Followers">
                  <Bars
                    digits={0}
                    rows={[...own, ...list]
                      .filter((c: any) => c.followers !== null)
                      .sort((a: any, b: any) => b.followers - a.followers)
                      .slice(0, 12)
                      .map((c: any) => ({ label: c.name ?? c.handle, value: c.followers, color: c.own ? 'var(--c2)' : 'var(--c1)' }))}
                  />
                </Panel>
                <Panel title="Interactions per post">
                  <Bars
                    rows={[...own, ...list]
                      .filter((c: any) => c.avgInteractions !== null)
                      .sort((a: any, b: any) => b.avgInteractions - a.avgInteractions)
                      .slice(0, 12)
                      .map((c: any) => ({ label: c.name ?? c.handle, value: c.avgInteractions, color: c.own ? 'var(--c2)' : 'var(--c1)' }))}
                  />
                </Panel>
              </div>
            </>
          ) : (
            <Panel>
              <Empty
                icon={<Swords size={30} />}
                title="Nobody is tracked yet"
                action={
                  can && (
                    <Btn kind="primary" onClick={() => setAdd(true)}>
                      Track an account
                    </Btn>
                  )
                }
              >
                Bluesky and Mastodon accounts can be tracked without connecting anything.
              </Empty>
            </Panel>
          )
        }
      </Load>
      {add && <Add groups={groups} onClose={() => setAdd(false)} />}
      {open && <Detail c={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
function Add({ onClose, groups }: { onClose: () => void; groups: string[] }) {
  const [f, set] = useState({ platform: 'bluesky', handle: '', group: '' }),
    act = useAction();
  return (
    <Modal
      title="Track an account"
      onClose={onClose}
      foot={
        <Btn
          kind="primary"
          busy={!!act.busy}
          disabled={!f.handle.trim()}
          onClick={() =>
            act.run(
              'a',
              async () => {
                await api.post('/competitors', f);
                refresh('/competitors');
                setTimeout(() => refresh('/competitors'), 3000);
                onClose();
              },
              'Collecting public figures',
            )
          }
        >
          Track
        </Btn>
      }
    >
      <Field label="Network">
        <Pick
          value={f.platform}
          options={PLATFORMS.filter((p) => p.caps.competitors !== 'no').map((p) => [p.id, p.name])}
          onValue={(platform) => set({ ...f, platform })}
        />
      </Field>
      <Field label="Account" hint={HINT[f.platform]}>
        <Input value={f.handle} onValue={(handle) => set({ ...f, handle })} />
      </Field>
      <Field label="Group" hint="Optional, to compare similar accounts">
        <Input list="groups" value={f.group} onValue={(group) => set({ ...f, group })} />
      </Field>
      <datalist id="groups">
        {groups.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
      <Note>TikTok, LinkedIn, Facebook, Threads and Pinterest do not let apps read other accounts’ figures.</Note>
    </Modal>
  );
}
function Detail({ c, onClose }: { c: any; onClose: () => void }) {
  const h = c.history.filter((x: any) => x.followers !== null);
  return (
    <Modal wide title={`${c.name ?? c.handle} on ${pf(c.platform).name}`} onClose={onClose}>
      {h.length > 1 ? (
        <TimeChart
          label="Followers"
          days={h.map((x: any) => x.day)}
          series={[{ name: 'Followers', color: COLORS[0], values: h.map((x: any) => x.followers) }]}
        />
      ) : (
        <Note>The follower line starts after the second daily update.</Note>
      )}
      <div className="cols2">
        <div className="stack s">
          <h3>Formats in the last 30 days</h3>
          {c.formats.length ? (
            <Bars digits={0} rows={c.formats.map(([k, n]: any) => ({ label: FORMAT[k] ?? k, value: n }))} />
          ) : (
            <p className="muted">No recent posts.</p>
          )}
        </div>
        <div className="stack s">
          <h3>Hashtags</h3>
          {c.hashtags.length ? (
            <div className="chips">
              {c.hashtags.map(([t, n]: any) => (
                <span key={t} className="chip plain">
                  {t}
                  <b>{n}</b>
                </span>
              ))}
            </div>
          ) : (
            <p className="muted">No hashtags in recent posts.</p>
          )}
        </div>
      </div>
      <div className="stack s">
        <h3>Best recent posts</h3>
        <div className="list">
          {c.top.map((p: any) => (
            <div key={p.remote_id} className="row top">
              <a className="grow clamp" style={{ color: 'inherit' }} href={p.url} target="_blank" rel="noreferrer">
                {p.text || 'Media post'}
              </a>
              <b className="num">{num(p.interactions)}</b>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
