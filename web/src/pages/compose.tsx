import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  ChevronDown,
  Copy as CopyIcon,
  FileStack,
  Hash,
  ImagePlus,
  Languages,
  MoreHorizontal,
  Repeat,
  Send,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { countText, Field as FieldDef, platform, validateTarget } from '../../../shared/platforms';
import { utcToZoned, zonedToUtc } from '../../../shared/time';
import { api, ApiError, refresh, useApi } from '../api';
import { bornHere } from '../compose-key';
import { Media, mediaSrc } from '../upload';
import {
  AccountPicker,
  Area,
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
  Skel,
  Status,
  Tabs,
  confirm,
  pf,
  toast,
  useAction,
} from '../ui';
import { WEEKDAYS, ago, cx, fmt, useSession, zones } from '../util';
import { MediaPicker, Thumb, useUploads } from './media';

interface Var {
  body: string | null;
  media: string[] | null;
  options: Record<string, any>;
}
interface Draft {
  title: string;
  body: string;
  media: string[];
  campaignId: string | null;
  timezone: string;
  recurrence: any;
  sel: string[];
  vars: Record<string, Var>;
}
const LOCK = ['processing', 'publishing', 'published'],
  defaults = (p: string) =>
    Object.fromEntries(
      pf(p)
        .fields.filter((f) => f.default !== undefined)
        .map((f) => [f.key, f.default]),
    );
const fromPost = (p: any): Draft => ({
  title: p.title,
  body: p.body,
  media: p.media,
  campaignId: p.campaign_id,
  timezone: p.timezone,
  recurrence: p.recurrence,
  sel: p.targets.map((t: any) => t.account_id),
  vars: Object.fromEntries(
    p.targets.map((t: any) => [t.account_id, { body: t.body, media: t.media, options: { ...defaults(t.platform), ...t.options } }]),
  ),
});
const toInput = (d: Draft) => ({
  title: d.title,
  body: d.body,
  media: d.media,
  campaignId: d.campaignId,
  timezone: d.timezone,
  recurrence: d.recurrence,
  targets: d.sel.map((id) => ({
    accountId: id,
    body: d.vars[id]?.body ?? null,
    media: d.vars[id]?.media ?? null,
    options: d.vars[id]?.options ?? {},
  })),
});

export default function Compose({ id: given }: { id?: string }) {
  const s = useSession(),
    [, go] = useLocation(),
    q = useMemo(() => new URLSearchParams(location.search), []),
    accounts = useApi<any[]>('/accounts'),
    first = useApi(given ? '/posts/' + given : null);
  const [d, setD] = useState<Draft | null>(null),
    [post, setPost] = useState<any>(null),
    [state, setState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved'),
    [saveErr, setSaveErr] = useState('');
  const idRef = useRef(given),
    draft = useRef<Draft | null>(null),
    rev = useRef(0),
    saving = useRef<Promise<any> | null>(null);
  useEffect(() => {
    if (given) {
      if (first.data && !d) {
        setPost(first.data);
        setD(fromPost(first.data));
      }
    } else if (!d) {
      const shared = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean).join('\n');
      setD({
        title: '',
        body: shared,
        media: q.get('media')?.split(',').filter(Boolean) ?? [],
        campaignId: q.get('campaign'),
        timezone: s.ws.timezone,
        recurrence: null,
        sel: [],
        vars: {},
      });
      if (shared || q.get('media')) setState('dirty');
    }
  }, [first.data]);
  draft.current = d;
  const locked = !!post?.targets.some((t: any) => LOCK.includes(t.status)),
    live = post?.status === 'scheduled',
    canEdit = s.can('post.create') && !locked && (!live || s.can('post.publish'));
  const change = (p: Partial<Draft> | ((d: Draft) => Partial<Draft>)) => {
    if (!canEdit) return;
    rev.current++;
    setState('dirty');
    setD((x) => (x ? { ...x, ...(typeof p === 'function' ? p(x) : p) } : x));
  };
  const setVar = (id: string, p: Partial<Var>) =>
    change((x) => ({ vars: { ...x.vars, [id]: { ...(x.vars[id] ?? { body: null, media: null, options: {} }), ...p } } }));
  /** Saves the newest text. Calls are queued so an older save can never overwrite a newer one. */
  const save = async (): Promise<any> => {
    if (saving.current) await saving.current.catch(() => {});
    const cur = draft.current!,
      at = rev.current;
    setState('saving');
    const run = (async () => {
      const input = toInput(cur);
      if (idRef.current) return api.patch('/posts/' + idRef.current, input);
      const p = await api.post('/posts', input);
      idRef.current = p.id;
      bornHere(p.id);
      go('/compose/' + p.id, { replace: true });
      return p;
    })();
    saving.current = run;
    try {
      const p = await run;
      setPost((o: any) => ({ log: o?.log ?? [], comments: o?.comments ?? [], ...p }));
      setSaveErr('');
      setState(rev.current === at ? 'saved' : 'dirty');
      refresh('/posts?', '/overview');
      return p;
    } catch (e: any) {
      setState('error');
      setSaveErr(e.message);
      throw e;
    } finally {
      saving.current = null;
    }
  };
  // Drafts save themselves. A scheduled post changes only when the person says so, because half-finished text must never go out.
  useEffect(() => {
    if (state !== 'dirty' || live || !d) return;
    const t = setTimeout(() => save().catch(() => {}), 1100);
    return () => clearTimeout(t);
  }, [d, state, live]);
  useEffect(() => {
    if (state !== 'error' || live) return;
    const t = setTimeout(() => save().catch(() => {}), 8000);
    return () => clearTimeout(t);
  }, [state]);
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (state !== 'saved') e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [state]);
  const busyPost =
    ['processing', 'publishing'].includes(post?.status) || (post?.status === 'scheduled' && post.scheduled_at < Date.now() + 5000);
  const reload = async () => {
    if (idRef.current) {
      const p = await api.get('/posts/' + idRef.current).catch(() => null);
      if (p) setPost(p);
      return p;
    }
  };
  useEffect(() => {
    if (!busyPost) return;
    const t = setInterval(reload, 1800);
    return () => clearInterval(t);
  }, [busyPost]);
  if (given && first.error && !d)
    return (
      <div className="page">
        <Load q={first}>{() => null}</Load>
      </div>
    );
  if (!d || !accounts.data)
    return (
      <div className="page">
        {accounts.error ? (
          <Load q={accounts}>{() => null}</Load>
        ) : (
          <>
            <Skel h={50} />
            <Skel h={300} />
          </>
        )}
      </div>
    );
  return (
    <Editor
      {...{ s, d, change, setVar, post, setPost, state, saveErr, save, reload, locked, live, canEdit, accounts: accounts.data, go }}
    />
  );
}

