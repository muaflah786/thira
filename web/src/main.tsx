import { Component, lazy, ReactNode, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Link, Redirect, Route, Switch, useLocation } from 'wouter';
import {
  BarChart3,
  Bell,
  Bot,
  CalendarDays,
  FileText,
  Images,
  Inbox,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu as MenuIcon,
  Moon,
  PenLine,
  Plug,
  Send,
  Settings,
  Sun,
  Swords,
  Users,
  Workflow,
  ClipboardList,
} from 'lucide-react';
import { api, getWorkspace, refresh, setWorkspace, useApi } from './api';
import { Btn, ConfirmHost, Empty, Menu, Note, Skel, ToastHost, fail } from './ui';
import { Session, SessionCtx, Workspace, ago, cx, useSession } from './util';
import { composeKey } from './compose-key';
import Auth from './pages/auth';
import './styles.css';

const P = {
  overview: lazy(() => import('./pages/overview')),
  planner: lazy(() => import('./pages/planner')),
  content: lazy(() => import('./pages/content')),
  compose: lazy(() => import('./pages/compose')),
  media: lazy(() => import('./pages/media')),
  publish: lazy(() => import('./pages/publish')),
  analytics: lazy(() => import('./pages/analytics')),
  competitors: lazy(() => import('./pages/competitors')),
  inbox: lazy(() => import('./pages/inbox')),
  ai: lazy(() => import('./pages/ai')),
  automation: lazy(() => import('./pages/automation')),
  reports: lazy(() => import('./pages/reports')),
  bio: lazy(() => import('./pages/bio')),
  integrations: lazy(() => import('./pages/integrations')),
  team: lazy(() => import('./pages/team')),
  settings: lazy(() => import('./pages/settings')),
};
const NAV: ([string, string, any, string?] | null)[] = [
  ['/', 'Overview', LayoutDashboard],
  ['/planner', 'Planner', CalendarDays],
  ['/content', 'Content', FileText],
  ['/media', 'Media library', Images],
  ['/publish', 'Publish', Send],
  null,
  ['/analytics', 'Analytics', BarChart3, 'analytics.view'],
  ['/competitors', 'Competitors', Swords, 'analytics.view'],
  ['/reports', 'Reports', ClipboardList, 'analytics.view'],
  ['/inbox', 'Inbox', Inbox],
  null,
  ['/ai', 'AI Studio', Bot],
  ['/automation', 'Automation', Workflow],
  ['/link-in-bio', 'Link in bio', Link2],
  null,
  ['/integrations', 'Integrations', Plug],
  ['/team', 'Team', Users],
  ['/settings', 'Settings', Settings],
];
const applyTheme = (t: string | null) => {
  document.documentElement.dataset.theme = t ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
};
applyTheme(localStorage.getItem('thira.theme'));

