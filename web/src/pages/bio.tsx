import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, Link2, Plus, Trash2 } from 'lucide-react';
import { addDays, dayKey } from '../../../shared/time';
import { api, refresh, useApi } from '../api';
import { Bars, COLORS, TimeChart } from '../charts';
import { mediaSrc } from '../upload';
import {
  Area,
  Btn,
  Checkbox,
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
  Seg,
  Switch,
  Tabs,
  confirm,
  useAction,
} from '../ui';
import { num, useSession } from '../util';
import { MediaPicker } from './media';

const THEME: Record<string, string> = { tide: 'Tide', paper: 'Paper', clay: 'Clay', night: 'Night', leaf: 'Leaf' };
export default function Bio() {
  const s = useSession(),
    q = useApi('/bio'),
    [tab, setTab] = useState<'pages' | 'links'>('pages'),
    [cur, setCur] = useState(''),
    can = s.can('bio.manage');
  const fresh = {
    slug:
      s.ws.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'my-links',
    title: s.ws.name,
    bio: '',
    avatar_media: null,
    theme: 'tide',
    links: [],
    published: false,
  };
  const page = cur === 'new' ? fresh : (q.data?.pages.find((p: any) => p.id === cur) ?? q.data?.pages[0]);
  return (
    <div className="page">
      <Head title="Link in bio" sub="A small page with all your links, and short links that count clicks.">
        {tab === 'pages' && can && !!q.data?.pages.length && (
          <Btn icon={<Plus size={16} />} onClick={() => setCur('new')}>
            New page
          </Btn>
        )}
      </Head>
      <Tabs
        value={tab}
        onValue={setTab}
        tabs={[
          ['pages', 'Pages'],
          ['links', 'Tracked links'],
        ]}
      />
      {tab === 'links' ? (
        <Links can={can} />
      ) : (
        <Load q={q} h={400}>
          {(d) =>
            page ? (
              <>
                {d.pages.length > 1 && (
                  <Seg label="Page" value={page.id ?? 'new'} onValue={setCur} options={d.pages.map((p: any) => [p.id, p.title])} />
                )}
                <Editor key={page.id ?? 'new'} page={page} themes={d.themes} can={can} onSaved={setCur} />
              </>
            ) : (
              <Panel>
                <Empty
                  icon={<Link2 size={30} />}
                  title="Make your link page"
                  action={
                    can && (
                      <Btn kind="primary" onClick={() => setCur('new')}>
                        Create a page
                      </Btn>
                    )
                  }
                >
                  Put its address in your profiles, and see which links people open.
                </Empty>
              </Panel>
            )
          }
        </Load>
      )}
    </div>
  );
}
function Editor({ page, themes, can, onSaved }: { page: any; themes: any; can: boolean; onSaved: (id: string) => void }) {
  const [f, set] = useState<any>(() => structuredClone(page)),
    [pick, setPick] = useState(false),
    act = useAction(),
    s = useSession(),
    t = themes[f.theme],
    url = `${location.origin}/b/${f.slug}`;
  const up = (p: any) => set((x: any) => ({ ...x, ...p })),
    link = (i: number, p: any) => up({ links: f.links.map((l: any, k: number) => (k === i ? { ...l, ...p } : l)) });
  const move = (i: number, n: number) => {
    const l = [...f.links];
    [l[i], l[i + n]] = [l[i + n], l[i]];
    up({ links: l });
  };
  const save = (published: boolean) =>
    act.run(
      's',
      async () => {
        const b = { slug: f.slug, title: f.title, bio: f.bio, avatar_media: f.avatar_media, theme: f.theme, links: f.links, published };
        const id = f.id ? (await api.put('/bio/' + f.id, b), f.id) : (await api.post('/bio', b)).id;
        up({ published, id });
        await new Promise((r) => setTimeout(r, 0));
        refresh('/bio');
        onSaved(id);
      },
      published ? 'The page is live' : 'Saved',
    );
  const today = dayKey(Date.now(), 'UTC'),
    days = useMemo(() => Array.from({ length: 30 }, (_, i) => addDays(today, i - 29)), [today]),
    hits = page.hits ?? [],
    sum = (item: string) => hits.filter((h: any) => h.item === item).reduce((n: number, h: any) => n + h.n, 0);
  return (
    <div className="cols-main">
      <div className="stack l">
        <Panel
          title="Page"
          action={
            f.id &&
            (page.published ? (
              <a className="btn s" href={url} target="_blank" rel="noreferrer">
                <ExternalLink size={14} />
                Open page
              </a>
            ) : (
              <Pill>Not published</Pill>
            ))
          }
        >
          <fieldset disabled={!can} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="cols2">
              <Field label="Name">
                <Input maxLength={80} value={f.title} onValue={(title) => up({ title })} />
              </Field>
              <Field label="Address" hint={url}>
                <Input value={f.slug} maxLength={49} onValue={(v) => up({ slug: v.toLowerCase().replace(/[^a-z0-9-]/g, '') })} />
              </Field>
            </div>
            <Field label="Description">
              <Area maxLength={500} style={{ minHeight: 64 }} value={f.bio} onValue={(bio) => up({ bio })} />
            </Field>
            <div className="row wrap">
              <Btn small onClick={() => setPick(true)}>
                {f.avatar_media ? 'Change picture' : 'Add a picture'}
              </Btn>
              {f.avatar_media && (
                <Btn small kind="quiet" onClick={() => up({ avatar_media: null })}>
                  Remove picture
                </Btn>
              )}
            </div>
            <div className="chips" role="group" aria-label="Colours">
              {Object.keys(themes).map((k) => (
                <button key={k} type="button" className="chip plain" aria-pressed={f.theme === k} onClick={() => up({ theme: k })}>
                  <i style={{ width: 16, height: 16, borderRadius: 5, background: themes[k].bg, border: `4px solid ${themes[k].btn}` }} />
                  {THEME[k] ?? k}
                </button>
              ))}
            </div>
          </fieldset>
        </Panel>
        <Panel
          title="Links"
          action={
            can && (
              <Btn
                small
                icon={<Plus size={15} />}
                disabled={f.links.length >= 50}
                onClick={() =>
                  up({ links: [...f.links, { id: Math.random().toString(36).slice(2, 10), label: '', url: 'https://', on: true }] })
                }
              >
                Add a link
              </Btn>
            )
          }
        >
          {f.links.length ? (
            <div className="list">
              {f.links.map((l: any, i: number) => (
                <div key={l.id} className="row wrap">
                  <Switch label={'Show ' + (l.label || 'link')} checked={l.on} disabled={!can} onValue={(on) => link(i, { on })} />
                  <Input
                    aria-label="Text"
                    placeholder="Text"
                    style={{ flex: 1, minWidth: 130 }}
                    disabled={!can}
                    value={l.label}
                    onValue={(label) => link(i, { label })}
                  />
                  <Input
                    aria-label="Address"
                    type="url"
                    style={{ flex: 1.5, minWidth: 160 }}
                    disabled={!can}
                    value={l.url}
                    onValue={(v) => link(i, { url: v })}
                  />
                  {can && (
                    <span className="row" style={{ gap: 0 }}>
                      <Btn small kind="quiet" icon={<ArrowUp size={15} />} aria-label="Move up" disabled={!i} onClick={() => move(i, -1)} />
                      <Btn
                        small
                        kind="quiet"
                        icon={<ArrowDown size={15} />}
                        aria-label="Move down"
                        disabled={i === f.links.length - 1}
                        onClick={() => move(i, 1)}
                      />
                      <Btn
                        small
                        kind="quiet"
                        icon={<Trash2 size={15} />}
                        aria-label={'Remove ' + (l.label || 'link')}
                        onClick={() => up({ links: f.links.filter((_: any, k: number) => k !== i) })}
                      />
                    </span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">Add your shop, latest video, newsletter or booking page.</p>
          )}
        </Panel>
        {can && (
          <div className="row wrap">
            <Btn kind="primary" busy={!!act.busy} disabled={!f.title.trim() || f.slug.length < 2} onClick={() => save(true)}>
              {page.published ? 'Save and update page' : 'Publish page'}
            </Btn>
            <Btn busy={!!act.busy} disabled={!f.title.trim() || f.slug.length < 2} onClick={() => save(false)}>
              {page.published ? 'Take offline' : 'Save without publishing'}
            </Btn>
            {f.id && (
              <Btn
                kind="quiet"
                onClick={async () => {
                  if (
                    await confirm({
                      title: `Delete “${page.title}”?`,
                      body: 'The page goes offline and its statistics are deleted.',
                      action: 'Delete',
                      danger: true,
                    })
                  )
                    act.run('d', async () => {
                      await api.del('/bio/' + f.id);
                      refresh('/bio');
                      onSaved('');
                    });
                }}
              >
                Delete
              </Btn>
            )}
          </div>
        )}
        {f.id && (
          <Panel title="Last 30 days">
            {hits.length ? (
              <div className="stack">
                <p>
                  <b className="num">{num(sum(''))}</b> visits. No cookies are used and no visitor is identified.
                </p>
                <TimeChart
                  label="Visits by day"
                  kind="bar"
                  days={days}
                  series={[
                    { name: 'Visits', color: COLORS[0], values: days.map((d) => hits.find((h: any) => !h.item && h.day === d)?.n ?? 0) },
                  ]}
                />
                {f.links.length > 0 && (
                  <Bars digits={0} rows={f.links.map((l: any) => ({ label: l.label || l.url, value: sum(l.id) }))} unit="clicks" />
                )}
              </div>
            ) : (
              <p className="muted">Visits and clicks appear here after you share the page.</p>
            )}
          </Panel>
        )}
      </div>
      <div className="previews">
        <div className="phone" style={{ background: t.bg, color: t.ink }} aria-label="Preview">
          {f.avatar_media && <img src={mediaSrc({ id: f.avatar_media })} alt="" />}
          <h3 style={{ marginTop: 12 }}>{f.title}</h3>
          <p className="small pre" style={{ margin: '6px 0 16px' }}>
            {f.bio}
          </p>
          {f.links
            .filter((l: any) => l.on)
            .map((l: any) => (
              <div key={l.id} className="l" style={{ background: t.btn, color: t.btnInk }}>
                {l.label || 'Untitled link'}
              </div>
            ))}
        </div>
      </div>
      {pick && (
        <MediaPicker
          multiple={false}
          kind="image"
          onClose={() => setPick(false)}
          onPick={(m) => {
            up({ avatar_media: m[0].id });
            setPick(false);
          }}
        />
      )}
    </div>
  );
}
function Links({ can }: { can: boolean }) {
  const q = useApi<any[]>('/links'),
    camps = useApi<any[]>('/campaigns'),
    [open, setOpen] = useState(false),
    act = useAction(),
    blank = { url: '', label: '', slug: '', campaignId: '', utm: false, source: '', medium: 'social', name: '' },
    [f, set] = useState(blank);
  const full = useMemo(() => {
    try {
      const u = new URL(f.url);
      if (f.utm)
        for (const [k, v] of [
          ['utm_source', f.source],
          ['utm_medium', f.medium],
          ['utm_campaign', f.name],
        ])
          if (v.trim()) u.searchParams.set(k, v.trim());
      return u.toString();
    } catch {
      return '';
    }
  }, [f]);
  useEffect(() => {
    if (!open) set(blank);
  }, [open]);
  return (
    <Panel
      title="Tracked links"
      action={
        can && (
          <Btn icon={<Plus size={16} />} onClick={() => setOpen(true)}>
            New link
          </Btn>
        )
      }
    >
      <Load q={q}>
        {(l) =>
          l.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Link</th>
                    <th>Goes to</th>
                    <th className="r">Clicks</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {l.map((x: any) => (
                    <tr key={x.id}>
                      <td>
                        <b>{x.label || x.slug}</b>
                        <div className="small muted">/l/{x.slug}</div>
                      </td>
                      <td className="clip" style={{ maxWidth: 320 }} title={x.url}>
                        {x.url}
                      </td>
                      <td className="r">{num(x.clicks)}</td>
                      <td>
                        <div className="row end">
                          <Copy text={`${location.origin}/l/${x.slug}`} />
                          {can && (
                            <Btn
                              small
                              kind="quiet"
                              icon={<Trash2 size={15} />}
                              aria-label={'Delete ' + (x.label || x.slug)}
                              onClick={async () => {
                                if (
                                  await confirm({
                                    title: 'Delete this link?',
                                    body: 'Posts that use it will lead to an error page.',
                                    action: 'Delete',
                                    danger: true,
                                  })
                                )
                                  act.run('d', async () => {
                                    await api.del('/links/' + x.id);
                                    refresh('/links');
                                  });
                              }}
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={<Link2 size={28} />} title="No tracked links yet">
              Shorten an address, add campaign tags for your website statistics, and count the clicks.
            </Empty>
          )
        }
      </Load>
      {open && (
        <Modal
          title="New tracked link"
          onClose={() => setOpen(false)}
          foot={
            <Btn
              kind="primary"
              busy={!!act.busy}
              disabled={!full}
              onClick={() =>
                act.run(
                  's',
                  async () => {
                    await api.post('/links', {
                      url: full,
                      label: f.label,
                      ...(f.slug ? { slug: f.slug } : {}),
                      campaignId: f.campaignId || null,
                    });
                    refresh('/links');
                    setOpen(false);
                  },
                  'Link created',
                )
              }
            >
              Create link
            </Btn>
          }
        >
          <Field label="Address">
            <Input type="url" placeholder="https://" value={f.url} onValue={(url) => set({ ...f, url })} />
          </Field>
          <div className="cols2">
            <Field label="Name">
              <Input value={f.label} onValue={(label) => set({ ...f, label })} />
            </Field>
            <Field label="Short name" hint="Leave empty for a random one">
              <Input value={f.slug} onValue={(v) => set({ ...f, slug: v.toLowerCase().replace(/[^a-z0-9-]/g, '') })} />
            </Field>
          </div>
          {!!camps.data?.length && (
            <Field label="Campaign">
              <Pick
                value={f.campaignId}
                options={[['', 'None'], ...camps.data.map((c) => [c.id, c.name] as [string, string])]}
                onValue={(campaignId) => set({ ...f, campaignId })}
              />
            </Field>
          )}
          <Checkbox checked={f.utm} onValue={(utm) => set({ ...f, utm })}>
            Add UTM tags for website statistics
          </Checkbox>
          {f.utm && (
            <>
              <div className="cols3">
                <Field label="Source">
                  <Input placeholder="instagram" value={f.source} onValue={(source) => set({ ...f, source })} />
                </Field>
                <Field label="Medium">
                  <Input value={f.medium} onValue={(medium) => set({ ...f, medium })} />
                </Field>
                <Field label="Campaign tag">
                  <Input value={f.name} onValue={(v) => set({ ...f, name: v })} />
                </Field>
              </div>
              {full && (
                <Note>
                  <code>{full}</code>
                </Note>
              )}
            </>
          )}
        </Modal>
      )}
    </Panel>
  );
}
