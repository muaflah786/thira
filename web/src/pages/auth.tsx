import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { api, setWorkspace, useApi } from '../api';
import { Btn, Field, Input, Note, Pick } from '../ui';
import { zones } from '../util';

export default function Auth({ user, onDone, noWorkspace }: { user: any; onDone: () => Promise<void>; noWorkspace?: boolean }) {
  const [loc, go] = useLocation(),
    invite = loc.startsWith('/invite/') ? loc.split('/')[2] : '',
    inv = useApi(invite ? '/invites/' + invite : null),
    cfg = useApi('/config');
  const [mode, setMode] = useState<'in' | 'up'>(invite ? 'up' : 'in'),
    [f, set] = useState({
      email: '',
      name: '',
      password: '',
      code: '',
      ws: '',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    }),
    [err, setErr] = useState(''),
    [busy, setBusy] = useState(false);
  const up = (p: Partial<typeof f>) => set((x) => ({ ...x, ...p }));
  useEffect(() => {
    if (inv.data) up({ email: inv.data.email });
  }, [inv.data]);
  useEffect(() => {
    document.title = 'Thira';
  }, []);
  const act = async (e: React.FormEvent | null, fn: () => Promise<any>) => {
    e?.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await fn();
      await onDone();
    } catch (x: any) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  };
  const signIn = (e: React.FormEvent) =>
    act(e, async () => {
      await api.post('/auth/login', { email: f.email, password: f.password });
      if (invite) {
        const r = await api.post(`/invites/${invite}/accept`);
        setWorkspace(r.workspaceId);
        go('/');
      }
    });
  const signUp = (e: React.FormEvent) =>
    act(e, async () => {
      const r = await api.post('/auth/register', {
        email: f.email,
        name: f.name,
        password: f.password,
        timezone: f.timezone,
        ...(f.code ? { code: f.code } : {}),
        ...(invite ? { invite } : {}),
      });
      setWorkspace(r.workspaceId);
      go(invite ? '/' : '/integrations');
    });
  const code = cfg.data?.signup === 'code' && !invite;
  return (
    <div className="auth">
      <section className="sea">
        <div className="brand" style={{ padding: 0 }}>
          <img src="/icon.svg" alt="" />
          Thira
        </div>
        <div>
          <h1>Your whole week of posts, in one place.</h1>
          <p style={{ marginTop: 16, maxWidth: '42ch', color: '#c6d5cf' }}>
            Plan and publish to every network, see what worked, and answer people without switching apps. Your accounts and data stay on
            your own server.
          </p>
        </div>
        <span />
        <svg className="wave" viewBox="0 0 800 300" preserveAspectRatio="none" aria-hidden>
          <path d="M0 170C120 170 150 60 300 60c130 0 160 90 130 130-30 36-90 30-96-6 20 110 190 110 466-20v136H0z" fill="#bd4224" />
          <path d="M0 236c130-50 210 34 350 20s250-70 450-26v70H0z" fill="#f4c04e" />
        </svg>
      </section>
      <section className="form">
        {noWorkspace ? (
          <form
            onSubmit={(e) =>
              act(e, async () => {
                const r = await api.post('/workspaces', { name: f.ws, timezone: f.timezone });
                setWorkspace(r.id);
              })
            }
          >
            <h2 style={{ fontSize: 25 }}>Create a workspace</h2>
            <p className="muted">You are signed in as {user.email}, but you do not belong to a workspace.</p>
            {err && <Note kind="bad">{err}</Note>}
            <Field label="Workspace name">
              <Input required value={f.ws} onValue={(ws) => up({ ws })} />
            </Field>
            <Btn kind="primary" type="submit" busy={busy}>
              Create workspace
            </Btn>
            <Btn kind="quiet" onClick={() => act(null, () => api.post('/auth/logout'))}>
              Sign out
            </Btn>
          </form>
        ) : invite && user ? (
          <form
            onSubmit={(e) =>
              act(e, async () => {
                const r = await api.post(`/invites/${invite}/accept`);
                setWorkspace(r.workspaceId);
                go('/');
              })
            }
          >
            <h2 style={{ fontSize: 25 }}>{inv.data ? `Join ${inv.data.workspace}` : 'Invitation'}</h2>
            {inv.error ? (
              <Note kind="bad">This invitation has expired or was already used.</Note>
            ) : (
              inv.data && (
                <p className="muted">
                  The invitation is for {inv.data.email}. You are signed in as {user.email}.
                </p>
              )
            )}
            {err && <Note kind="bad">{err}</Note>}
            <Btn kind="primary" type="submit" busy={busy} disabled={!inv.data}>
              Join the workspace
            </Btn>
            <Btn kind="quiet" onClick={() => go('/')}>
              Go to my workspace
            </Btn>
          </form>
        ) : (
          <form onSubmit={mode === 'in' ? signIn : signUp}>
            <h2 style={{ fontSize: 25 }}>{inv.data ? `Join ${inv.data.workspace}` : mode === 'in' ? 'Sign in' : 'Create your account'}</h2>
            {inv.error && <Note kind="bad">This invitation has expired or was already used. Ask for a new one.</Note>}
            {err && <Note kind="bad">{err}</Note>}
            {mode === 'up' && (
              <Field label="Your name">
                <Input required autoComplete="name" value={f.name} onValue={(name) => up({ name })} />
              </Field>
            )}
            <Field label="Email">
              <Input required type="email" autoComplete="email" readOnly={!!inv.data} value={f.email} onValue={(email) => up({ email })} />
            </Field>
            <Field label="Password" hint={mode === 'up' ? 'At least 10 characters' : undefined}>
              <Input
                required
                type="password"
                minLength={mode === 'up' ? 10 : undefined}
                autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
                value={f.password}
                onValue={(password) => up({ password })}
              />
            </Field>
            {mode === 'up' && !invite && (
              <Field label="Time zone">
                <Pick value={f.timezone} options={zones().map((z) => [z, z.replace(/_/g, ' ')])} onValue={(timezone) => up({ timezone })} />
              </Field>
            )}
            {mode === 'up' && code && (
              <Field label="Setup code" hint="Shown when this server was deployed. To join a team, use your invitation link instead.">
                <Input required value={f.code} autoComplete="off" onValue={(c) => up({ code: c })} />
              </Field>
            )}
            <Btn kind="primary" type="submit" busy={busy} disabled={!!invite && !inv.data && !inv.error}>
              {mode === 'in' ? 'Sign in' : 'Create account'}
            </Btn>
            <Btn
              kind="quiet"
              onClick={() => {
                setErr('');
                setMode(mode === 'in' ? 'up' : 'in');
              }}
            >
              {mode === 'in' ? 'Create an account' : 'I already have an account'}
            </Btn>
          </form>
        )}
      </section>
    </div>
  );
}
