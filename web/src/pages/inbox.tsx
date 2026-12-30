import { useState } from 'react';
import { ArrowLeft, Check, ExternalLink, InboxIcon, MailOpen, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { PLATFORMS } from '../../../shared/platforms';
import { api, refresh, useApi } from '../api';
import { AccountAvatar, Btn, Empty, Head, Input, Load, Note, Pick, Pill, Seg, Skel, pf, toast, useAction } from '../ui';
import { ago, cx, useSession } from '../util';
const KIND: Record<string, string> = { reply: 'Reply', mention: 'Mention', comment: 'Comment', review: 'Review' },
  MOOD: Record<string, 'good' | 'bad' | undefined> = { positive: 'good', negative: 'bad' };

export default function Inbox() {
  const s = useSession(),
    [status, setStatus] = useState<'open' | 'done'>('open'),
    [f, setF] = useState({ platform: '', kind: '', who: '', priority: '', unread: false }),
    [q, setQ] = useState(''),
    [cur, setCur] = useState('');
  const l = useApi<any[]>(
      `/inbox?status=${status}&q=${encodeURIComponent(q)}${f.platform ? '&platform=' + f.platform : ''}${f.kind ? '&kind=' + f.kind : ''}${f.who ? '&assignee=' + s.user.id : ''}${f.priority ? '&priority=' + f.priority : ''}${f.unread ? '&unread=1' : ''}`,
      { every: 30000 },
    ),
    able = PLATFORMS.filter((p) => p.caps.comments !== 'no')
      .map((p) => p.name)
      .join(', ');
  return (
    <div className="page">
      <Head title="Inbox" sub="Comments, replies, mentions and reviews from your connected accounts." />
      <div className="row wrap">
        <Seg
          label="Status"
          value={status}
          onValue={(v) => {
            setStatus(v);
            setCur('');
          }}
          options={[
            ['open', 'Open'],
            ['done', 'Done'],
          ]}
        />
        <Input type="search" aria-label="Search inbox" placeholder="Search" style={{ width: 180 }} value={q} onValue={setQ} />
        <Pick
          aria-label="Network"
          style={{ width: 'auto' }}
          value={f.platform}
          options={[
            ['', 'All networks'],
            ...PLATFORMS.filter((p) => p.caps.comments !== 'no').map((p) => [p.id, p.name] as [string, string]),
          ]}
          onValue={(platform) => setF({ ...f, platform })}
        />
        <Pick
          aria-label="Kind"
          style={{ width: 'auto' }}
          value={f.kind}
          options={[['', 'All kinds'], ...(Object.entries(KIND) as [string, string][])]}
          onValue={(kind) => setF({ ...f, kind })}
        />
        <Pick
          aria-label="Assigned"
          style={{ width: 'auto' }}
          value={f.who}
          options={[
            ['', 'Anyone'],
            ['me', 'Assigned to me'],
          ]}
          onValue={(who) => setF({ ...f, who })}
        />
        <Pick
          aria-label="Priority"
          style={{ width: 'auto' }}
          value={f.priority}
          options={[
            ['', 'Any priority'],
            ['high', 'High'],
            ['normal', 'Normal'],
            ['low', 'Low'],
          ]}
          onValue={(priority) => setF({ ...f, priority })}
        />
        <Btn small aria-pressed={f.unread} onClick={() => setF({ ...f, unread: !f.unread })}>
          Unread
        </Btn>
      </div>
      <div className={cx('inbox', cur && 'reading')}>
        <div className="items">
          <Load q={l} h={300}>
            {(d) =>
              d.length ? (
                d.map((c: any) => (
                  <button key={c.id} className={cx('item', c.unread && 'unread')} aria-current={cur === c.id} onClick={() => setCur(c.id)}>
                    <span style={{ gridRow: 'span 2' }}>
                      <AccountAvatar a={{ avatar_url: c.avatar_url, name: c.author, platform: c.platform }} size={36} />
                    </span>
                    <span className="row between">
                      <span className="who clip">{c.author}</span>
                      <span className="muted small nowrap">{ago(c.last_at)}</span>
                    </span>
                    <span className="muted small clamp">{c.snippet || 'No text'}</span>
                    <span />
                    <span className="row wrap" style={{ gap: 5, marginTop: 4 }}>
                      <span className="muted small">{KIND[c.kind] ?? c.kind}</span>
                      {c.priority === 'high' && <Pill kind="bad">High</Pill>}
                      {c.labels.map((x: string) => (
                        <Pill key={x}>{x}</Pill>
                      ))}
                      {c.assignee_name && <span className="muted small">· {c.assignee_name}</span>}
                    </span>
                  </button>
                ))
              ) : (
                <Empty icon={<InboxIcon size={28} />} title={status === 'open' ? 'All caught up' : 'Nothing here yet'}>
                  New activity is collected every few hours. Networks that allow it: {able}.
                </Empty>
              )
            }
          </Load>
        </div>
        {cur ? (
          <Convo key={cur} id={cur} onBack={() => setCur('')} />
        ) : (
          <div className="convo">
            <Empty title="Choose a conversation">Direct messages are not included: the networks only open them to approved partners.</Empty>
          </div>
        )}
      </div>
    </div>
  );
}
function Convo({ id, onBack }: { id: string; onBack: () => void }) {
  const s = useSession(),
    q = useApi('/inbox/' + id),
    team = useApi('/team'),
    [t, setT] = useState(''),
    [mode, setMode] = useState<'reply' | 'note'>('reply'),
    [ideas, setIdeas] = useState<string[]>([]),
    [label, setLabel] = useState(''),
    act = useAction(),
    can = s.can('inbox.reply'),
    saved = useSaved();
  const set = (b: any, done?: string) =>
    act.run(
      'p',
      async () => {
        await api.patch('/inbox/' + id, b);
        refresh('/inbox');
      },
      done,
    );
  if (!q.data)
    return (
      <div className="convo" style={{ padding: 18 }}>
        {q.error ? <Load q={q}>{() => null}</Load> : <Skel h={200} />}
      </div>
    );
  const c = q.data;
  const feed = [
    ...c.messages.map((m: any) => ({ ...m, k: m.direction })),
    ...c.notes.map((n: any) => ({ ...n, text: n.body, author: n.name, k: 'note' })),
  ].sort((a, b) => a.at - b.at);
  return (
    <div className="convo">
      <div className="row wrap" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
        <Btn small kind="quiet" className="menu-btn" icon={<ArrowLeft size={17} />} aria-label="Back to the list" onClick={onBack} />
        <b className="grow clip">{c.author}</b>
        {c.sentiment && <Pill kind={MOOD[c.sentiment]}>{c.sentiment}</Pill>}
        {c.url && (
          <a className="btn s" href={c.url} target="_blank" rel="noreferrer">
            <ExternalLink size={14} />
            Open
          </a>
        )}
        {can && (
          <>
            <Btn
              small
              kind="quiet"
              icon={<MailOpen size={16} />}
              aria-label="Mark as unread"
              onClick={() => {
                set({ unread: true });
                onBack();
              }}
            />
            <Btn
              small
              icon={c.status === 'open' ? <Check size={15} /> : <RotateCcw size={15} />}
              onClick={() => {
                set({ status: c.status === 'open' ? 'done' : 'open' }, c.status === 'open' ? 'Marked as done' : 'Opened again');
                onBack();
              }}
            >
              {c.status === 'open' ? 'Done' : 'Reopen'}
            </Btn>
          </>
        )}
      </div>
      {can && (
        <div className="row wrap" style={{ padding: '8px 16px', borderBottom: '1px solid var(--line)' }}>
          <Pick
            aria-label="Assign to"
            style={{ width: 150 }}
            value={c.assignee ?? ''}
            options={[['', 'Not assigned'], ...(team.data?.members ?? []).map((m: any) => [m.id, m.name] as [string, string])]}
            onValue={(v) => set({ assignee: v || null })}
          />
          <Pick
            aria-label="Priority"
            style={{ width: 130 }}
            value={c.priority}
            options={[
              ['high', 'High priority'],
              ['normal', 'Normal'],
              ['low', 'Low priority'],
            ]}
            onValue={(priority) => set({ priority })}
          />
          {c.labels.map((x: string) => (
            <span key={x} className="pill">
              {x}
              <button
                className="btn quiet s icon"
                style={{ minHeight: 18, width: 18 }}
                aria-label={'Remove ' + x}
                onClick={() => set({ labels: c.labels.filter((y: string) => y !== x) })}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (label.trim()) set({ labels: [...new Set([...c.labels, label.trim()])] });
              setLabel('');
            }}
          >
            <Input aria-label="Add a label" placeholder="Add label" style={{ width: 110 }} value={label} onValue={setLabel} />
          </form>
        </div>
      )}
      <div className="msgs">
        {c.context && <div className="muted small">About: {c.context}</div>}
        {feed.map((m: any) => (
          <div key={m.id} className={cx('msg', m.k === 'out' && 'out', m.k === 'note' && 'note-msg')}>
            {m.k !== 'in' && (
              <div className="small" style={{ opacity: 0.8 }}>
                {m.author}
                {m.k === 'note' && ' · team note'}
              </div>
            )}
            {m.text}
            <div className="small" style={{ opacity: 0.7 }}>
              {ago(m.at)}
            </div>
          </div>
        ))}
      </div>
      {can && (
        <div className="stack s" style={{ padding: 14, borderTop: '1px solid var(--line)' }}>
          {ideas.length > 0 && (
            <div className="stack s">
              {ideas.map((x) => (
                <button
                  key={x}
                  className="btn s"
                  style={{ whiteSpace: 'normal', textAlign: 'left', justifyContent: 'flex-start' }}
                  onClick={() => {
                    setT(x);
                    setIdeas([]);
                    setMode('reply');
                  }}
                >
                  {x}
                </button>
              ))}
            </div>
          )}
          <div className="row between wrap">
            <Seg
              label="Type"
              value={mode}
              onValue={setMode}
              options={[
                ['reply', 'Reply'],
                ['note', 'Team note'],
              ]}
            />
            <div className="row wrap">
              {mode === 'reply' && !!saved.length && (
                <Pick
                  aria-label="Saved reply"
                  style={{ width: 140 }}
                  value=""
                  options={[['', 'Saved replies'], ...saved.map((x) => [x.body, x.name] as [string, string])]}
                  onValue={(v) => v && setT(v)}
                />
              )}
              {s.can('ai.use') && (
                <Btn
                  small
                  kind="quiet"
                  icon={<Sparkles size={15} />}
                  busy={act.busy === 'ai'}
                  onClick={() =>
                    act.run('ai', async () => {
                      const r = await api.post(`/inbox/${id}/suggest`);
                      setIdeas(r.replies);
                      refresh('/inbox');
                    })
                  }
                >
                  Suggest
                </Btn>
              )}
            </div>
          </div>
          <form
            className="row top"
            onSubmit={(e) => {
              e.preventDefault();
              if (!t.trim()) return;
              act.run('s', async () => {
                if (mode === 'reply') {
                  await api.post(`/inbox/${id}/reply`, { text: t });
                  toast('Reply sent');
                } else await api.post('/comments', { type: 'conversation', id, body: t });
                setT('');
                q.reload();
                refresh('/inbox?');
              });
            }}
          >
            <textarea
              className="in"
              style={{ minHeight: 68 }}
              aria-label={mode === 'reply' ? 'Your reply' : 'Team note'}
              placeholder={mode === 'reply' ? `Reply on ${pf(c.platform ?? '')?.name ?? 'the network'}` : 'Only your team sees this'}
              value={t}
              onChange={(e) => setT(e.target.value)}
            />
            <Btn type="submit" kind="primary" icon={<Send size={16} />} aria-label="Send" busy={act.busy === 's'} disabled={!t.trim()} />
          </form>
        </div>
      )}
      {!can && <Note>Your role can read but not reply.</Note>}
    </div>
  );
}
function useSaved(): any[] {
  return useApi<any[]>('/templates').data?.filter((t) => t.kind === 'caption' && t.body.length < 600) ?? [];
}
