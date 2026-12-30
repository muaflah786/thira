import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  CircleDashed,
  Clock,
  FileText,
  ImagePlus,
  Loader2,
  PenLine,
  Send,
  Sparkles,
  Video,
} from 'lucide-react';
import { api, ApiError, refresh, request, useApi } from '../api';
import { uploadFile } from '../upload';
import {
  AccountPicker,
  Area,
  Btn,
  Copy,
  Empty,
  Field,
  Head,
  Input,
  Load,
  Note,
  Panel,
  Pick,
  Pill,
  Tabs,
  pf,
  toast,
  useAction,
} from '../ui';
import { ago, cx, useSession } from '../util';

type Tab = 'assistant' | 'write' | 'agents' | 'image' | 'video';
export default function AiStudio() {
  const sp = new URLSearchParams(useSearch()),
    q = useApi('/ai'),
    s = useSession();
  const [tab, setTab] = useState<Tab>((sp.get('tab') as Tab) || 'assistant');
  useEffect(() => {
    const t = sp.get('tab') as Tab;
    if (t) setTab(t);
  }, [sp.get('tab')]);
  if (!s.can('ai.use'))
    return (
      <div className="page">
        <Head title="AI Studio" />
        <Empty title="Your role does not include AI Studio" />
      </div>
    );
  return (
    <div className="page">
      <Head title="AI Studio" sub="Drafts, ideas and answers based on your own data. Nothing is published without you.">
        {q.data?.configured && <Pill kind="good">{q.data.providers.find((p: any) => p.id === q.data.provider)?.name}</Pill>}
      </Head>
      {q.data && !q.data.configured && (
        <Note kind="warn">
          <div className="row between wrap">
            <span>No AI model is connected. Writing tools and agents need one. The assistant still answers with computed figures.</span>
            {s.can('settings.manage') && (
              <Link className="btn s" href="/settings?tab=ai">
                Set up AI
              </Link>
            )}
          </div>
        </Note>
      )}
      <Tabs
        value={tab}
        onValue={setTab}
        tabs={[
          ['assistant', 'Assistant'],
          ['write', 'Writing tools'],
          ['agents', 'Agents'],
          ['image', 'Images'],
          ['video', 'Video and speech'],
        ]}
      />
      <Load q={q}>
        {(d) =>
          tab === 'assistant' ? (
            <Assistant />
          ) : tab === 'write' ? (
            <Write tools={d.tools} />
          ) : tab === 'agents' ? (
            <Agents d={d} />
          ) : tab === 'image' ? (
            <Images hosted={d.hosted} />
          ) : (
            <VideoTools hosted={d.hosted} />
          )
        }
      </Load>
    </div>
  );
}

