import { useEffect, useState } from 'react';
import { useSearch } from 'wouter';
import { Download, Plus, Trash2 } from 'lucide-react';
import { PERMISSIONS, TRIGGERS } from '../../../shared/platforms';
import { api, refresh, request, setWorkspace, useApi } from '../api';
import { Area, Btn, Checkbox, Copy, Field, Head, Input, Load, Modal, Note, Panel, Pick, Tabs, confirm, toast, useAction } from '../ui';
import { ago, download, useSession, zones } from '../util';

type Tab = 'workspace' | 'profile' | 'ai' | 'brands' | 'developers' | 'data' | 'new';
const zone = (): [string, string][] => zones().map((z) => [z, z.replace(/_/g, ' ')]);
export default function Settings() {
  const s = useSession(),
    want = new URLSearchParams(useSearch()).get('tab') as Tab,
    admin = s.can('settings.manage'),
    [tab, setTab] = useState<Tab>(want || (admin ? 'workspace' : 'profile'));
  useEffect(() => {
    if (want) setTab(want);
  }, [want]);
  const tabs: [Tab, string][] = [
    ...(admin
      ? ([
          ['workspace', 'Workspace'],
          ['ai', 'AI'],
          ['brands', 'Brands'],
        ] as [Tab, string][])
      : []),
    ['profile', 'Your profile'],
    ['developers', 'API and webhooks'],
    ...(admin ? [['data', 'Your data'] as [Tab, string]] : []),
    ['new', 'New workspace'],
  ];
  return (
    <div className="page">
      <Head title="Settings" />
      <Tabs value={tab} onValue={setTab} tabs={tabs} />
      {tab === 'workspace' && admin ? (
        <Workspace />
      ) : tab === 'ai' && admin ? (
        <Ai />
      ) : tab === 'brands' && admin ? (
        <Brands />
      ) : tab === 'developers' ? (
        <Developers admin={admin} />
      ) : tab === 'data' && admin ? (
        <Data />
      ) : tab === 'new' ? (
        <NewWorkspace />
      ) : (
        <Profile />
      )}
    </div>
  );
}
function Workspace() {
  const s = useSession(),
    [f, set] = useState({
      name: s.ws.name,
      timezone: s.ws.timezone,
      requireApproval: !!s.ws.settings.requireApproval,
      agentsCanSchedule: !!s.ws.settings.agentsCanSchedule,
    }),
    act = useAction();
  return (
    <Panel title="Workspace">
      <form
        className="stack"
        style={{ maxWidth: 560 }}
        onSubmit={(e) => {
          e.preventDefault();
          act.run(
            's',
            async () => {
              await api.patch('/workspace', f);
              await s.reload();
            },
            'Settings saved',
          );
        }}
      >
        <Field label="Name">
          <Input required maxLength={80} value={f.name} onValue={(name) => set({ ...f, name })} />
        </Field>
        <Field label="Time zone" hint="Used for the planner, queue times and daily figures">
          <Pick value={f.timezone} options={zone()} onValue={(timezone) => set({ ...f, timezone })} />
        </Field>
        <Checkbox checked={f.requireApproval} onValue={(requireApproval) => set({ ...f, requireApproval })}>
          Posts by people who cannot approve must be approved before they go out
        </Checkbox>
        <Checkbox checked={f.agentsCanSchedule} onValue={(agentsCanSchedule) => set({ ...f, agentsCanSchedule })}>
          AI agents may schedule posts without asking first
        </Checkbox>
        <div>
          <Btn type="submit" kind="primary" busy={!!act.busy}>
            Save
          </Btn>
        </div>
      </form>
    </Panel>
  );
}
function Profile() {
  const s = useSession(),
    [name, setName] = useState(s.user.name),
    [p, setP] = useState({ current: '', next: '' }),
    act = useAction();
  return (
    <div className="cols2">
      <Panel title="Your profile">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            act.run(
              'n',
              async () => {
                await api.post('/me', { name });
                await s.reload();
              },
              'Saved',
            );
          }}
        >
          <Field label="Name">
            <Input required maxLength={80} value={name} onValue={setName} />
          </Field>
          <Field label="Email">
            <Input readOnly value={s.user.email} />
          </Field>
          <div>
            <Btn type="submit" busy={act.busy === 'n'}>
              Save
            </Btn>
          </div>
        </form>
      </Panel>
      <Panel title="Password">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            act.run(
              'p',
              async () => {
                await api.post('/me/password', p);
                setP({ current: '', next: '' });
              },
              'Password changed. Other devices were signed out.',
            );
          }}
        >
          <Field label="Current password">
            <Input
              required
              type="password"
              autoComplete="current-password"
              value={p.current}
              onValue={(current) => setP({ ...p, current })}
            />
          </Field>
          <Field label="New password" hint="At least 10 characters">
            <Input
              required
              minLength={10}
              type="password"
              autoComplete="new-password"
              value={p.next}
              onValue={(next) => setP({ ...p, next })}
            />
          </Field>
          <div>
            <Btn type="submit" busy={act.busy === 'p'}>
              Change password
            </Btn>
          </div>
        </form>
      </Panel>
    </div>
  );
}
function Ai() {
  const q = useApi('/ai');
  return <Load q={q}>{(d) => <AiForm d={d} />}</Load>;
}
function AiForm({ d }: { d: any }) {
  const list = d.providers.filter((p: any) => p.id !== 'workers' || d.hosted),
    first = d.providers.find((p: any) => p.id === d.provider) ?? list[0],
    [f, set] = useState({ provider: first.id, model: d.model ?? first.model, base: d.base ?? first.base, key: '' }),
    act = useAction(),
    [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null),
    cur = d.providers.find((p: any) => p.id === f.provider);
  return (
    <Panel title="AI provider">
      <form
        className="stack"
        style={{ maxWidth: 600 }}
        onSubmit={(e) => {
          e.preventDefault();
          setMsg(null);
          act.run('s', async () => {
            await api.put('/ai', { ...f, key: f.key || undefined });
            set((x) => ({ ...x, key: '' }));
            try {
              await api.post('/ai/test');
              setMsg({ ok: true, t: 'Saved. The model answered.' });
            } catch (x: any) {
              setMsg({ ok: false, t: 'Saved, but the test failed: ' + x.message });
            }
            refresh('/ai');
          });
        }}
      >
        {d.configured && !msg && (
          <Note kind="good">
            {first.name} is in use. {d.callsToday} requests today.
          </Note>
        )}
        {msg && <Note kind={msg.ok ? 'good' : 'bad'}>{msg.t}</Note>}
        <Field label="Provider">
          <Pick
            value={f.provider}
            options={list.map((p: any) => [p.id, p.name])}
            onValue={(id) => {
              const p = d.providers.find((x: any) => x.id === id);
              set({ provider: id, model: p.model, base: p.base, key: '' });
            }}
          />
        </Field>
        <p className="hint">{cur.note}</p>
        <Field label="Model">
          <Input required value={f.model} onValue={(model) => set({ ...f, model })} />
        </Field>
        {f.provider !== 'workers' && (
          <Field label="Service address">
            <Input type="url" value={f.base} onValue={(base) => set({ ...f, base })} />
          </Field>
        )}
        {f.provider !== 'workers' && (
          <Field
            label={cur.needsKey ? 'API key' : 'API key (if it needs one)'}
            hint={
              d.hasKey && d.provider === f.provider
                ? 'A key is saved. Leave this empty to keep it.'
                : 'Stored encrypted and never shown again'
            }
          >
            <Input type="password" autoComplete="new-password" value={f.key} onValue={(key) => set({ ...f, key })} />
          </Field>
        )}
        <div>
          <Btn type="submit" kind="primary" busy={!!act.busy}>
            Save and test
          </Btn>
        </div>
      </form>
    </Panel>
  );
}
function Brands() {
  const q = useApi<any[]>('/brands'),
    [e, set] = useState<any>(null),
    act = useAction();
  return (
    <Panel
      title="Brands"
      action={
        <Btn icon={<Plus size={16} />} onClick={() => set({ name: '', color: '#257de0', voice: '' })}>
          New brand
        </Btn>
      }
    >
      <Load q={q}>
        {(l) => (
          <div className="list">
            {l.map((b: any) => (
              <div key={b.id} className="row">
                <i style={{ width: 22, height: 22, borderRadius: 7, background: b.color }} />
                <div className="grow">
                  <b>{b.name}</b>
                  <div className="small muted clamp">{b.voice || 'No voice described'}</div>
                </div>
                <Btn small onClick={() => set(b)}>
                  Edit
                </Btn>
              </div>
            ))}
          </div>
        )}
      </Load>
      {e && (
        <Modal
          title={e.id ? 'Edit brand' : 'New brand'}
          onClose={() => set(null)}
          foot={
            <>
              {e.id && (q.data?.length ?? 0) > 1 && (
                <Btn
                  kind="danger"
                  onClick={async () => {
                    if (
                      await confirm({ title: `Delete “${e.name}”?`, body: 'Its accounts stay connected.', action: 'Delete', danger: true })
                    )
                      act.run('d', async () => {
                        await api.del('/brands/' + e.id);
                        refresh('/brands', '/accounts');
                        set(null);
                      });
                  }}
                >
                  Delete
                </Btn>
              )}
              <Btn
                kind="primary"
                busy={!!act.busy}
                disabled={!e.name.trim()}
                onClick={() =>
                  act.run(
                    's',
                    async () => {
                      const b = { name: e.name, color: e.color, voice: e.voice };
                      await (e.id ? api.patch('/brands/' + e.id, b) : api.post('/brands', b));
                      refresh('/brands');
                      set(null);
                    },
                    'Brand saved',
                  )
                }
              >
                Save
              </Btn>
            </>
          }
        >
          <div className="cols2">
            <Field label="Name">
              <Input maxLength={80} value={e.name} onValue={(name) => set({ ...e, name })} />
            </Field>
            <Field label="Colour">
              <Input type="color" value={e.color} onValue={(color) => set({ ...e, color })} />
            </Field>
          </div>
          <Field label="Voice" hint="The AI tools follow this">
            <Area
              maxLength={2000}
              placeholder="Warm, short sentences, no slang. We say “guests”, never “customers”."
              value={e.voice}
              onValue={(voice) => set({ ...e, voice })}
            />
          </Field>
        </Modal>
      )}
    </Panel>
  );
}
function Developers({ admin }: { admin: boolean }) {
  const s = useSession(),
    keys = useApi<any[]>('/keys'),
    hooks = useApi<any[]>('/webhooks'),
    act = useAction(),
    [nk, setNk] = useState<any>(null),
    [nh, setNh] = useState<any>(null),
    [made, setMade] = useState<{ title: string; v: string } | null>(null),
    mcp = location.origin + '/mcp',
    own = PERMISSIONS.filter((p) => s.can(p[0]));
  return (
    <>
      <Panel
        title="API keys"
        action={
          <Btn
            icon={<Plus size={16} />}
            onClick={() =>
              setNk({ name: '', permissions: own.map((p) => p[0]).filter((p) => ['post.create', 'analytics.view'].includes(p)) })
            }
          >
            New key
          </Btn>
        }
      >
        <p className="muted" style={{ marginBottom: 12 }}>
          Send the key as <code>Authorization: Bearer</code> to <code>{location.origin}/api</code>. A key can never do more than you can.
        </p>
        <Load q={keys}>
          {(l) =>
            l.length ? (
              <div className="list">
                {l.map((k: any) => (
                  <div key={k.id} className="row wrap">
                    <b>{k.name}</b>
                    <code>{k.prefix}…</code>
                    <span className="muted small grow">Last used {ago(k.last_used_at)}</span>
                    <Btn
                      small
                      kind="quiet"
                      icon={<Trash2 size={16} />}
                      aria-label={'Delete ' + k.name}
                      onClick={async () => {
                        if (
                          await confirm({
                            title: `Delete “${k.name}”?`,
                            body: 'Anything that uses this key stops working at once.',
                            action: 'Delete',
                            danger: true,
                          })
                        )
                          act.run('d', async () => {
                            await api.del('/keys/' + k.id);
                            refresh('/keys');
                          });
                      }}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted">No keys yet.</p>
            )
          }
        </Load>
      </Panel>
      <Panel title="Connect an AI assistant (MCP)">
        <p>
          Assistants that support the Model Context Protocol can read your analytics and prepare or schedule posts. Use this address with an
          API key as the bearer token.
        </p>
        <div className="row wrap" style={{ marginTop: 12 }}>
          <code>{mcp}</code>
          <Copy text={mcp} />
        </div>
      </Panel>
      <Panel
        title="Webhooks"
        action={
          admin && (
            <Btn icon={<Plus size={16} />} onClick={() => setNh({ url: '', events: ['post.published', 'post.failed'] })}>
              New webhook
            </Btn>
          )
        }
      >
        <p className="muted" style={{ marginBottom: 12 }}>
          Thira calls your address when something happens and signs each call with <code>x-thira-signature</code>.
        </p>
        <Load q={hooks}>
          {(l) =>
            l.length ? (
              <div className="list">
                {l.map((h: any) => (
                  <div key={h.id} className="row wrap">
                    <div className="grow">
                      <code>{h.url}</code>
                      <div className="small muted">
                        {h.events.join(', ')}
                        {h.last_status && ` · last answer ${h.last_status}`}
                      </div>
                    </div>
                    {admin && (
                      <Btn
                        small
                        kind="quiet"
                        icon={<Trash2 size={16} />}
                        aria-label="Delete webhook"
                        onClick={async () => {
                          if (await confirm({ title: 'Delete this webhook?', action: 'Delete', danger: true }))
                            act.run('d', async () => {
                              await api.del('/webhooks/' + h.id);
                              refresh('/webhooks');
                            });
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted">No webhooks yet.</p>
            )
          }
        </Load>
      </Panel>
      {nk && (
        <Modal
          title="New API key"
          onClose={() => setNk(null)}
          foot={
            <Btn
              kind="primary"
              busy={!!act.busy}
              disabled={!nk.name.trim() || !nk.permissions.length}
              onClick={() =>
                act.run('k', async () => {
                  const r = await api.post('/keys', nk);
                  refresh('/keys');
                  setNk(null);
                  setMade({ title: 'Your new API key', v: r.key });
                })
              }
            >
              Create key
            </Btn>
          }
        >
          <Field label="Name">
            <Input value={nk.name} maxLength={80} onValue={(name) => setNk({ ...nk, name })} />
          </Field>
          <div className="stack s">
            {own.map(([k, l]) => (
              <Checkbox
                key={k}
                checked={nk.permissions.includes(k)}
                onValue={(v) => setNk({ ...nk, permissions: v ? [...nk.permissions, k] : nk.permissions.filter((x: string) => x !== k) })}
              >
                {l}
              </Checkbox>
            ))}
          </div>
        </Modal>
      )}
      {nh && (
        <Modal
          title="New webhook"
          onClose={() => setNh(null)}
          foot={
            <Btn
              kind="primary"
              busy={!!act.busy}
              disabled={!nh.url || !nh.events.length}
              onClick={() =>
                act.run('h', async () => {
                  const r = await api.post('/webhooks', nh);
                  refresh('/webhooks');
                  setNh(null);
                  setMade({ title: 'Webhook signing secret', v: r.secret });
                })
              }
            >
              Create webhook
            </Btn>
          }
        >
          <Field label="Address">
            <Input type="url" placeholder="https://" value={nh.url} onValue={(url) => setNh({ ...nh, url })} />
          </Field>
          <div className="stack s">
            {TRIGGERS.filter((t) => t[0] !== 'webhook.received').map(([k, l]) => (
              <Checkbox
                key={k}
                checked={nh.events.includes(k)}
                onValue={(v) => setNh({ ...nh, events: v ? [...nh.events, k] : nh.events.filter((x: string) => x !== k) })}
              >
                {l}
              </Checkbox>
            ))}
          </div>
        </Modal>
      )}
      {made && (
        <Modal
          title={made.title}
          onClose={() => setMade(null)}
          foot={
            <Btn kind="primary" onClick={() => setMade(null)}>
              I have saved it
            </Btn>
          }
        >
          <Note kind="warn">Copy it now. It is not shown again.</Note>
          <code>{made.v}</code>
          <div>
            <Copy text={made.v} />
          </div>
        </Modal>
      )}
    </>
  );
}
function Data() {
  const s = useSession(),
    act = useAction(),
    [open, setOpen] = useState(false),
    [name, setName] = useState('');
  return (
    <>
      <Panel title="Export">
        <p className="muted" style={{ marginBottom: 14 }}>
          Posts, campaigns, analytics, competitors, links and settings as one JSON file. Access tokens and passwords are never included.
        </p>
        <Btn
          icon={<Download size={16} />}
          busy={act.busy === 'e'}
          onClick={() =>
            act.run('e', async () => {
              download('thira-export.json', await (await request('GET', '/export')).blob());
            })
          }
        >
          Export workspace
        </Btn>
      </Panel>
      {s.can('team.manage') && (
        <Panel title="Delete workspace">
          <p className="muted" style={{ marginBottom: 14 }}>
            Deletes every post, file, connection and statistic in “{s.ws.name}”. Posts that are already online stay online.
          </p>
          <Btn kind="danger" onClick={() => setOpen(true)}>
            Delete workspace
          </Btn>
        </Panel>
      )}
      {open && (
        <Modal
          title={`Delete “${s.ws.name}”?`}
          onClose={() => setOpen(false)}
          foot={
            <>
              <Btn onClick={() => setOpen(false)}>Keep it</Btn>
              <Btn
                kind="danger"
                disabled={name !== s.ws.name}
                busy={act.busy === 'd'}
                onClick={() =>
                  act.run('d', async () => {
                    await api.del('/workspace', { confirm: name });
                    setWorkspace('');
                    location.href = '/';
                  })
                }
              >
                Delete for good
              </Btn>
            </>
          }
        >
          <p>This cannot be undone. Export your data first if you may need it.</p>
          <Field label={`Type ${s.ws.name} to continue`}>
            <Input value={name} onValue={setName} />
          </Field>
        </Modal>
      )}
    </>
  );
}
function NewWorkspace() {
  const s = useSession(),
    [f, set] = useState({ name: '', timezone: s.ws.timezone }),
    act = useAction();
  return (
    <Panel title="New workspace">
      <p className="muted" style={{ marginBottom: 14 }}>
        Keep a client or project fully apart, with its own accounts, team and data.
      </p>
      <form
        className="stack"
        style={{ maxWidth: 460 }}
        onSubmit={(e) => {
          e.preventDefault();
          act.run('n', async () => {
            const r = await api.post('/workspaces', f);
            setWorkspace(r.id);
            toast('Workspace created');
            location.href = '/';
          });
        }}
      >
        <Field label="Name">
          <Input required maxLength={80} value={f.name} onValue={(name) => set({ ...f, name })} />
        </Field>
        <Field label="Time zone">
          <Pick value={f.timezone} options={zone()} onValue={(timezone) => set({ ...f, timezone })} />
        </Field>
        <div>
          <Btn type="submit" kind="primary" busy={!!act.busy}>
            Create workspace
          </Btn>
        </div>
      </form>
    </Panel>
  );
}
