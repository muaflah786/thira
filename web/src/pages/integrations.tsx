import { useEffect, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import {
  Activity,
  Check,
  CheckCircle2,
  ExternalLink,
  Minus,
  MoreHorizontal,
  Plug,
  RefreshCw,
  ShieldAlert,
  Unplug,
  XCircle,
} from 'lucide-react';
import { CAP_LABELS, CapKey, PLATFORMS, Platform } from '../../../shared/platforms';
import { api, refresh, useApi } from '../api';
import {
  AccountAvatar,
  Avatar,
  Btn,
  Checkbox,
  Copy,
  Empty,
  Field,
  Head,
  Input,
  Load,
  Mark,
  Menu,
  Modal,
  Note,
  Panel,
  Pick,
  Pill,
  Seg,
  confirm,
  pf,
  toast,
  useAction,
} from '../ui';
import { ago, useSession } from '../util';

export default function Integrations() {
  const s = useSession(),
    q = useApi<any[]>('/accounts', { every: 20000 }),
    apps = useApi('/integrations'),
    brands = useApi<any[]>('/brands'),
    sp = new URLSearchParams(useSearch()),
    [, go] = useLocation();
  const [setup, setSetup] = useState<Platform | null>(null),
    [diag, setDiag] = useState<any>(null),
    [note, setNote] = useState<{ bad: boolean; text: string } | null>(null),
    act = useAction(),
    can = s.can('account.manage'),
    choose = sp.get('choose');
  useEffect(() => {
    const c = sp.get('connected'),
      e = sp.get('error');
    if (c || e) {
      setNote({ bad: !!e, text: e ?? `${pf(c!)?.name ?? 'The account'} is connected.` });
      refresh('/accounts');
      go('/integrations', { replace: true });
    }
  }, []);
  const appOf = (p: string) => apps.data?.apps.find((a: any) => a.platform === p);
  const signIn = (p: Platform) =>
    act.run(p.id, async () => {
      try {
        location.href = (await api.post(`/oauth/${p.id}/start`, {})).url;
        await new Promise((r) => setTimeout(r, 4000));
      } catch (e: any) {
        if (e.code === 'app_required') return setSetup(p);
        throw e;
      }
    });
  return (
    <div className="page">
      <Head title="Integrations" sub="Connect your accounts and see exactly what each network allows." />
      {note && <Note kind={note.bad ? 'bad' : 'good'}>{note.text}</Note>}
      {q.data && q.data.length > 0 && (
        <Panel title="Connected accounts" flush>
          <div className="list pad">
            {q.data.map((a) => (
              <div key={a.id} className="row wrap">
                <AccountAvatar a={a} size={40} />
                <div className="grow" style={{ minWidth: 180 }}>
                  <b>{a.name}</b>
                  <div className="muted small">
                    {pf(a.platform).name}
                    {a.username && ` · ${a.username}`} · updated {ago(a.last_sync_at)}
                  </div>
                  {a.last_error && (
                    <div className="small" style={{ color: 'var(--bad)' }}>
                      {a.last_error}
                    </div>
                  )}
                </div>
                {a.status === 'connected' ? (
                  <Pill kind={a.last_error ? 'warn' : 'good'} icon={<CheckCircle2 size={13} />}>
                    {a.last_error ? 'Partly working' : 'Connected'}
                  </Pill>
                ) : (
                  <Pill kind="bad" icon={<ShieldAlert size={13} />}>
                    Sign-in expired
                  </Pill>
                )}
                {can && (
                  <>
                    {a.status !== 'connected' && (
                      <Btn
                        small
                        kind="primary"
                        onClick={() => (pf(a.platform).auth === 'oauth' ? signIn(pf(a.platform)) : setSetup(pf(a.platform)))}
                      >
                        Reconnect
                      </Btn>
                    )}
                    {(brands.data?.length ?? 0) > 1 && (
                      <Pick
                        aria-label={'Brand for ' + a.name}
                        style={{ width: 'auto' }}
                        value={a.brand_id ?? ''}
                        options={brands.data!.map((b) => [b.id, b.name])}
                        onValue={(brandId) =>
                          act.run('b', async () => {
                            await api.patch('/accounts/' + a.id, { brandId });
                            refresh('/accounts');
                          })
                        }
                      />
                    )}
                    <Btn
                      small
                      icon={<Activity size={15} />}
                      busy={act.busy === 'd' + a.id}
                      onClick={() => act.run('d' + a.id, async () => setDiag({ a, r: await api.post(`/accounts/${a.id}/diagnose`) }))}
                    >
                      Test
                    </Btn>
                    <Menu label={'More for ' + a.name} icon={<MoreHorizontal size={18} />}>
                      <button
                        onClick={() =>
                          act.run(
                            's',
                            async () => {
                              await api.post(`/accounts/${a.id}/sync`);
                              setTimeout(() => refresh('/accounts'), 3000);
                            },
                            'Updating the figures',
                          )
                        }
                      >
                        <RefreshCw size={16} />
                        Update figures now
                      </button>
                      <button
                        className="danger"
                        onClick={async () => {
                          if (
                            await confirm({
                              title: `Disconnect ${a.name}?`,
                              body: 'Its scheduled posts will not go out, and its stored figures are deleted. Posts that are already online stay online.',
                              action: 'Disconnect',
                              danger: true,
                            })
                          )
                            act.run(
                              'x',
                              async () => {
                                await api.del('/accounts/' + a.id);
                                refresh('/accounts', '/overview');
                              },
                              'Disconnected',
                            );
                        }}
                      >
                        <Unplug size={16} />
                        Disconnect
                      </button>
                    </Menu>
                  </>
                )}
              </div>
            ))}
          </div>
        </Panel>
      )}
      {can &&
        [
          [
            'Ready in a minute',
            'Uses a key from your own account. No developer app and no review.',
            PLATFORMS.filter((p) => p.auth === 'credentials'),
          ],
          [
            'Needs your own developer app',
            'These networks only accept registered apps. Creating one is free, except on X, which charges for every request.',
            PLATFORMS.filter((p) => p.auth === 'oauth'),
          ],
        ].map(([title, sub, l]: any) => (
          <Panel key={title} title={title}>
            <p className="muted" style={{ marginBottom: 14 }}>
              {sub}
            </p>
            <div className="cols3">
              {l.map((p: Platform) => {
                const n = q.data?.filter((a) => a.platform === p.id).length,
                  ap = appOf(p.id);
                return (
                  <section
                    key={p.id}
                    className="stack s"
                    style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 15, alignContent: 'space-between' }}
                  >
                    <div className="stack s">
                      <div className="row">
                        <Mark p={p.id} size={27} />
                        <b className="grow">{p.name}</b>
                        {!!n && <span className="muted small">{n} connected</span>}
                      </div>
                      <p className="small muted">{p.note}</p>
                    </div>
                    <div className="row wrap">
                      {p.auth === 'credentials' ? (
                        <Btn small onClick={() => setSetup(p)}>
                          Connect
                        </Btn>
                      ) : ap ? (
                        <>
                          <Btn small kind="primary" busy={act.busy === p.id} onClick={() => signIn(p)}>
                            Sign in
                          </Btn>
                          <Btn small kind="quiet" onClick={() => setSetup(p)}>
                            App settings
                          </Btn>
                        </>
                      ) : (
                        <Btn small onClick={() => setSetup(p)}>
                          Set up
                        </Btn>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          </Panel>
        ))}
      {q.data && !q.data.length && !can && (
        <Panel>
          <Empty icon={<Plug size={30} />} title="No accounts are connected">
            Ask someone who manages accounts to connect one.
          </Empty>
        </Panel>
      )}
      <Matrix />
      {setup && (
        <Setup
          p={setup}
          redirect={apps.data?.redirect}
          app={appOf(setup.id)}
          onClose={() => setSetup(null)}
          onSignIn={() => signIn(setup)}
        />
      )}
      {diag && (
        <Modal title={`Connection test: ${diag.a.name}`} onClose={() => setDiag(null)}>
          <div className="list">
            {diag.r.map((c: any) => (
              <div key={c.name} className="row top">
                {c.ok ? <CheckCircle2 size={19} color="var(--good)" /> : <XCircle size={19} color="var(--bad)" />}
                <div>
                  <b>{c.name}</b>
                  <p className="small muted">{c.message}</p>
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {choose && <Choose t={choose} onClose={() => go('/integrations', { replace: true })} />}
    </div>
  );
}
function Matrix() {
  const keys = Object.keys(CAP_LABELS) as CapKey[],
    [all, setAll] = useState<'all' | 'free'>('all');
  const cell = (v: string) =>
    v === 'yes' ? (
      <Check size={17} color="var(--good)" aria-label="Yes" />
    ) : v === 'review' ? (
      <ShieldAlert size={17} color="var(--warn)" aria-label="With conditions" />
    ) : (
      <Minus size={17} color="var(--ink-2)" opacity={0.5} aria-label="Not available" />
    );
  return (
    <Panel
      flush
      title="What each network allows"
      action={
        <Seg
          label="Networks"
          value={all}
          onValue={setAll}
          options={[
            ['all', 'All'],
            ['free', 'No app needed'],
          ]}
        />
      }
    >
      <div className="scroll">
        <table className="capmx">
          <thead>
            <tr>
              <th>Network</th>
              {keys.map((k) => (
                <th key={k}>{CAP_LABELS[k]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PLATFORMS.filter((p) => all === 'all' || p.auth === 'credentials').map((p) => (
              <tr key={p.id}>
                <td>
                  <span className="row">
                    <Mark p={p.id} size={19} />
                    {p.name}
                  </span>
                </td>
                {keys.map((k) => (
                  <td key={k}>{cell(p.caps[k])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row wrap small muted" style={{ padding: '12px 18px' }}>
        <span className="row" style={{ gap: 5 }}>
          <Check size={15} color="var(--good)" />
          Available
        </span>
        <span className="row" style={{ gap: 5 }}>
          <ShieldAlert size={15} color="var(--warn)" />
          Needs the network’s review or payment
        </span>
        <span className="row" style={{ gap: 5 }}>
          <Minus size={15} />
          Not offered by the network, or not supported by Thira yet
        </span>
      </div>
    </Panel>
  );
}
function Setup({
  p,
  redirect,
  app,
  onClose,
  onSignIn,
}: {
  p: Platform;
  redirect?: string;
  app: any;
  onClose: () => void;
  onSignIn: () => void;
}) {
  const oauth = p.auth === 'oauth',
    s = useSession(),
    [f, set] = useState<Record<string, string>>(() =>
      oauth
        ? { clientId: app?.clientId ?? '', secret: '', ...app?.extra }
        : Object.fromEntries((p.credentialFields ?? []).map((x) => [x.key, String(x.default ?? '')])),
    ),
    act = useAction(),
    [err, setErr] = useState('');
  const secret = (k: string) => ['password', 'token', 'secret', 'url'].includes(k),
    manage = s.can('settings.manage');
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    act.run('c', async () => {
      try {
        if (oauth) {
          const { clientId, secret: sec, ...extra } = f;
          await api.put(`/integrations/${p.id}/app`, { clientId, secret: sec, extra });
          refresh('/integrations');
          onSignIn();
        } else {
          const a = await api.post('/accounts/connect', { platform: p.id, fields: f });
          toast(`${a.name} is connected`);
          refresh('/accounts', '/overview');
          onClose();
        }
      } catch (x: any) {
        setErr(x.message);
      }
    });
  };
  return (
    <Modal title={oauth ? `Set up ${p.name}` : `Connect ${p.name}`} onClose={onClose}>
      <p>{p.note}</p>
      <ol className="stack s" style={{ margin: 0, paddingLeft: 20 }}>
        {p.setup.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ol>
      <div>
        <a className="btn s" href={p.setupUrl} target="_blank" rel="noreferrer">
          <ExternalLink size={14} />
          Open {new URL(p.setupUrl).hostname}
        </a>
      </div>
      {oauth && redirect && (
        <div className="stack s">
          <span className="label">Redirect address</span>
          <div className="row">
            <code className="grow">{redirect}</code>
            <Copy text={redirect} />
          </div>
        </div>
      )}
      {oauth && !manage ? (
        <Note>Someone who can change workspace settings has to add the app.</Note>
      ) : (
        <form className="stack" onSubmit={go} autoComplete="off">
          {(oauth
            ? [
                { key: 'clientId', label: p.id === 'tiktok' ? 'Client key' : 'Client or app id', required: true, hint: undefined },
                {
                  key: 'secret',
                  label: 'Client or app secret',
                  required: true,
                  hint: app ? 'Enter it again to change the settings' : undefined,
                },
                ...(p.extraAppFields ?? []),
              ]
            : p.credentialFields!
          ).map((x: any) => (
            <Field key={x.key} label={x.label} hint={x.hint}>
              <Input
                required={x.required}
                type={secret(x.key) ? 'password' : 'text'}
                autoComplete={secret(x.key) ? 'new-password' : 'off'}
                spellCheck={false}
                value={f[x.key] ?? ''}
                onValue={(v) => set({ ...f, [x.key]: v })}
              />
            </Field>
          ))}
          {err && <Note kind="bad">{err}</Note>}
          <p className="hint">Stored encrypted on your server. It is never shown again or sent anywhere except to {p.name}.</p>
          <div className="row wrap">
            <Btn type="submit" kind="primary" busy={act.busy === 'c'}>
              {oauth ? 'Save and sign in' : 'Connect'}
            </Btn>
            {app && (
              <Btn
                kind="quiet"
                onClick={() =>
                  act.run(
                    'r',
                    async () => {
                      await api.del(`/integrations/${p.id}/app`);
                      refresh('/integrations');
                      onClose();
                    },
                    'App removed',
                  )
                }
              >
                Remove app
              </Btn>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
function Choose({ t, onClose }: { t: string; onClose: () => void }) {
  const q = useApi('/oauth/pending/' + t),
    [ids, setIds] = useState<string[]>([]),
    act = useAction();
  useEffect(() => {
    if (q.data?.profiles.length === 1) setIds([q.data.profiles[0].id]);
  }, [q.data]);
  return (
    <Modal
      title="Choose the accounts to connect"
      onClose={onClose}
      foot={
        <Btn
          kind="primary"
          disabled={!ids.length}
          busy={!!act.busy}
          onClick={() =>
            act.run(
              'c',
              async () => {
                await api.post('/oauth/pending/' + t, { ids });
                refresh('/accounts', '/overview');
                onClose();
              },
              'Connected',
            )
          }
        >
          Connect {ids.length || ''}
        </Btn>
      }
    >
      <Load q={q}>
        {(d) => (
          <div className="list">
            {d.profiles.map((p: any) => (
              <Checkbox key={p.id} checked={ids.includes(p.id)} onValue={(v) => setIds(v ? [...ids, p.id] : ids.filter((x) => x !== p.id))}>
                <span className="row">
                  <Avatar src={p.avatar} name={p.name} />
                  <span>
                    <b>{p.name}</b>
                    {p.username && <span className="muted small"> {p.username}</span>}
                  </span>
                </span>
              </Checkbox>
            ))}
          </div>
        )}
      </Load>
    </Modal>
  );
}