const ASK = [
  'How did my posts do this month?',
  'Which kind of post works best for me?',
  'What should I post this week? Draft three posts.',
  'How do I compare with my competitors?',
];
function Assistant() {
  const [log, setLog] = useState<any[]>([]),
    [t, setT] = useState(''),
    act = useAction(),
    [, go] = useLocation(),
    end = useRef<HTMLDivElement>(null),
    s = useSession();
  useEffect(() => {
    if (log.length) end.current?.scrollIntoView({ block: 'nearest' });
  }, [log.length]);
  const send = (text: string) => {
    if (!text.trim()) return;
    const next = [...log, { role: 'user', content: text }];
    setLog(next);
    setT('');
    act
      .run('a', async () => {
        const r = await api.post('/ai/assistant', {
          messages: next.slice(-12).map(({ role, content }) => ({ role, content: content.slice(0, 6000) })),
        });
        setLog([...next, { role: 'assistant', content: r.answer, ...r }]);
      })
      .then((ok) => {
        if (!ok) {
          setLog(log);
          setT(text);
        }
      });
  };
  return (
    <Panel>
      <div className="stack">
        {!log.length && (
          <Empty icon={<Bot size={30} />} title="Ask about your accounts">
            Answers use figures computed from your stored data, listed under each answer so you can check them.
          </Empty>
        )}
        {log.map((m, i) => (
          <div key={i} className="stack s" style={m.role === 'user' ? { justifyItems: 'end' } : undefined}>
            <div className={cx('bubble', m.role === 'user' && 'me')}>{m.content}</div>
            {m.facts?.length > 0 && (
              <details open={!!m.computedOnly}>
                <summary className="small muted">The {m.facts.length} figures behind this answer</summary>
                <ul className="small stack s" style={{ marginTop: 8 }}>
                  {m.facts.map((f: string) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </details>
            )}
            {m.actions?.map((a: any, k: number) => (
              <div key={k} className="panel stack s">
                <b>{a.title || 'Draft'}</b>
                <p className="pre">{a.text}</p>
                {s.can('post.create') && (
                  <div>
                    <Btn
                      small
                      icon={<PenLine size={15} />}
                      onClick={() =>
                        act.run('d' + k, async () => {
                          const p = await api.post('/posts', { title: a.title, body: a.text, targets: [] });
                          go('/compose/' + p.id);
                        })
                      }
                    >
                      Save as draft
                    </Btn>
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
        {act.busy === 'a' && (
          <div className="row muted">
            <Loader2 size={17} className="spin" />
            Working on it…
          </div>
        )}
        <div ref={end} />
        {!log.length && (
          <div className="chips">
            {ASK.map((x) => (
              <button key={x} className="chip plain" onClick={() => send(x)}>
                {x}
              </button>
            ))}
          </div>
        )}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            send(t);
          }}
        >
          <Input aria-label="Your question" placeholder="Ask a question" value={t} maxLength={6000} onValue={setT} />
          <Btn type="submit" kind="primary" icon={<Send size={17} />} aria-label="Send" busy={act.busy === 'a'} disabled={!t.trim()} />
        </form>
      </div>
    </Panel>
  );
}

function Problem({ e }: { e: ApiError | null }) {
  return (
    e && (
      <Note kind="bad">
        {e.message}
        {e.code === 'ai_not_configured' && (
          <>
            {' '}
            <Link href="/settings?tab=ai">Set up AI</Link>
          </>
        )}
      </Note>
    )
  );
}
function Write({ tools }: { tools: any[] }) {
  const [tool, setTool] = useState(tools[0].id),
    [f, set] = useState({ prompt: '', tone: '', language: '' }),
    [out, setOut] = useState<string[]>([]),
    [err, setErr] = useState<ApiError | null>(null),
    act = useAction(),
    [, go] = useLocation(),
    s = useSession(),
    cur = tools.find((t) => t.id === tool);
  return (
    <div className="cols-main">
      <Panel title={cur.name}>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            act.run('g', async () => {
              setErr(null);
              try {
                setOut(
                  await api.post('/ai/generate', { tool, prompt: f.prompt, tone: f.tone || undefined, language: f.language || undefined }),
                );
                refresh('/ai');
              } catch (x: any) {
                setErr(x);
              }
            });
          }}
        >
          <Field label={cur.hint}>
            <Area required maxLength={24000} style={{ minHeight: 140 }} value={f.prompt} onValue={(prompt) => set({ ...f, prompt })} />
          </Field>
          <div className="cols2">
            <Field label="Tone">
              <Input placeholder="Friendly and direct" value={f.tone} onValue={(tone) => set({ ...f, tone })} />
            </Field>
            <Field label={tool === 'translate' ? 'Translate into' : 'Language'}>
              <Input
                required={tool === 'translate'}
                placeholder={tool === 'translate' ? 'Malayalam' : 'Same as the text'}
                value={f.language}
                onValue={(language) => set({ ...f, language })}
              />
            </Field>
          </div>
          <div>
            <Btn type="submit" kind="primary" icon={<Sparkles size={16} />} busy={!!act.busy}>
              Write
            </Btn>
          </div>
        </form>
        <Problem e={err} />
        {out.length > 0 && (
          <div className="stack" style={{ marginTop: 18 }}>
            {tool === 'hashtags' ? (
              <div className="bubble">
                <p>{out.join(' ')}</p>
                <div style={{ marginTop: 8 }}>
                  <Copy text={out.join(' ')} />
                </div>
              </div>
            ) : (
              out.map((o, i) => (
                <div className="bubble" key={i}>
                  <p className="pre">{o}</p>
                  <div className="row" style={{ marginTop: 8 }}>
                    <Copy text={o} />
                    {s.can('post.create') && (
                      <Btn
                        small
                        onClick={() =>
                          act.run('d', async () => {
                            const p = await api.post('/posts', { title: '', body: o, targets: [] });
                            go('/compose/' + p.id);
                          })
                        }
                      >
                        Start a post
                      </Btn>
                    )}
                  </div>
                </div>
              ))
            )}
            <p className="hint">Check facts and names before publishing.</p>
          </div>
        )}
      </Panel>
      <Panel title="Tools">
        <div className="chips">
          {tools.map((t) => (
            <button
              key={t.id}
              className="chip plain"
              aria-pressed={t.id === tool}
              onClick={() => {
                setTool(t.id);
                setOut([]);
                setErr(null);
              }}
            >
              {t.name}
            </button>
          ))}
        </div>
      </Panel>
    </div>
  );
}

const ICON: any = {
  done: <CheckCircle2 size={20} color="var(--good)" />,
  running: <Loader2 size={20} className="spin" />,
  failed: <AlertTriangle size={20} color="var(--bad)" />,
  waiting: <Clock size={20} color="var(--warn)" />,
  pending: <CircleDashed size={20} color="var(--ink-2)" />,
};
const RUN: Record<string, [any, string]> = {
  running: ['info', 'Working'],
  waiting: ['warn', 'Waiting for you'],
  done: ['good', 'Finished'],
  failed: ['bad', 'Stopped'],
  cancelled: [undefined, 'Cancelled'],
};
function Agents({ d }: { d: any }) {
  const s = useSession(),
    runs = useApi<any[]>('/agent-runs', { every: 3500 }),
    acc = useApi<any[]>('/accounts'),
    camps = useApi<any[]>('/campaigns'),
    act = useAction(),
    [err, setErr] = useState<ApiError | null>(null);
  const [f, set] = useState({
    goal: '',
    pipeline: 'campaign',
    accounts: [] as string[],
    campaignId: '',
    count: '3',
    agents: [] as string[],
  });
  const start = () =>
    act.run('s', async () => {
      setErr(null);
      try {
        await api.post('/agent-runs', {
          goal: f.goal,
          ...(f.pipeline === 'pick'
            ? { agents: d.agents.filter((a: any) => f.agents.includes(a.id)).map((a: any) => a.id) }
            : f.pipeline !== 'auto'
              ? { pipeline: f.pipeline }
              : {}),
          accounts: f.accounts,
          campaignId: f.campaignId || undefined,
          count: Math.min(7, Math.max(1, Number(f.count) || 3)),
        });
        set({ ...f, goal: '' });
        refresh('/agent-runs');
        toast('The agents have started');
      } catch (e: any) {
        setErr(e);
      }
    });
  const step = (id: string, a: string) =>
    act.run(id + a, async () => {
      await api.post(`/agent-runs/${id}/${a}`);
      refresh('/agent-runs');
    });
  return (
    <>
      <Panel title="Give the agents a goal">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <Field label="Goal">
            <Area
              required
              maxLength={4000}
              placeholder="Example: Create a 5-post campaign about our monsoon trekking season for people in their twenties"
              value={f.goal}
              onValue={(goal) => set({ ...f, goal })}
            />
          </Field>
          <div className="cols2">
            <Field label="Which agents">
              <Pick
                value={f.pipeline}
                options={[
                  ...Object.entries(d.pipelines).map(([k, v]: any) => [k, v.name] as [string, string]),
                  ['auto', 'Let the AI choose'],
                  ['pick', 'I will choose'],
                ]}
                onValue={(pipeline) => set({ ...f, pipeline })}
              />
            </Field>
            <Field label="Number of posts">
              <Input type="number" min={1} max={7} value={f.count} onValue={(count) => set({ ...f, count })} />
            </Field>
          </div>
          {f.pipeline === 'pick' && (
            <div className="chips">
              {d.agents.map((a: any) => (
                <button
                  type="button"
                  key={a.id}
                  className="chip plain"
                  title={a.duty}
                  aria-pressed={f.agents.includes(a.id)}
                  onClick={() => set({ ...f, agents: f.agents.includes(a.id) ? f.agents.filter((x) => x !== a.id) : [...f.agents, a.id] })}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}
          {!!acc.data?.length && (
            <div className="stack s">
              <span className="label">Accounts to write for</span>
              <AccountPicker
                accounts={acc.data.filter((a) => pf(a.platform).caps.schedule !== 'no')}
                value={f.accounts}
                onValue={(accounts) => set({ ...f, accounts })}
              />
            </div>
          )}
          {!!camps.data?.length && (
            <Field label="Add the posts to a campaign">
              <Pick
                value={f.campaignId}
                options={[['', 'None'], ...camps.data.map((c) => [c.id, c.name] as [string, string])]}
                onValue={(campaignId) => set({ ...f, campaignId })}
              />
            </Field>
          )}
          <Problem e={err} />
          <div>
            <Btn
              type="submit"
              kind="primary"
              icon={<Bot size={17} />}
              busy={act.busy === 's'}
              disabled={!f.goal.trim() || (f.pipeline === 'pick' && !f.agents.length)}
            >
              Start
            </Btn>
          </div>
        </form>
      </Panel>
      {runs.data?.map((r) => (
        <Panel
          key={r.id}
          title={<span className="clamp">{r.goal}</span>}
          action={<Pill kind={RUN[r.status]?.[0]}>{RUN[r.status]?.[1] ?? r.status}</Pill>}
        >
          <p className="muted small" style={{ marginBottom: 12 }}>
            Started {ago(r.created_at)}
          </p>
          <div className="steps">
            {r.plan.map((p: any, i: number) => {
              const g = d.agents.find((x: any) => x.id === p.agent),
                lines = r.log.filter((l: any) => l.agent === p.agent && l.message !== p.summary);
              return (
                <div className="step" key={i}>
                  <span style={{ background: 'var(--surface)', zIndex: 1, lineHeight: 0, alignSelf: 'start' }}>{ICON[p.status]}</span>
                  <div>
                    <b>{g?.name}</b>
                    <p className="small muted">{p.summary ?? g?.duty}</p>
                    {lines.length > 0 && (
                      <details>
                        <summary className="small muted">Details</summary>
                        <ul className="small stack s">
                          {lines.map((l: any, k: number) => (
                            <li key={k}>{l.message}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {r.context.sources?.length > 0 && (
            <p className="small">
              Sources:{' '}
              {r.context.sources.map((x: any, i: number) => (
                <span key={x.url}>
                  {i > 0 && ', '}
                  <a href={x.url} target="_blank" rel="noreferrer">
                    {x.title}
                  </a>
                </span>
              ))}
            </p>
          )}
          {r.context.replies?.length > 0 && (
            <div className="list">
              {r.context.replies.map((x: any) => (
                <div key={x.conversationId}>
                  <div className="small muted">
                    {x.author}: {x.text}
                  </div>
                  <p>{x.reply}</p>
                  <Copy text={x.reply} />
                </div>
              ))}
            </div>
          )}
          <div className="row wrap" style={{ marginTop: 10 }}>
            {r.status === 'waiting' && s.can('post.publish') && (
              <Btn kind="primary" busy={act.busy === r.id + 'approve'} onClick={() => step(r.id, 'approve')}>
                Approve and schedule
              </Btn>
            )}
            {r.status === 'failed' && (
              <Btn busy={act.busy === r.id + 'retry'} onClick={() => step(r.id, 'retry')}>
                Try the failed step again
              </Btn>
            )}
            {['running', 'waiting'].includes(r.status) && (
              <Btn kind="quiet" onClick={() => step(r.id, 'cancel')}>
                Stop
              </Btn>
            )}
            {r.context.drafts?.map((x: string, i: number) => (
              <Link key={x} className="btn s" href={'/compose/' + x}>
                <FileText size={15} />
                Draft {i + 1}
              </Link>
            ))}
            {r.context.reportId && (
              <Link className="btn s" href={'/reports/' + r.context.reportId}>
                Open the report
              </Link>
            )}
            {r.context.workflowId && (
              <Link className="btn s" href="/automation">
                Check the automation
              </Link>
            )}
          </div>
        </Panel>
      ))}
      <Panel title="The agents">
        <div className="cols2">
          {d.agents.map((a: any) => (
            <div key={a.id}>
              <b>{a.name}</b>
              <p className="small muted">{a.duty}</p>
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}

function Images({ hosted }: { hosted: boolean }) {
  const [p, setP] = useState(''),
    [img, setImg] = useState<{ url: string; blob: Blob } | null>(null),
    [err, setErr] = useState<ApiError | null>(null),
    act = useAction(),
    [, go] = useLocation(),
    s = useSession();
  useEffect(
    () => () => {
      if (img) URL.revokeObjectURL(img.url);
    },
    [img],
  );
  if (!hosted)
    return (
      <Panel>
        <Empty icon={<ImagePlus size={30} />} title="Image generation needs Workers AI">
          It is available when Thira runs on Cloudflare. In the media library you can still crop, resize, filter and add text to images.
        </Empty>
      </Panel>
    );
  return (
    <Panel title="Create an image">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          act.run('i', async () => {
            setErr(null);
            try {
              const b = await (await request('POST', '/ai/image', { prompt: p })).blob();
              setImg({ blob: b, url: URL.createObjectURL(b) });
            } catch (x: any) {
              setErr(x);
            }
          });
        }}
      >
        <Field label="Describe the image" hint="Uses the free daily Workers AI allowance">
          <Area required maxLength={2000} value={p} onValue={setP} />
        </Field>
        <div>
          <Btn type="submit" kind="primary" icon={<Sparkles size={16} />} busy={act.busy === 'i'}>
            Create
          </Btn>
        </div>
      </form>
      <Problem e={err} />
      {img && (
        <div className="stack" style={{ marginTop: 16 }}>
          <img src={img.url} alt={p} style={{ maxWidth: 'min(520px, 100%)', borderRadius: 12 }} />
          {s.can('media.manage') && (
            <div className="row">
              <Btn
                busy={act.busy === 'u'}
                onClick={() =>
                  act.run('u', async () => {
                    const m = await uploadFile(img.blob, 'ai-' + Date.now() + '.jpg', { alt: p.slice(0, 300) });
                    go('/compose?media=' + m.media.id);
                  })
                }
              >
                Save and use in a post
              </Btn>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
const VIDEO: [string, string][] = [
  ['Trim and cut', 'Pick start and end times'],
  ['Vertical, square and wide versions', 'Crop for Reels, Shorts, TikTok or the feed'],
  ['Compress', 'Get under a network’s size limit'],
  ['Speed and mute', 'Change pace or remove the sound'],
  ['Thumbnail from any frame', 'Then add text to it in the image editor'],
  ['Extract the audio', 'Save the soundtrack as a file'],
];
function VideoTools({ hosted }: { hosted: boolean }) {
  return (
    <Panel
      title="Video tools"
      action={
        <Link className="btn primary" href="/media">
          <Video size={16} />
          Choose a video
        </Link>
      }
    >
      <p className="muted" style={{ marginBottom: 14 }}>
        Open a video in the media library and choose Edit. Processing happens on your own device, so nothing is sent to another service and
        there is no monthly limit.
      </p>
      <div className="cols2">
        {VIDEO.map(([a, b]) => (
          <div key={a}>
            <b>{a}</b>
            <p className="small muted">{b}</p>
          </div>
        ))}
        <div>
          <b>Transcript and subtitles</b>
          <p className="small muted">
            {hosted
              ? 'Speech is transcribed by Workers AI. Download an SRT file or turn the transcript into posts.'
              : 'Needs Workers AI, which is available when Thira runs on Cloudflare.'}
          </p>
        </div>
      </div>
    </Panel>
  );
}