function Shell({ children }: { children: ReactNode }) {
  const s = useSession(),
    [loc, go] = useLocation(),
    [open, setOpen] = useState(false),
    inbox = useApi('/inbox?unread=1&status=open', { every: 90000 }),
    over = useApi('/overview', { every: 60000 }),
    [theme, setTheme] = useState(document.documentElement.dataset.theme);
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [loc]);
  const flip = () => {
    const t = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('thira.theme', t);
    applyTheme(t);
    setTheme(t);
  };
  const count: Record<string, number> = { '/inbox': inbox.data?.length ?? 0, '/publish': over.data?.failures.length ?? 0 };
  return (
    <div className={cx('shell', open && 'open')}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <aside className="side">
        <Link href="/" className="brand">
          <img src="/icon.svg" alt="" />
          Thira
        </Link>
        {s.can('post.create') && (
          <Link href="/compose" className="btn primary new">
            <PenLine size={16} />
            New post
          </Link>
        )}
        <nav aria-label="Main">
          {NAV.map((n, i) => {
            if (!n) return <hr key={i} />;
            const [h, l, I, perm] = n;
            if (perm && !s.can(perm)) return null;
            const on = h === '/' ? loc === '/' : loc.startsWith(h);
            return (
              <Link key={h} href={h} aria-current={on ? 'page' : undefined}>
                <I size={17} />
                {l}
                {!!count[h] && (
                  <span className="count" aria-label={`${count[h]} need attention`}>
                    {count[h] > 99 ? '99+' : count[h]}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        <div className="foot">
          <select
            aria-label="Workspace"
            value={s.ws.id}
            onChange={(e) => {
              if (e.target.value === '+') {
                go('/settings?tab=new');
                return;
              }
              setWorkspace(e.target.value);
              location.href = '/';
            }}
          >
            {s.workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
            <option value="+">New workspace…</option>
          </select>
        </div>
      </aside>
      <button className="backdrop" aria-label="Close menu" onClick={() => setOpen(false)} />
      <div>
        <header className="topbar">
          <Btn
            kind="quiet"
            className="menu-btn"
            icon={<MenuIcon size={20} />}
            aria-label="Open menu"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          />
          <span className="grow" />
          <Btn
            kind="quiet"
            icon={theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            aria-label={theme === 'dark' ? 'Use light colours' : 'Use dark colours'}
            onClick={flip}
          />
          <Bells />
          <Menu
            label="Your account"
            small={false}
            icon={
              <span className="avatar" style={{ width: 30, height: 30 }}>
                {s.user.name[0]?.toUpperCase()}
              </span>
            }
          >
            <div style={{ padding: '6px 10px 8px' }}>
              <b>{s.user.name}</b>
              <div className="muted small clip">{s.user.email}</div>
              <div className="muted small">{s.ws.role}</div>
            </div>
            <Link href="/settings?tab=profile">
              <Settings size={16} />
              Your profile
            </Link>
            <button
              onClick={() =>
                api.post('/auth/logout').then(() => {
                  location.href = '/';
                }, fail)
              }
            >
              <LogOut size={16} />
              Sign out
            </button>
          </Menu>
        </header>
        <main id="main" tabIndex={-1} style={{ outline: 'none' }}>
          {children}
        </main>
      </div>
    </div>
  );
}
function Bells() {
  const q = useApi<any[]>('/notifications', { every: 45000 }),
    n = q.data?.filter((x) => !x.read_at).length ?? 0;
  return (
    <Menu
      label={n ? `Notifications, ${n} new` : 'Notifications'}
      small={false}
      icon={
        <span style={{ position: 'relative', lineHeight: 0 }}>
          <Bell size={18} />
          {n > 0 && (
            <i style={{ position: 'absolute', top: -4, right: -4, width: 9, height: 9, borderRadius: 9, background: 'var(--accent)' }} />
          )}
        </span>
      }
    >
      <div style={{ width: 'min(360px, 86vw)', maxHeight: 440, overflowY: 'auto', padding: 8 }}>
        <div className="row between" style={{ marginBottom: 8 }}>
          <h3>Notifications</h3>
          {n > 0 && (
            <Btn small kind="quiet" onClick={() => api.post('/notifications/read').then(() => refresh('/notifications'), fail)}>
              Mark all read
            </Btn>
          )}
        </div>
        {q.data?.length ? (
          <div className="list">
            {q.data.slice(0, 30).map((x) => (
              <div key={x.id}>
                <Link
                  href={x.link ?? '/'}
                  style={{ color: 'inherit', textDecoration: 'none', display: 'block', opacity: x.read_at ? 0.72 : 1 }}
                >
                  <b>{x.title}</b>
                  <div className="muted small clamp">{x.body}</div>
                  <div className="muted small">{ago(x.at)}</div>
                </Link>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted small">Failures, approvals and new comments appear here.</p>
        )}
      </div>
    </Menu>
  );
}
class Guard extends Component<{ children: ReactNode; k: string }, { e: any }> {
  state = { e: null as any };
  static getDerivedStateFromError(e: any) {
    return { e };
  }
  componentDidUpdate(p: any) {
    if (p.k !== this.props.k && this.state.e) this.setState({ e: null });
  }
  componentDidCatch(e: any) {
    console.error(e);
  }
  render() {
    return this.state.e ? (
      <div className="page">
        <Note kind="bad">
          This page stopped working: {String(this.state.e.message)}.{' '}
          <button className="btn s" onClick={() => location.reload()}>
            Reload
          </button>
        </Note>
      </div>
    ) : (
      this.props.children
    );
  }
}
function Need({ p, children }: { p: string; children: ReactNode }) {
  return useSession().can(p) ? (
    <>{children}</>
  ) : (
    <div className="page">
      <Empty title="Your role does not include this page">Ask someone who manages the team if you need it.</Empty>
    </div>
  );
}

function App() {
  const [me, setMe] = useState<{ user: any; workspaces: Workspace[] } | null>(null),
    [error, setError] = useState(''),
    [loc] = useLocation();
  const load = useCallback(async () => {
    try {
      setMe(await api.get('/me'));
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
    const out = () => setMe((m) => (m?.user ? { user: null, workspaces: [] } : m));
    window.addEventListener('thira:signed-out', out);
    return () => window.removeEventListener('thira:signed-out', out);
  }, []);
  const session = useMemo<Session | null>(() => {
    if (!me?.user || !me.workspaces.length) return null;
    const ws = me.workspaces.find((w) => w.id === getWorkspace()) ?? me.workspaces[0];
    if (getWorkspace() !== ws.id) setWorkspace(ws.id);
    return { ...me, ws, can: (p) => ws.permissions.includes(p), reload: load } as Session;
  }, [me]);
  if (error && !me)
    return (
      <div className="page">
        <Note kind="bad">
          {error}{' '}
          <Btn small onClick={load}>
            Try again
          </Btn>
        </Note>
      </div>
    );
  if (!me)
    return (
      <div className="page">
        <Skel h={200} />
      </div>
    );
  if (!me.user || loc.startsWith('/invite/')) return <Auth user={me.user} onDone={load} />;
  if (!session) return <Auth user={me.user} onDone={load} noWorkspace />;
  return (
    <SessionCtx.Provider value={session}>
      <Shell key={session.ws.id}>
        <Guard k={loc}>
          <Suspense
            fallback={
              <div className="page">
                <Skel h={60} />
                <Skel h={260} />
              </div>
            }
          >
            <Switch>
              <Route path="/">
                <P.overview />
              </Route>
              <Route path="/planner">
                <P.planner />
              </Route>
              <Route path="/content">
                <P.content />
              </Route>
              <Route path="/compose/:id?">{(p) => <P.compose key={composeKey(p.id)} id={p.id} />}</Route>
              <Route path="/media">
                <P.media />
              </Route>
              <Route path="/publish">
                <P.publish />
              </Route>
              <Route path="/analytics">
                <Need p="analytics.view">
                  <P.analytics />
                </Need>
              </Route>
              <Route path="/competitors">
                <Need p="analytics.view">
                  <P.competitors />
                </Need>
              </Route>
              <Route path="/reports/:id?">
                {(p) => (
                  <Need p="analytics.view">
                    <P.reports id={p.id} />
                  </Need>
                )}
              </Route>
              <Route path="/inbox">
                <P.inbox />
              </Route>
              <Route path="/ai">
                <P.ai />
              </Route>
              <Route path="/automation">
                <P.automation />
              </Route>
              <Route path="/link-in-bio">
                <P.bio />
              </Route>
              <Route path="/integrations">
                <P.integrations />
              </Route>
              <Route path="/team">
                <P.team />
              </Route>
              <Route path="/settings">
                <P.settings />
              </Route>
              <Route path="/login">
                <Redirect to="/" />
              </Route>
              <Route>
                <div className="page">
                  <Empty
                    title="This page does not exist"
                    action={
                      <Link href="/" className="btn">
                        Go to the overview
                      </Link>
                    }
                  />
                </div>
              </Route>
            </Switch>
          </Suspense>
        </Guard>
      </Shell>
    </SessionCtx.Provider>
  );
}
createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <ToastHost />
    <ConfirmHost />
  </>,
);
