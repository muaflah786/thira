import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Rss, Trash2, Workflow } from 'lucide-react';
import { ACTIONS, PLATFORMS, TRIGGERS } from '../../../shared/platforms';
import { api, refresh, useApi } from '../api';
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
  Modal,
  Note,
  Panel,
  Pick,
  Pill,
  Switch,
  Tabs,
  confirm,
  pf,
  useAction,
} from '../ui';
import { ago, useSession } from '../util';

const name = (l: [string, string][], k: string) => l.find((x) => x[0] === k)?.[1] ?? k;
/** The values each event carries. They are offered as conditions and as {placeholders}. */
const FIELDS: Record<string, [string, string][]> = {
  'post.published': [
    ['platform', 'Network'],
    ['text', 'Post text'],
    ['title', 'Title'],
    ['url', 'Post address'],
    ['source', 'Made by'],
  ],
  'post.failed': [
    ['platform', 'Network'],
    ['error', 'Error message'],
  ],
  'post.approved': [['text', 'Post text']],
  'media.uploaded': [
    ['name', 'File name'],
    ['kind', 'Kind (image or video)'],
    ['folder', 'Folder'],
    ['text', 'Name as text'],
  ],
  'feed.item': [
    ['title', 'Title'],
    ['summary', 'Summary'],
    ['link', 'Link'],
    ['feed', 'Feed name'],
  ],
  'campaign.started': [['name', 'Campaign name']],
  'metric.threshold': [
    ['platform', 'Network'],
    ['interactions', 'Interactions'],
    ['text', 'Post text'],
    ['url', 'Post address'],
  ],
  'engagement.drop': [
    ['percent', 'Drop in percent'],
    ['thisWeek', 'This week'],
    ['lastWeek', 'Last week'],
  ],
  'inbox.received': [
    ['platform', 'Network'],
    ['author', 'Author'],
    ['text', 'Message'],
    ['kind', 'Kind'],
  ],
  'webhook.received': [
    ['text', 'Text'],
    ['title', 'Title'],
    ['url', 'Address'],
  ],
};
const OPS: [string, string][] = [
  ['is', 'is'],
  ['is_not', 'is not'],
  ['contains', 'contains'],
  ['not_contains', 'does not contain'],
  ['gte', 'is at least'],
  ['lte', 'is at most'],
];
const RECIPES: any[] = [
  {
    name: 'Tell the team when a post fails',
    trigger: { type: 'post.failed' },
    conditions: [],
    actions: [{ type: 'notify', title: 'A post failed on {platform}', message: '{error}' }],
  },
  {
    name: 'Share popular posts again',
    trigger: { type: 'metric.threshold', value: 50 },
    conditions: [],
    actions: [{ type: 'create_draft', title: 'Popular post to reuse', text: '{text}' }],
  },
  {
    name: 'Flag messages that need care',
    trigger: { type: 'inbox.received' },
    conditions: [{ field: 'text', op: 'contains', value: 'refund' }],
    actions: [
      { type: 'label_conversation', label: 'Urgent', priority: 'high' },
      { type: 'notify', title: '{author} needs an answer', message: '{text}' },
    ],
  },
  {
    name: 'Draft a post for each new video',
    trigger: { type: 'media.uploaded' },
    conditions: [{ field: 'kind', op: 'is', value: 'video' }],
    actions: [{ type: 'create_draft', title: '{text}', text: '{text}' }],
  },
];