function Editor({ s, d, change, setVar, post, setPost, state, saveErr, save, reload, locked, live, canEdit, accounts, go }: any) {
  const [tab, setTab] = useState('all'),
    [show, setShow] = useState(''),
    [pick, setPick] = useState<null | { on: string; field?: string }>(null),
    [when, setWhen] = useState(false),
    [ai, setAi] = useState(false),
    [tpl, setTpl] = useState(false),
    act = useAction(),
    area = useRef<HTMLTextAreaElement>(null),
    camps = useApi<any[]>('/campaigns');
  const D: Draft = d;
  const chosen = D.sel.map((i) => accounts.find((a: any) => a.id === i)).filter(Boolean),
    cur = tab !== 'all' && D.sel.includes(tab) ? tab : 'all',
    acc = chosen.find((a: any) => a.id === cur),
    prevId = cur !== 'all' ? cur : D.sel.includes(show) ? show : D.sel[0];
  const ids = [
      ...new Set([
        ...D.media,
        ...Object.values(D.vars).flatMap((v) => [...(v.media ?? []), ...['thumbnail', 'cover'].map((k) => v.options[k]).filter(Boolean)]),
      ]),
    ],
    lib = useApi(ids.length ? '/media?ids=' + ids.join(',') : null),
    [known, setKnown] = useState<Record<string, Media>>({});
  useEffect(() => {
    if (lib.data) setKnown((k) => ({ ...k, ...Object.fromEntries(lib.data.items.map((m: Media) => [m.id, m])) }));
  }, [lib.data]);
  const files = (l: string[]) => l.map((i) => known[i]).filter(Boolean) as Media[];
  const issues = chosen.map((a: any) => {
      const v = D.vars[a.id],
        m = v?.media ?? D.media;
      return {
        a,
        list: [
          ...(a.status !== 'connected' ? [{ level: 'error', message: 'This account needs to be reconnected.' }] : []),
          ...(files(m).length === m.length ? validateTarget(a.platform, v?.body ?? D.body, files(m), v?.options ?? {}) : []),
        ],
      };
    }),
    errors = issues.reduce((n: number, i: any) => n + i.list.filter((x: any) => x.level === 'error').length, 0);
  const text = cur === 'all' ? D.body : (D.vars[cur]?.body ?? D.body),
    own = cur !== 'all' && D.vars[cur]?.body !== null && D.vars[cur]?.body !== undefined,
    setText = (t: string) => (cur === 'all' ? change({ body: t }) : setVar(cur, { body: t })),
    mediaIds = cur === 'all' ? D.media : (D.vars[cur]?.media ?? D.media),
    setMedia = (m: string[]) => (cur === 'all' ? change({ media: m }) : setVar(cur, { media: m }));
  const up = useUploads(),
    addFiles = async (f: FileList | File[]) => {
      const m = await up.add(f);
      setKnown((k) => ({ ...k, ...Object.fromEntries(m.map((x) => [x.id, x])) }));
      if (m.length) setMedia([...mediaIds, ...m.map((x) => x.id)]);
    };
  const limits = cur === 'all' ? chosen.map((a: any) => pf(a.platform)).filter((p: any) => p.text.max) : acc ? [pf(acc.platform)] : [],
    tight = limits.sort((a: any, b: any) => a.text.max - b.text.max)[0],
    used = countText(text, tight?.text.unit);
  const select = (v: string[]) =>
    change((x: Draft) => ({
      sel: v,
      vars: {
        ...x.vars,
        ...Object.fromEntries(
          v
            .filter((i) => !x.vars[i])
            .map((i) => [i, { body: null, media: null, options: defaults(accounts.find((a: any) => a.id === i).platform) }]),
        ),
      },
    }));
  const doPost = (key: string, path: string, body?: any, done?: string) =>
    act.run(
      key,
      async () => {
        const p0 = state === 'saved' && post ? post : await save();
        const p = await api.post(`/posts/${p0.id}/${path}`, body);
        refresh('/posts?', '/overview', '/jobs');
        setPost((o: any) => ({ log: o?.log ?? [], comments: o?.comments ?? [], ...p }));
        setTimeout(reload, 600);
        return p;
      },
      done,
    );
  const insert = (t: string) => {
    const el = area.current,
      a = el?.selectionStart ?? text.length,
      b = el?.selectionEnd ?? a;
    setText(text.slice(0, a) + t + text.slice(b));
  };
  const needsOk = s.ws.settings.requireApproval && !s.can('post.approve');
  const label =
    state === 'saving'
      ? 'Saving…'
      : state === 'error'
        ? 'Not saved'
        : state === 'dirty'
          ? live
            ? 'Unsaved changes'
            : 'Saving…'
          : post
            ? 'Saved'
            : '';
  return (
    <div
      className="page"
      onPaste={(e) => {
        const f = [...e.clipboardData.files];
        if (f.length && canEdit) {
          e.preventDefault();
          addFiles(f);
        }
      }}
    >
      <Head
        title={post ? 'Edit post' : 'New post'}
        sub={
          <span className="row wrap" style={{ gap: 8 }}>
            {post && <Status s={post.status} />}
            {post?.scheduled_at && ['scheduled', 'processing'].includes(post.status) && (
              <span>{fmt(post.scheduled_at, s.ws.timezone)}</span>
            )}
            {post?.approval === 'pending' && <Pill kind="warn">Waiting for approval</Pill>}
            {post?.approval === 'changes' && <Pill kind="bad">Changes requested</Pill>}
            {post?.approval === 'approved' && (
              <Pill kind="good" icon={<Check size={13} />}>
                Approved
              </Pill>
            )}
            <span className={cx('small', state === 'error' && 'strong')} aria-live="polite">
              {label}
            </span>
          </span>
        }
      >
        {post && (
          <Menu label="More" icon={<MoreHorizontal size={19} />} small={false}>
            <button onClick={() => doPost('dup', 'duplicate').then((p: any) => p && (location.href = '/compose/' + p.id))}>
              <CopyIcon size={16} />
              Duplicate
            </button>
            {!locked && !live && (
              <button onClick={() => doPost('ready', 'ready', undefined, 'Marked as ready')}>
                <Check size={16} />
                Mark as ready
              </button>
            )}
            {!locked && post.approval !== 'pending' && (
              <button onClick={() => doPost('sub', 'submit', undefined, 'Sent for approval')}>
                <Send size={16} />
                Ask for approval
              </button>
            )}
            {live && (
              <>
                <button onClick={() => doPost('un', 'unschedule', undefined, 'Moved to drafts')}>
                  <CalendarClock size={16} />
                  Move to drafts
                </button>
                <button onClick={() => doPost('can', 'cancel', undefined, 'Cancelled')}>
                  <X size={16} />
                  Cancel post
                </button>
              </>
            )}
            <button
              className="danger"
              disabled={['processing', 'publishing'].includes(post.status)}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Delete this post?',
                    body:
                      post.status === 'published'
                        ? 'It stays online on the networks. Only the copy in Thira is deleted.'
                        : 'This cannot be undone.',
                    action: 'Delete',
                    danger: true,
                  })
                )
                  act.run(
                    'del',
                    async () => {
                      await api.del('/posts/' + post.id);
                      refresh('/posts?', '/overview');
                      go('/content');
                    },
                    'Post deleted',
                  );
              }}
            >
              <Trash2 size={16} />
              Delete
            </button>
          </Menu>
        )}
        {live && canEdit && state !== 'saved' && (
          <Btn kind="primary" busy={act.busy === 'save'} onClick={() => act.run('save', save, 'Changes saved')}>
            Save changes
          </Btn>
        )}
        {!locked && canEdit && (
          <>
            {s.can('post.publish') ? (
              <>
                <Btn
                  icon={<CalendarClock size={16} />}
                  disabled={!D.sel.length || errors > 0}
                  busy={act.busy === 'schedule'}
                  onClick={() => setWhen(true)}
                >
                  {live ? 'Reschedule' : 'Schedule'}
                </Btn>
                <Btn
                  kind={live ? undefined : 'primary'}
                  icon={<Send size={16} />}
                  disabled={!D.sel.length || errors > 0}
                  busy={act.busy === 'now'}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: needsOk ? 'Send for approval?' : `Publish to ${D.sel.length} account${D.sel.length > 1 ? 's' : ''} now?`,
                        body: needsOk
                          ? 'It is published as soon as someone approves it.'
                          : chosen.map((a: any) => `${a.name} (${pf(a.platform).name})`).join(', '),
                        action: needsOk ? 'Send' : 'Publish now',
                      })
                    )
                      doPost('now', 'publish');
                  }}
                >
                  Publish now
                </Btn>
              </>
            ) : (
              <Btn
                kind="primary"
                icon={<Send size={16} />}
                disabled={!D.sel.length || errors > 0}
                onClick={() => doPost('sub', 'submit', undefined, 'Sent for approval')}
              >
                Ask for approval
              </Btn>
            )}
          </>
        )}
      </Head>
      {state === 'error' && (
        <Note kind="bad">
          {saveErr}
          {live ? ' The post was moved to drafts so an invalid version cannot go out.' : ' Your text is still here; Thira keeps trying.'}
        </Note>
      )}
      {post?.approval === 'pending' && s.can('post.approve') && (
        <Decide
          post={post}
          onDone={(p: any) => {
            setPost({ ...post, ...p });
            reload();
          }}
        />
      )}
      {post && post.targets.some((t: any) => t.status !== 'draft' && t.status !== 'ready') && (
        <Results
          post={post}
          onChange={(p: any) => {
            setPost((o: any) => ({ ...o, ...p }));
            reload();
          }}
        />
      )}
      {locked && (
        <Note>
          <div className="row between wrap">
            <span>This post has started publishing, so it can no longer be edited.</span>
            <Btn small onClick={() => doPost('dup', 'duplicate').then((p: any) => p && (location.href = '/compose/' + p.id))}>
              Duplicate to change it
            </Btn>
          </div>
        </Note>
      )}
      <div className="composer">
        <div className="stack l">
          <div className="stack s">
            <span className="label">Accounts</span>
            {accounts.length ? (
              <AccountPicker
                accounts={accounts.filter((a: any) => pf(a.platform).caps.schedule !== 'no')}
                value={D.sel}
                disabled={() => !canEdit}
                onValue={select}
              />
            ) : (
              <Note>
                <Link href="/integrations">Connect an account</Link> to publish. You can write a draft first.
              </Note>
            )}
          </div>
          <div>
            {chosen.length > 0 && (
              <Tabs
                value={cur}
                onValue={(v) => {
                  setTab(v);
                  if (v !== 'all') setShow(v);
                }}
                tabs={[
                  ['all', 'All accounts'],
                  ...chosen.map((a: any) => {
                    const bad = issues.find((i: any) => i.a.id === a.id)!.list.some((x: any) => x.level === 'error');
                    return [
                      a.id,
                      <>
                        <Mark p={a.platform} size={18} />
                        <span className="clip" style={{ maxWidth: 120 }}>
                          {a.name}
                        </span>
                        {bad && (
                          <span className="pill bad" style={{ padding: '0 7px' }} aria-label="has a problem">
                            !
                          </span>
                        )}
                      </>,
                    ] as [string, any];
                  }),
                ]}
              />
            )}
            <div
              className="editor"
              style={{ marginTop: 12 }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                if (e.dataTransfer.files.length && canEdit) {
                  e.preventDefault();
                  addFiles(e.dataTransfer.files);
                }
              }}
            >
              <textarea
                ref={area}
                aria-label={acc ? `Text for ${acc.name}` : 'Post text'}
                placeholder="What do you want to say?"
                readOnly={!canEdit}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              {canEdit && (
                <div className="bar">
                  <Btn small kind="quiet" icon={<ImagePlus size={17} />} onClick={() => setPick({ on: cur })}>
                    Media
                  </Btn>
                  {s.can('ai.use') && (
                    <Btn small kind="quiet" icon={<Sparkles size={16} />} onClick={() => setAi(true)}>
                      Write with AI
                    </Btn>
                  )}
                  <Btn small kind="quiet" icon={<FileStack size={16} />} onClick={() => setTpl(true)}>
                    Templates
                  </Btn>
                  {own && (
                    <Btn small kind="quiet" onClick={() => setVar(cur, { body: null })}>
                      Use the shared text
                    </Btn>
                  )}
                  {tight && (
                    <span className={cx('counter', used > tight.text.max && 'over')} title={`Shortest limit: ${tight.name}`}>
                      {used} / {tight.text.max.toLocaleString()}
                    </span>
                  )}
                </div>
              )}
            </div>
            {cur !== 'all' && !own && (
              <p className="hint" style={{ marginTop: 6 }}>
                Typing here makes a separate version for this account.
              </p>
            )}
          </div>
          {up.view}
          {(mediaIds.length > 0 || (cur !== 'all' && D.vars[cur]?.media)) && (
            <div className="stack s">
              <div className="row between">
                <span className="label">Media{cur !== 'all' && D.vars[cur]?.media ? ' for this account' : ''}</span>
                {cur !== 'all' && D.vars[cur]?.media && (
                  <Btn small kind="quiet" onClick={() => setVar(cur, { media: null })}>
                    Use the shared media
                  </Btn>
                )}
              </div>
              <div className="thumbs">
                {mediaIds.map((m, i) => {
                  const f = known[m];
                  return (
                    <div className="thumb" key={m + i}>
                      {f ? <Thumb m={f} /> : <span className="small muted">{lib.data ? 'Deleted' : ''}</span>}
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            className="x"
                            aria-label={'Remove ' + (f?.name ?? 'file')}
                            onClick={() => setMedia(mediaIds.filter((_, k) => k !== i))}
                          >
                            <X size={15} />
                          </button>
                          {i > 0 && (
                            <button
                              type="button"
                              className="x l"
                              aria-label="Move earlier"
                              onClick={() => {
                                const l = [...mediaIds];
                                [l[i - 1], l[i]] = [l[i], l[i - 1]];
                                setMedia(l);
                              }}
                            >
                              <ArrowLeft size={15} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              {files(mediaIds).some((m) => m.kind === 'image' && !m.alt) && (
                <AltText
                  m={files(mediaIds).find((m) => m.kind === 'image' && !m.alt)!}
                  onSaved={(m) => setKnown((k) => ({ ...k, [m.id]: m }))}
                />
              )}
            </div>
          )}
          {acc && (
            <Panel title={`${pf(acc.platform).name} options`}>
              <p className="muted small" style={{ marginBottom: 12 }}>
                {pf(acc.platform).note}
              </p>
              <div className="stack">
                {pf(acc.platform).fields.map((f) => (
                  <Option
                    key={f.key}
                    f={f}
                    acc={acc}
                    v={D.vars[cur]?.options[f.key]}
                    known={known}
                    disabled={!canEdit}
                    onPick={() => setPick({ on: cur, field: f.key })}
                    onValue={(v: any) => setVar(cur, { options: { ...D.vars[cur]?.options, [f.key]: v } })}
                  />
                ))}
                {!pf(acc.platform).fields.length && <p className="muted small">There is nothing to set for this network.</p>}
              </div>
            </Panel>
          )}
          {issues.some((i: any) => i.list.length) && (
            <div className="stack s" aria-live="polite">
              {issues.flatMap((i: any) =>
                i.list.map((x: any, k: number) => (
                  <Note key={i.a.id + k} kind={x.level === 'error' ? 'bad' : 'warn'}>
                    <b>{i.a.name}:</b> {x.message}
                  </Note>
                )),
              )}
            </div>
          )}
          <Panel title="Details">
            <div className="cols2">
              <Field label="Internal title" hint="Only your team sees this">
                <Input value={D.title} maxLength={200} disabled={!canEdit} onValue={(title) => change({ title })} />
              </Field>
              <Field label="Campaign">
                <Pick
                  value={D.campaignId ?? ''}
                  disabled={!canEdit}
                  options={[['', 'None'], ...(camps.data ?? []).map((c) => [c.id, c.name] as [string, string])]}
                  onValue={(v) => change({ campaignId: v || null })}
                />
              </Field>
            </div>
            <Repeats d={D} change={change} disabled={!canEdit} />
          </Panel>
          {post && <Notes post={post} reload={reload} />}
        </div>
        <aside className="previews stack">
          {chosen.length > 1 && (
            <Pick
              aria-label="Preview for"
              value={prevId}
              options={chosen.map((a: any) => [a.id, `${pf(a.platform).name}: ${a.name}`])}
              onValue={(v) => {
                setShow(v);
                if (cur !== 'all') setTab(v);
              }}
            />
          )}
          {prevId ? (
            <Preview
              a={accounts.find((a: any) => a.id === prevId)}
              v={D.vars[prevId]}
              text={D.vars[prevId]?.body ?? D.body}
              media={files(D.vars[prevId]?.media ?? D.media)}
              known={known}
            />
          ) : (
            <div className="panel">
              <Empty title="Preview">Choose an account to see how the post will look.</Empty>
            </div>
          )}
          <p className="hint">An approximation. Each network decides the final layout.</p>
        </aside>
      </div>
      {pick && (
        <MediaPicker
          multiple={!pick.field}
          kind={pick.field ? 'image' : undefined}
          onClose={() => setPick(null)}
          onPick={(m) => {
            setKnown((k) => ({ ...k, ...Object.fromEntries(m.map((x) => [x.id, x])) }));
            if (pick.field) setVar(pick.on, { options: { ...D.vars[pick.on]?.options, [pick.field]: m[0].id } });
            else setMedia([...mediaIds, ...m.map((x) => x.id)]);
            setPick(null);
          }}
        />
      )}
      {when && (
        <Schedule
          d={D}
          post={post}
          busy={act.busy}
          needsOk={needsOk}
          onClose={() => setWhen(false)}
          onQueue={async () => {
            if (await doPost('schedule', 'queue', undefined, 'Added to the queue')) setWhen(false);
          }}
          onPick={async (at, tz) => {
            if (tz !== D.timezone) change({ timezone: tz });
            if (await doPost('schedule', 'schedule', { at }, 'Scheduled for ' + fmt(at, tz))) setWhen(false);
          }}
        />
      )}
      {ai && (
        <AiWriter
          text={text}
          chosen={chosen}
          cur={acc}
          onClose={() => setAi(false)}
          onText={(t) => {
            setText(t);
            setAi(false);
          }}
          onInsert={insert}
          onAdapt={(m) => {
            change((x: Draft) => ({
              vars: {
                ...x.vars,
                ...Object.fromEntries(
                  chosen.filter((a: any) => m[a.platform]).map((a: any) => [a.id, { ...x.vars[a.id], body: m[a.platform] }]),
                ),
              },
            }));
            setAi(false);
            toast('Each account now has its own version');
          }}
        />
      )}
      {tpl && (
        <Templates
          text={text}
          onClose={() => setTpl(false)}
          onUse={(t) => {
            insert(t);
            setTpl(false);
          }}
        />
      )}
    </div>
  );
}
function AltText({ m, onSaved }: { m: Media; onSaved: (m: Media) => void }) {
  const [v, set] = useState(''),
    act = useAction();
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        act.run('a', async () => {
          onSaved(await api.patch('/media/' + m.id, { alt: v }));
          set('');
        });
      }}
    >
      <Input aria-label={'Describe ' + m.name} placeholder={`Describe “${m.name}” for people who cannot see it`} value={v} onValue={set} />
      <Btn type="submit" busy={!!act.busy} disabled={!v.trim()}>
        Save
      </Btn>
    </form>
  );
}
function Option({
  f,
  v,
  onValue,
  onPick,
  known,
  disabled,
  acc,
}: {
  f: FieldDef;
  v: any;
  onValue: (v: any) => void;
  onPick: () => void;
  known: Record<string, Media>;
  disabled: boolean;
  acc: any;
}) {
  if (f.key === 'board' && acc.meta?.boards?.length)
    return (
      <Field label="Board">
        <Pick
          value={v ?? ''}
          disabled={disabled}
          options={[['', 'Choose…'], ...acc.meta.boards.map((b: any) => [b.id, b.name] as [string, string])]}
          onValue={onValue}
        />
      </Field>
    );
  if (f.type === 'checkbox')
    return (
      <Checkbox checked={!!v} disabled={disabled} onValue={onValue}>
        {f.label}
      </Checkbox>
    );
  if (f.type === 'select')
    return (
      <Field label={f.label + (f.required ? ' (required)' : '')} hint={f.hint}>
        <Pick value={v ?? ''} disabled={disabled} options={f.options!} onValue={onValue} />
      </Field>
    );
  if (f.type === 'textarea')
    return (
      <Field label={f.label} hint={f.hint}>
        <Area style={{ minHeight: 64 }} disabled={disabled} value={v ?? ''} onValue={onValue} />
      </Field>
    );
  if (f.type === 'media')
    return (
      <div className="field">
        <span className="label">{f.label}</span>
        <div className="row">
          {v && known[v] && (
            <div className="thumb">
              <Thumb m={known[v]} />
            </div>
          )}
          <Btn small disabled={disabled} onClick={onPick}>
            {v ? 'Change' : 'Choose image'}
          </Btn>
          {v && (
            <Btn small kind="quiet" disabled={disabled} onClick={() => onValue(null)}>
              Remove
            </Btn>
          )}
        </div>
      </div>
    );
  if (f.type === 'list') {
    const l: string[] = v ?? [];
    return (
      <div className="field">
        <span className="label">{f.label}</span>
        {l.map((t, i) => (
          <div key={i} className="row top">
            <Area
              aria-label={`Part ${i + 2}`}
              style={{ minHeight: 70 }}
              disabled={disabled}
              value={t}
              onValue={(x) => onValue(l.map((y, k) => (k === i ? x : y)))}
            />
            <div className="stack s">
              <span className={cx('small num', countText(t, pf(acc.platform).text.unit) > pf(acc.platform).text.max ? 'strong' : 'muted')}>
                {countText(t, pf(acc.platform).text.unit)}
              </span>
              <Btn
                small
                kind="quiet"
                icon={<X size={16} />}
                aria-label={`Remove part ${i + 2}`}
                onClick={() => onValue(l.filter((_, k) => k !== i))}
              />
            </div>
          </div>
        ))}
        <div>
          <Btn small disabled={disabled} onClick={() => onValue([...l, ''])}>
            Add a part
          </Btn>
        </div>
        <span className="hint">{f.hint}</span>
      </div>
    );
  }
  return (
    <Field label={f.label + (f.required ? ' (required)' : '')} hint={f.hint}>
      <Input value={v ?? ''} maxLength={f.max ? f.max + 200 : undefined} disabled={disabled} onValue={onValue} />
    </Field>
  );
}
function Repeats({ d, change, disabled }: any) {
  const r = d.recurrence;
  return (
    <div className="stack s" style={{ marginTop: 14 }}>
      <Checkbox checked={!!r} disabled={disabled} onValue={(v) => change({ recurrence: v ? { every: 'week', interval: 1 } : null })}>
        <span className="row" style={{ gap: 6 }}>
          <Repeat size={15} />
          Repeat this post
        </span>
      </Checkbox>
      {r && (
        <>
          <div className="row wrap">
            <span>Every</span>
            <Input
              type="number"
              min={1}
              max={365}
              aria-label="Interval"
              style={{ width: 78 }}
              disabled={disabled}
              value={r.interval}
              onValue={(v) => change({ recurrence: { ...r, interval: Math.max(1, Math.min(365, Number(v) || 1)) } })}
            />
            <Pick
              aria-label="Unit"
              style={{ width: 120 }}
              disabled={disabled}
              value={r.every}
              options={[
                ['hours', 'hours'],
                ['day', 'days'],
                ['week', 'weeks'],
                ['month', 'months'],
              ]}
              onValue={(every) => change({ recurrence: { every, interval: r.interval, until: r.until } })}
            />
            <span>until</span>
            <Input
              type="date"
              aria-label="End date"
              style={{ width: 160 }}
              disabled={disabled}
              value={r.until ?? ''}
              onValue={(v) => change({ recurrence: { ...r, until: v || undefined } })}
            />
          </div>
          {r.every === 'week' && (
            <div className="chips">
              {[1, 2, 3, 4, 5, 6, 0].map((w) => (
                <button
                  type="button"
                  key={w}
                  className="chip plain"
                  disabled={disabled}
                  aria-pressed={!!r.weekdays?.includes(w)}
                  onClick={() => {
                    const l = r.weekdays ?? [],
                      n = l.includes(w) ? l.filter((x: number) => x !== w) : [...l, w];
                    change({ recurrence: { ...r, weekdays: n.length ? n : undefined } });
                  }}
                >
                  {WEEKDAYS[w].slice(0, 3)}
                </button>
              ))}
            </div>
          )}
          <p className="hint">After each post goes out, the next one is created. Some networks limit identical posts.</p>
        </>
      )}
    </div>
  );
}
function Schedule({
  d,
  post,
  onClose,
  onPick,
  onQueue,
  busy,
  needsOk,
}: {
  d: Draft;
  post: any;
  onClose: () => void;
  onPick: (at: number, tz: string) => void;
  onQueue: () => void;
  busy: string | null;
  needsOk: boolean;
}) {
  const s = useSession(),
    [tz, setTz] = useState(d.timezone || s.ws.timezone),
    [v, set] = useState(() =>
      utcToZoned(
        post?.scheduled_at > Date.now() ? post.scheduled_at : Math.ceil((Date.now() + 36e5) / 36e5) * 36e5,
        d.timezone || s.ws.timezone,
      ),
    ),
    best = useApi(s.can('analytics.view') ? '/analytics/best-times?accounts=' + d.sel.join(',') : null),
    q = useApi<any[]>('/queue'),
    at = zonedToUtc(v, tz),
    bad = Number.isNaN(at) || at < Date.now();
  const near = useApi<any[]>(Number.isNaN(at) ? null : `/posts?status=scheduled&from=${at - 9e5}&to=${at + 9e5}`),
    clash = near.data?.filter((p) => p.id !== post?.id && p.targets.some((t: any) => d.sel.includes(t.account_id)));
  const next = (w: number, h: number) => {
    for (let i = 0; i < 8; i++) {
      const day = new Date(Date.parse(utcToZoned(Date.now(), best.data.timezone).slice(0, 10) + 'T00:00Z') + i * 864e5);
      if (day.getUTCDay() !== w) continue;
      const t = zonedToUtc(`${day.toISOString().slice(0, 10)}T${String(h).padStart(2, '0')}:00`, best.data.timezone);
      if (t > Date.now() + 3e5) return t;
    }
    return null;
  };
  return (
    <Modal
      title="Choose a time"
      onClose={onClose}
      foot={
        <>
          <Btn
            disabled={!q.data?.length}
            title={q.data?.length ? undefined : 'Add posting times under Publish → Queue'}
            busy={busy === 'schedule'}
            onClick={onQueue}
          >
            Next free queue time
          </Btn>
          <Btn kind="primary" disabled={bad} busy={busy === 'schedule'} onClick={() => onPick(at, tz)}>
            {needsOk ? 'Schedule for approval' : 'Schedule'}
          </Btn>
        </>
      }
    >
      <div className="cols2">
        <Field label="Date and time" error={bad ? 'Choose a time in the future' : undefined}>
          <Input type="datetime-local" value={v} onValue={set} />
        </Field>
        <Field label="Time zone">
          <Pick value={tz} options={zones().map((z) => [z, z.replace(/_/g, ' ')])} onValue={setTz} />
        </Field>
      </div>
      {!bad && tz !== s.ws.timezone && <p className="muted small">That is {fmt(at, s.ws.timezone)} in your workspace’s time zone.</p>}
      {!!clash?.length && <Note kind="warn">Another post goes to one of these accounts within 15 minutes of this time.</Note>}
      {best.data &&
        (best.data.enough ? (
          <div className="stack s">
            <span className="label">Your best times</span>
            <div className="chips">
              {best.data.best.map((b: any) => {
                const t = next(b.weekday, b.hour);
                return (
                  t && (
                    <button key={b.weekday + '-' + b.hour} type="button" className="chip plain" onClick={() => set(utcToZoned(t, tz))}>
                      {fmt(t, tz)}
                    </button>
                  )
                );
              })}
            </div>
          </div>
        ) : (
          <p className="hint">Best times appear once at least 10 of your posts have results. There are {best.data.sample} so far.</p>
        ))}
      {needsOk && <Note>Someone must approve this post before it goes out.</Note>}
    </Modal>
  );
}
function AiWriter({
  text,
  chosen,
  cur,
  onClose,
  onText,
  onInsert,
  onAdapt,
}: {
  text: string;
  chosen: any[];
  cur: any;
  onClose: () => void;
  onText: (t: string) => void;
  onInsert: (t: string) => void;
  onAdapt: (m: Record<string, string>) => void;
}) {
  const [tool, setTool] = useState('caption'),
    [p, setP] = useState(text),
    [tone, setTone] = useState(''),
    [lang, setLang] = useState(''),
    [out, setOut] = useState<string[]>([]),
    [err, setErr] = useState<ApiError | null>(null),
    act = useAction();
  const plats = [...new Set(chosen.map((a) => a.platform))];
  const go = (k: string, f: () => Promise<any>) =>
    act.run(k, async () => {
      setErr(null);
      try {
        return await f();
      } catch (e: any) {
        setErr(e);
      }
    });
  return (
    <Modal title="Write with AI" onClose={onClose}>
      <div className="chips">
        {(
          [
            ['caption', 'Captions', <Sparkles size={15} />],
            ['rewrite', 'Rewrite', <Wand2 size={15} />],
            ['hashtags', 'Hashtags', <Hash size={15} />],
            ['translate', 'Translate', <Languages size={15} />],
          ] as any[]
        ).map(([k, l, i]) => (
          <button key={k} type="button" className="chip plain" aria-pressed={tool === k} onClick={() => setTool(k)}>
            {i}
            {l}
          </button>
        ))}
      </div>
      <Field label={tool === 'caption' ? 'What is the post about?' : 'Text to work on'}>
        <Area value={p} onValue={setP} />
      </Field>
      <div className="cols2">
        <Field label="Tone">
          <Input placeholder="Friendly and direct" value={tone} onValue={setTone} />
        </Field>
        <Field label={tool === 'translate' ? 'Translate into' : 'Language'}>
          <Input placeholder="Same as the text" value={lang} onValue={setLang} />
        </Field>
      </div>
      <div className="row wrap">
        <Btn
          kind="primary"
          busy={act.busy === 'g'}
          disabled={!p.trim() || (tool === 'translate' && !lang.trim())}
          onClick={() =>
            go('g', async () =>
              setOut(
                await api.post('/ai/generate', {
                  tool,
                  prompt: p,
                  tone: tone || undefined,
                  language: lang || undefined,
                  platform: cur?.platform,
                }),
              ),
            )
          }
        >
          Write
        </Btn>
        {plats.length > 0 && (
          <Btn
            busy={act.busy === 'a'}
            disabled={!p.trim()}
            onClick={() => go('a', async () => onAdapt(await api.post('/ai/adapt', { text: p, platforms: plats })))}
          >
            Make a version for each network
          </Btn>
        )}
      </div>
      {err && (
        <Note kind="bad">
          {err.message}
          {err.code === 'ai_not_configured' && (
            <>
              {' '}
              <Link href="/settings?tab=ai">Set up AI</Link>
            </>
          )}
        </Note>
      )}
      {out.length > 0 && tool === 'hashtags' ? (
        <div className="stack s">
          <p>{out.join(' ')}</p>
          <div>
            <Btn
              small
              onClick={() => {
                onInsert((text && !text.endsWith('\n') ? '\n\n' : '') + out.join(' '));
                onClose();
              }}
            >
              Add to the post
            </Btn>
          </div>
        </div>
      ) : (
        out.map((o, i) => (
          <div key={i} className="bubble">
            <p className="pre">{o}</p>
            <div className="row" style={{ marginTop: 8 }}>
              <Btn small onClick={() => onText(o)}>
                Use this
              </Btn>
              <Copy text={o} />
            </div>
          </div>
        ))
      )}
      {out.length > 0 && <p className="hint">Check facts and names before publishing.</p>}
    </Modal>
  );
}
function Templates({ text, onClose, onUse }: { text: string; onClose: () => void; onUse: (t: string) => void }) {
  const q = useApi<any[]>('/templates'),
    [name, setName] = useState(''),
    act = useAction();
  return (
    <Modal title="Templates" onClose={onClose}>
      <Load q={q}>
        {(l) =>
          l.length ? (
            <div className="list">
              {l.map((t: any) => (
                <div key={t.id} className="row">
                  <div className="grow">
                    <b>{t.name}</b>
                    <div className="muted small clamp">{t.body}</div>
                  </div>
                  <Btn small onClick={() => onUse(t.body)}>
                    Insert
                  </Btn>
                  <Btn
                    small
                    kind="quiet"
                    icon={<Trash2 size={15} />}
                    aria-label={'Delete ' + t.name}
                    onClick={() =>
                      act.run('d', async () => {
                        await api.del('/templates/' + t.id);
                        refresh('/templates');
                      })
                    }
                  />
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">Save captions, hashtag sets or sign-offs that you use often.</p>
          )
        }
      </Load>
      {text.trim() && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            act.run(
              's',
              async () => {
                await api.post('/templates', { kind: /^(\s*#\S+)+\s*$/.test(text) ? 'hashtags' : 'caption', name, body: text });
                setName('');
                refresh('/templates');
              },
              'Template saved',
            );
          }}
        >
          <Input required aria-label="Template name" placeholder="Name to save the current text" value={name} onValue={setName} />
          <Btn type="submit" busy={act.busy === 's'}>
            Save
          </Btn>
        </form>
      )}
    </Modal>
  );
}
function Decide({ post, onDone }: any) {
  const [note, set] = useState(''),
    act = useAction(),
    go = (approve: boolean) =>
      act.run(
        approve ? 'y' : 'n',
        async () => onDone(await api.post(`/posts/${post.id}/decide`, { approve, note: note || undefined })),
        approve ? 'Approved' : 'Changes requested',
      );
  return (
    <Panel title="This post is waiting for your approval">
      <div className="stack">
        <Field label="Note to the author">
          <Input value={note} onValue={set} />
        </Field>
        <div className="row wrap">
          <Btn kind="primary" busy={act.busy === 'y'} onClick={() => go(true)}>
            {post.targets.some((t: any) => t.phase === 'approval') ? 'Approve and publish now' : 'Approve'}
          </Btn>
          <Btn busy={act.busy === 'n'} onClick={() => go(false)}>
            Ask for changes
          </Btn>
        </div>
      </div>
    </Panel>
  );
}
export function Results({ post, onChange }: { post: any; onChange: (p: any) => void }) {
  const act = useAction(),
    s = useSession(),
    [man, setMan] = useState<any>(null),
    [open, setOpen] = useState('');
  return (
    <Panel title="Publishing status">
      <div className="list">
        {post.targets.map((t: any) => {
          const log = post.log?.filter((l: any) => l.target_id === t.id) ?? [];
          return (
            <div key={t.id} className="stack s">
              <div className="row wrap">
                <Mark p={t.platform} />
                <b className="grow clip">{t.account_name}</b>
                <Status s={t.status} />
                {t.remote_url && (
                  <a className="btn s" href={t.remote_url} target="_blank" rel="noreferrer">
                    View post
                    <ArrowRight size={14} />
                  </a>
                )}
                {['failed', 'manual'].includes(t.status) && s.can('post.publish') && t.phase !== 'approval' && (
                  <>
                    <Btn
                      small
                      busy={act.busy === t.id}
                      onClick={() => act.run(t.id, async () => onChange(await api.post(`/targets/${t.id}/retry`)))}
                    >
                      Retry
                    </Btn>
                    <Btn small onClick={() => setMan(t)}>
                      Publish by hand
                    </Btn>
                  </>
                )}
                {log.length > 0 && (
                  <Btn
                    small
                    kind="quiet"
                    icon={<ChevronDown size={16} />}
                    aria-label="Show the log"
                    aria-expanded={open === t.id}
                    onClick={() => setOpen(open === t.id ? '' : t.id)}
                  />
                )}
              </div>
              {t.error && (
                <p className="small" style={{ color: t.status === 'scheduled' ? 'var(--warn)' : 'var(--bad)' }}>
                  {t.error}
                </p>
              )}
              {open === t.id && (
                <div className="small muted">
                  {log.map((l: any, i: number) => (
                    <div key={i}>
                      {new Date(l.at).toLocaleString()} · {l.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {man && (
        <Manual
          t={man}
          post={post}
          onClose={() => setMan(null)}
          onDone={(p) => {
            setMan(null);
            onChange(p);
          }}
        />
      )}
    </Panel>
  );
}
function Manual({ t, post, onClose, onDone }: { t: any; post: any; onClose: () => void; onDone: (p: any) => void }) {
  const [url, set] = useState(''),
    act = useAction(),
    text = t.body ?? post.body,
    media = t.media ?? post.media,
    home: Record<string, string> = {
      bluesky: 'https://bsky.app',
      youtube: 'https://studio.youtube.com',
      instagram: 'https://www.instagram.com',
      facebook: 'https://www.facebook.com',
      threads: 'https://www.threads.com',
      tiktok: 'https://www.tiktok.com/tiktokstudio/upload',
      linkedin: 'https://www.linkedin.com/feed',
      x: 'https://x.com/compose/post',
      pinterest: 'https://www.pinterest.com/pin-builder',
      gbp: 'https://business.google.com',
      discord: 'https://discord.com/channels/@me',
      telegram: 'https://web.telegram.org',
    };
  return (
    <Modal
      title={`Publish by hand to ${platform(t.platform).name}`}
      onClose={onClose}
      foot={
        <Btn
          kind="primary"
          busy={!!act.busy}
          onClick={() =>
            act.run('c', async () => onDone(await api.post(`/targets/${t.id}/confirm`, { url: url || undefined })), 'Marked as published')
          }
        >
          I have published it
        </Btn>
      }
    >
      <p className="muted">Check the profile first in case the post is already there. Then follow these steps.</p>
      <div className="stack">
        <div>
          <b>1. Copy the text</b>
          <div className="bubble" style={{ margin: '6px 0' }}>
            {text || 'No text'}
          </div>
          {text && <Copy text={text} />}
        </div>
        {media.length > 0 && (
          <div>
            <b>2. Download the media</b>
            <div className="row wrap" style={{ marginTop: 6 }}>
              {media.map((m: string, i: number) => (
                <a key={m} className="btn s" href={mediaSrc({ id: m }, true)}>
                  File {i + 1}
                </a>
              ))}
            </div>
          </div>
        )}
        {home[t.platform] && (
          <div>
            <b>{media.length ? 3 : 2}. Post it</b>
            <div style={{ marginTop: 6 }}>
              <a className="btn s" href={home[t.platform]} target="_blank" rel="noreferrer">
                Open {platform(t.platform).name}
              </a>
            </div>
          </div>
        )}
        <Field label="Address of the published post" hint="Optional, so the team can find it">
          <Input type="url" placeholder="https://" value={url} onValue={set} />
        </Field>
      </div>
    </Modal>
  );
}
function Notes({ post, reload }: any) {
  const [t, set] = useState(''),
    act = useAction();
  return (
    <Panel title="Team notes">
      {post.comments?.length > 0 && (
        <div className="list" style={{ marginBottom: 12 }}>
          {post.comments.map((c: any) => (
            <div key={c.id}>
              <b>{c.name}</b> <span className="muted small">{ago(c.at)}</span>
              <p className="pre">{c.body}</p>
            </div>
          ))}
        </div>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (t.trim())
            act.run('c', async () => {
              await api.post('/comments', { type: 'post', id: post.id, body: t });
              set('');
              await reload();
            });
        }}
      >
        <Input aria-label="Write a note" placeholder="Notes stay inside Thira" value={t} onValue={set} />
        <Btn type="submit" busy={!!act.busy}>
          Add
        </Btn>
      </form>
    </Panel>
  );
}
const tagged = (t: string) =>
  t.split(/(https?:\/\/\S+|[#@][\p{L}\p{N}_.]+)/u).map((x, i) =>
    i % 2 ? (
      <span key={i} className="tag">
        {x}
      </span>
    ) : (
      x
    ),
  );
function Preview({ a, v, text, media, known }: { a: any; v?: Var; text: string; media: Media[]; known: Record<string, Media> }) {
  const p = pf(a.platform),
    o = v?.options ?? {},
    cover = known[o.thumbnail || o.cover],
    top = ['instagram', 'youtube', 'tiktok', 'pinterest'].includes(p.id),
    md = media.length > 0 && (
      <div className={cx('md', media.length > 1 && 'many')}>
        {media
          .slice(0, 4)
          .map((m) =>
            m.kind === 'video' ? (
              <video
                key={m.id}
                src={mediaSrc(m)}
                poster={cover ? mediaSrc(cover) : (m.thumb ?? undefined)}
                controls
                muted
                playsInline
                preload="none"
              />
            ) : (
              <img key={m.id} src={mediaSrc(m)} alt={m.alt} />
            ),
          )}
      </div>
    ),
    thread: string[] = o.thread ?? [],
    cut = p.id === 'instagram' ? 125 : p.id === 'linkedin' ? 210 : p.id === 'facebook' ? 480 : 0,
    [more, setMore] = useState(false);
  const body = text && (
    <div className="tx">
      {tagged(!more && cut && text.length > cut ? text.slice(0, cut) + '…' : text)}
      {cut > 0 && text.length > cut && (
        <button type="button" className="btn quiet s" onClick={() => setMore(!more)}>
          {more ? 'less' : 'more'}
        </button>
      )}
    </div>
  );
  return (
    <div className="preview">
      <div className="ph">
        <Mark p={p.id} size={34} />
        <div className="grow">
          <div className="strong clip">{a.name}</div>
          <div className="muted small clip">{a.username ? '@' + a.username.replace(/^@/, '') : p.name}</div>
        </div>
      </div>
      {o.title && ['youtube', 'pinterest'].includes(p.id) && <div className="tx strong">{o.title}</div>}
      {o.spoiler && <div className="tx muted">Content warning: {o.spoiler}</div>}
      {top ? (
        <>
          {md}
          {text && <div style={{ height: 12 }} />}
          {body}
        </>
      ) : (
        <>
          {body}
          {md}
        </>
      )}
      {!text && !media.length && <div className="tx muted">Your post appears here as you write.</div>}
      {thread.map((t, i) => (
        <div key={i} style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <div className="tx">{tagged(t)}</div>
        </div>
      ))}
      {o.firstComment && (
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
          <div className="tx small">
            <b>First comment: </b>
            {tagged(o.firstComment)}
          </div>
        </div>
      )}
    </div>
  );
}