export default function Automation() {
  const s = useSession(),
    q = useApi<any[]>('/workflows'),
    [tab, setTab] = useState<'flows' | 'feeds'>('flows'),
    [edit, setEdit] = useState<any>(null),
    [runs, setRuns] = useState<any>(null),
    act = useAction(),
    can = s.can('automation.manage');
  return (
    <div className="page">
      <Head title="Automation" sub="When something happens, check it, then act. Every run is logged.">
        {can && tab === 'flows' && (
          <Btn
            kind="primary"
            icon={<Plus size={16} />}
            onClick={() =>
              setEdit({ name: '', trigger: { type: 'post.published' }, conditions: [], actions: [{ type: 'notify' }], retries: 2 })
            }
          >
            New automation
          </Btn>
        )}
      </Head>
      <Tabs
        value={tab}
        onValue={setTab}
        tabs={[
          ['flows', 'Automations'],
          ['feeds', 'RSS feeds'],
        ]}
      />
      {tab === 'feeds' ? (
        <Feeds can={can} />
      ) : (
        <Load q={q}>
          {(l) => (
            <>
              {l.length > 0 && (
                <Panel flush>
                  <div className="list pad">
                    {l.map((w: any) => (
                      <div key={w.id} className="row wrap">
                        {can && (
                          <Switch
                            label={'Switch on: ' + w.name}
                            checked={!!w.enabled}
                            onValue={() =>
                              act.run(w.id, async () => {
                                await api.post(`/workflows/${w.id}/toggle`);
                                refresh('/workflows');
                              })
                            }
                          />
                        )}
                        <div className="grow" style={{ minWidth: 200 }}>
                          <b>{w.name}</b>
                          <div className="muted small">
                            {name(TRIGGERS, w.trigger.type)} →{' '}
                            {w.actions.map((a: any) => name(ACTIONS, a.type).toLowerCase()).join(', then ')}
                          </div>
                        </div>
                        <Btn small kind="quiet" onClick={() => setRuns(w)}>
                          {w.runs} {w.runs === 1 ? 'run' : 'runs'}
                        </Btn>
                        {can && (
                          <>
                            <Btn small onClick={() => setEdit(w)}>
                              Edit
                            </Btn>
                            <Btn
                              small
                              kind="quiet"
                              icon={<Trash2 size={16} />}
                              aria-label={'Delete ' + w.name}
                              onClick={async () => {
                                if (
                                  await confirm({
                                    title: `Delete “${w.name}”?`,
                                    body: 'Its run history is deleted too.',
                                    action: 'Delete',
                                    danger: true,
                                  })
                                )
                                  act.run('d', async () => {
                                    await api.del('/workflows/' + w.id);
                                    refresh('/workflows');
                                  });
                              }}
                            />
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </Panel>
              )}
              {!l.length && (
                <Panel>
                  <Empty icon={<Workflow size={30} />} title="No automations yet">
                    Start with one of the examples below, or build your own.
                  </Empty>
                </Panel>
              )}
              {can && (
                <Panel title="Start from an example">
                  <div className="cols2">
                    {RECIPES.map((r) => (
                      <button
                        key={r.name}
                        className="btn"
                        style={{ justifyContent: 'flex-start', whiteSpace: 'normal', textAlign: 'left' }}
                        onClick={() => setEdit(structuredClone(r))}
                      >
                        {r.name}
                      </button>
                    ))}
                  </div>
                </Panel>
              )}
            </>
          )}
        </Load>
      )}
      {edit && <Builder w={edit} onClose={() => setEdit(null)} />}
      {runs && <Runs w={runs} onClose={() => setRuns(null)} />}
    </div>
  );
}

function Builder({ w, onClose }: { w: any; onClose: () => void }) {
  const [f, set] = useState<any>({ retries: 2, ...structuredClone(w) }),
    act = useAction(),
    acc = useApi<any[]>('/accounts'),
    camps = useApi<any[]>('/campaigns'),
    fields = FIELDS[f.trigger.type] ?? [],
    s = useSession();
  const setA = (i: number, p: any) => set({ ...f, actions: f.actions.map((a: any, k: number) => (k === i ? { ...a, ...p } : a)) }),
    setC = (i: number, p: any) => set({ ...f, conditions: f.conditions.map((c: any, k: number) => (k === i ? { ...c, ...p } : c)) });
  const move = (i: number) => {
    const a = [...f.actions];
    [a[i - 1], a[i]] = [a[i], a[i - 1]];
    set({ ...f, actions: a });
  };
  const save = (enabled: boolean) =>
    act.run(
      's',
      async () => {
        const b = { name: f.name, enabled, trigger: f.trigger, conditions: f.conditions, actions: f.actions, retries: Number(f.retries) };
        await (f.id ? api.put('/workflows/' + f.id, b) : api.post('/workflows', b));
        refresh('/workflows');
        onClose();
      },
      enabled ? 'Saved and switched on' : 'Saved, switched off',
    );
  const holders = fields.map((x) => `{${x[0]}}`).join('  ');
  return (
    <Modal
      wide
      title={f.id ? 'Edit automation' : 'New automation'}
      onClose={onClose}
      foot={
        <>
          <Btn disabled={!f.name.trim() || !f.actions.length} busy={!!act.busy} onClick={() => save(false)}>
            Save switched off
          </Btn>
          <Btn kind="primary" disabled={!f.name.trim() || !f.actions.length} busy={!!act.busy} onClick={() => save(true)}>
            Save and switch on
          </Btn>
        </>
      }
    >
      <Field label="Name">
        <Input value={f.name} maxLength={100} onValue={(v) => set({ ...f, name: v })} />
      </Field>
      <div className="flow">
        <div className="node when">
          <span className="kind">When</span>
          <Pick
            aria-label="Trigger"
            value={f.trigger.type}
            options={TRIGGERS}
            onValue={(type) =>
              set({
                ...f,
                trigger: { type, ...(type === 'metric.threshold' ? { value: 100 } : type === 'engagement.drop' ? { value: 20 } : {}) },
                conditions: [],
              })
            }
          />
          {f.trigger.type === 'metric.threshold' && (
            <Field label="Number of interactions">
              <Input
                type="number"
                min={1}
                value={f.trigger.value ?? ''}
                onValue={(v) => set({ ...f, trigger: { ...f.trigger, value: Number(v) } })}
              />
            </Field>
          )}
          {f.trigger.type === 'engagement.drop' && (
            <Field label="Drop of at least, in percent">
              <Input
                type="number"
                min={1}
                max={100}
                value={f.trigger.value ?? ''}
                onValue={(v) => set({ ...f, trigger: { ...f.trigger, value: Number(v) } })}
              />
            </Field>
          )}
          {f.trigger.type === 'webhook.received' &&
            (f.hook_token ? (
              <div className="stack s">
                <span className="small">Send a POST request with JSON to:</span>
                <code>
                  {location.origin}/hooks/{f.hook_token}
                </code>
                <div>
                  <Copy text={`${location.origin}/hooks/${f.hook_token}`} />
                </div>
              </div>
            ) : (
              <p className="hint">The address appears here after the first save.</p>
            ))}
        </div>
        <span className="link" />
        <div className="node if">
          <span className="kind">Only if</span>
          {!f.conditions.length && <p className="muted small">No conditions: it always continues.</p>}
          {f.conditions.map((c: any, i: number) => (
            <div key={i} className="row wrap">
              <Pick
                aria-label="Value"
                style={{ width: 'auto', flex: 1, minWidth: 120 }}
                value={c.field}
                options={fields.some((x) => x[0] === c.field) ? fields : [...fields, [c.field, c.field]]}
                onValue={(field) => setC(i, { field })}
              />
              <Pick aria-label="Comparison" style={{ width: 'auto' }} value={c.op} options={OPS} onValue={(op) => setC(i, { op })} />
              {c.field === 'platform' ? (
                <Pick
                  aria-label="Compare with"
                  style={{ width: 'auto', flex: 1 }}
                  value={c.value}
                  options={[['', 'Choose…'], ...PLATFORMS.map((p) => [p.id, p.name] as [string, string])]}
                  onValue={(value) => setC(i, { value })}
                />
              ) : (
                <Input
                  aria-label="Compare with"
                  style={{ flex: 1, minWidth: 110 }}
                  value={c.value}
                  onValue={(value) => setC(i, { value })}
                />
              )}
              <Btn
                small
                kind="quiet"
                icon={<Trash2 size={15} />}
                aria-label="Remove condition"
                onClick={() => set({ ...f, conditions: f.conditions.filter((_: any, k: number) => k !== i) })}
              />
            </div>
          ))}
          <div>
            <Btn
              small
              icon={<Plus size={15} />}
              disabled={f.conditions.length >= 10}
              onClick={() => set({ ...f, conditions: [...f.conditions, { field: fields[0]?.[0] ?? 'text', op: 'contains', value: '' }] })}
            >
              Add a condition
            </Btn>
          </div>
        </div>
        {f.actions.map((a: any, i: number) => (
          <div key={i} style={{ display: 'contents' }}>
            <span className="link" />
            <div className="node then">
              <div className="row between">
                <span className="kind">{i ? 'And then' : 'Then'}</span>
                <span className="row">
                  {i > 0 && <Btn small kind="quiet" icon={<ArrowUp size={15} />} aria-label="Move up" onClick={() => move(i)} />}
                  {i < f.actions.length - 1 && (
                    <Btn small kind="quiet" icon={<ArrowDown size={15} />} aria-label="Move down" onClick={() => move(i + 1)} />
                  )}
                  {f.actions.length > 1 && (
                    <Btn
                      small
                      kind="quiet"
                      icon={<Trash2 size={15} />}
                      aria-label="Remove action"
                      onClick={() => set({ ...f, actions: f.actions.filter((_: any, k: number) => k !== i) })}
                    />
                  )}
                </span>
              </div>
              <Pick
                aria-label="Action"
                value={a.type}
                options={ACTIONS}
                onValue={(type) => set({ ...f, actions: f.actions.map((x: any, k: number) => (k === i ? { type } : x)) })}
              />
              {a.type === 'notify' && (
                <>
                  <Field label="Title">
                    <Input placeholder={f.name || 'Title'} value={a.title ?? ''} onValue={(title) => setA(i, { title })} />
                  </Field>
                  <Field label="Message">
                    <Input placeholder="{text}" value={a.message ?? ''} onValue={(message) => setA(i, { message })} />
                  </Field>
                </>
              )}
              {['create_draft', 'schedule_post'].includes(a.type) && (
                <>
                  <Field label="Text">
                    <Area placeholder="{text}" value={a.text ?? ''} onValue={(text) => setA(i, { text })} />
                  </Field>
                  <div className="stack s">
                    <span className="label">Accounts</span>
                    <AccountPicker
                      accounts={(acc.data ?? []).filter((x) => pf(x.platform).caps.schedule !== 'no')}
                      value={a.accounts ?? []}
                      onValue={(accounts) => setA(i, { accounts })}
                    />
                  </div>
                </>
              )}
              {a.type === 'schedule_post' && (
                <>
                  <Field label="Minutes to wait">
                    <Input type="number" min={1} value={a.delayMinutes ?? 5} onValue={(v) => setA(i, { delayMinutes: Number(v) })} />
                  </Field>
                  {s.ws.settings.requireApproval && <Note>Your workspace requires approval, so the post waits for a person.</Note>}
                </>
              )}
              {a.type === 'schedule_campaign' && (
                <>
                  <Field label="Campaign">
                    <Pick
                      value={a.campaignId ?? ''}
                      options={[
                        ['', 'The campaign from the trigger'],
                        ...(camps.data ?? []).map((c) => [c.id, c.name] as [string, string]),
                      ]}
                      onValue={(campaignId) => setA(i, { campaignId })}
                    />
                  </Field>
                  <Field label="Hours between posts">
                    <Input type="number" min={1} value={a.everyHours ?? 24} onValue={(v) => setA(i, { everyHours: Number(v) })} />
                  </Field>
                </>
              )}
              {a.type === 'create_report' && (
                <>
                  <Field label="Report name">
                    <Input value={a.name ?? ''} placeholder="Automatic report" onValue={(v) => setA(i, { name: v })} />
                  </Field>
                  <Field label="Days covered">
                    <Input type="number" min={1} max={365} value={a.days ?? 30} onValue={(v) => setA(i, { days: Number(v) })} />
                  </Field>
                </>
              )}
              {a.type === 'label_conversation' && (
                <div className="cols2">
                  <Field label="Label">
                    <Input value={a.label ?? ''} onValue={(label) => setA(i, { label })} />
                  </Field>
                  <Field label="Priority">
                    <Pick
                      value={a.priority ?? ''}
                      options={[
                        ['', 'Leave as it is'],
                        ['high', 'High'],
                        ['normal', 'Normal'],
                        ['low', 'Low'],
                      ]}
                      onValue={(v) => setA(i, { priority: v || undefined })}
                    />
                  </Field>
                </div>
              )}
              {a.type === 'call_webhook' && (
                <Field label="Address" hint="Receives the event as JSON">
                  <Input type="url" placeholder="https://" value={a.url ?? ''} onValue={(url) => setA(i, { url })} />
                </Field>
              )}
              {a.type === 'retry_post' && <p className="hint">Skips failures that need a person, and stops after three retries a day.</p>}
              {['notify', 'create_draft', 'schedule_post'].includes(a.type) && (
                <p className="hint">
                  You can insert: <code>{holders}</code>
                </p>
              )}
            </div>
          </div>
        ))}
        <span className="link" />
        <Btn
          icon={<Plus size={16} />}
          disabled={f.actions.length >= 10}
          onClick={() => set({ ...f, actions: [...f.actions, { type: 'notify' }] })}
        >
          Add an action
        </Btn>
      </div>
      <Field label="Retries for each failed action">
        <Pick
          style={{ width: 90 }}
          value={String(f.retries)}
          options={['0', '1', '2', '3'].map((x) => [x, x])}
          onValue={(retries) => set({ ...f, retries })}
        />
      </Field>
    </Modal>
  );
}
const RS: Record<string, [any, string]> = {
  done: ['good', 'Finished'],
  skipped: [undefined, 'Stopped by a condition'],
  failed: ['bad', 'Failed'],
  running: ['warn', 'Running'],
};
function Runs({ w, onClose }: { w: any; onClose: () => void }) {
  const q = useApi<any[]>(`/workflows/${w.id}/runs`, { every: 5000 });
  return (
    <Modal title={w.name} onClose={onClose}>
      <Load q={q}>
        {(l) =>
          l.length ? (
            <div className="list">
              {l.map((r: any) => (
                <details key={r.id}>
                  <summary className="row">
                    <Pill kind={RS[r.status]?.[0]}>{RS[r.status]?.[1]}</Pill>
                    <span className="muted small">{ago(r.started_at)}</span>
                  </summary>
                  <ul className="small stack s" style={{ marginTop: 8 }}>
                    {r.log.map((x: any, i: number) => (
                      <li key={i}>
                        <b>{name(ACTIONS, x.step)}:</b> {x.message}
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          ) : (
            <Empty title="It has not run yet">Runs appear here as soon as the trigger happens.</Empty>
          )
        }
      </Load>
    </Modal>
  );
}
function Feeds({ can }: { can: boolean }) {
  const q = useApi<any[]>('/feeds', { every: 15000 }),
    acc = useApi<any[]>('/accounts'),
    [f, set] = useState<any>(null),
    act = useAction(),
    s = useSession();
  return (
    <>
      <Panel
        title="Turn new articles into posts"
        action={
          can && (
            <Btn
              icon={<Plus size={16} />}
              onClick={() => set({ url: '', name: '', mode: 'draft', account_ids: [], template: '{title}\n\n{link}' })}
            >
              Add a feed
            </Btn>
          )
        }
      >
        <Load q={q}>
          {(l) =>
            l.length ? (
              <div className="list">
                {l.map((x: any) => (
                  <div key={x.id} className="row wrap">
                    <Rss size={18} />
                    <div className="grow" style={{ minWidth: 180 }}>
                      <b>{x.name || x.url}</b>
                      <div className="small muted">
                        {{ draft: 'Creates drafts', publish: 'Schedules posts', event: 'Starts automations only' }[x.mode as string]} ·
                        checked {ago(x.last_sync_at)}
                      </div>
                      {x.last_error && (
                        <div className="small" style={{ color: 'var(--bad)' }}>
                          {x.last_error}
                        </div>
                      )}
                    </div>
                    {can && (
                      <Btn
                        small
                        kind="quiet"
                        icon={<Trash2 size={16} />}
                        aria-label={'Delete ' + (x.name || x.url)}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: 'Delete this feed?',
                              body: 'Posts it already created are kept.',
                              action: 'Delete',
                              danger: true,
                            })
                          )
                            act.run('d', async () => {
                              await api.del('/feeds/' + x.id);
                              refresh('/feeds');
                            });
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <Empty icon={<Rss size={28} />} title="No feeds yet">
                Works with blogs, podcasts, news sites and YouTube channel feeds. Only articles published after you add the feed are used.
              </Empty>
            )
          }
        </Load>
      </Panel>
      {f && (
        <Modal
          title="Add a feed"
          onClose={() => set(null)}
          foot={
            <Btn
              kind="primary"
              busy={!!act.busy}
              disabled={!f.url || (f.mode === 'publish' && !f.account_ids.length)}
              onClick={() =>
                act.run(
                  's',
                  async () => {
                    await api.post('/feeds', f);
                    refresh('/feeds');
                    set(null);
                  },
                  'Feed added',
                )
              }
            >
              Add feed
            </Btn>
          }
        >
          <Field label="Feed address">
            <Input type="url" placeholder="https://example.com/feed.xml" value={f.url} onValue={(url) => set({ ...f, url })} />
          </Field>
          <Field label="Name">
            <Input value={f.name} onValue={(v) => set({ ...f, name: v })} />
          </Field>
          <Field label="For each new article">
            <Pick
              value={f.mode}
              options={[
                ['draft', 'Create a draft to review'],
                ...(s.can('post.publish') ? [['publish', 'Schedule a post'] as [string, string]] : []),
                ['event', 'Only start automations'],
              ]}
              onValue={(mode) => set({ ...f, mode })}
            />
          </Field>
          {f.mode !== 'event' && (
            <>
              <div className="stack s">
                <span className="label">Accounts</span>
                <AccountPicker
                  accounts={(acc.data ?? []).filter((x) => pf(x.platform).caps.schedule !== 'no')}
                  value={f.account_ids}
                  onValue={(account_ids) => set({ ...f, account_ids })}
                />
              </div>
              <Field label="Text" hint="You can insert {title}, {summary} and {link}">
                <Area value={f.template} onValue={(template) => set({ ...f, template })} />
              </Field>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
