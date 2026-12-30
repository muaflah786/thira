import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import Papa from 'papaparse';
import { ArrowLeft, ClipboardList, Download, FileText, Plus, Trash2 } from 'lucide-react';
import { addDays, dayKey } from '../../../shared/time';
import { api, refresh, useApi } from '../api';
import { Bars, COLORS, TimeChart } from '../charts';
import {
  AccountPicker,
  Area,
  Btn,
  Checkbox,
  Empty,
  Field,
  Head,
  Input,
  Load,
  Mark,
  Modal,
  Note,
  Panel,
  Pick,
  Status,
  confirm,
  pf,
  useAction,
} from '../ui';
import { FORMAT, NA, WEEKDAYS, dayLabel, download, fmt, num, signed, useSession } from '../util';
import { Kpi } from './overview';

const KINDS: [string, string][] = [
  ['overview', 'Overview'],
  ['platforms', 'Networks'],
  ['content', 'Content performance'],
  ['competitors', 'Competitors'],
  ['campaign', 'Campaign'],
];
const SECTION: Record<string, string> = {
  summary: 'Key figures',
  accounts: 'Accounts',
  trend: 'Trend',
  platforms: 'Networks',
  formats: 'Formats',
  top: 'Top posts',
  times: 'Best times',
  competitors: 'Competitors',
  campaign: 'Campaign',
};
const METRICS: [string, string][] = [
  ['posts', 'Posts'],
  ['interactions', 'Interactions'],
  ['likes', 'Likes'],
  ['comments', 'Comments'],
  ['shares', 'Shares'],
  ['saves', 'Saves'],
  ['views', 'Views'],
  ['reach', 'Reach'],
  ['impressions', 'Impressions'],
];
export default function Reports({ id }: { id?: string }) {
  return id ? <View id={id} /> : <List />;
}

function List() {
  const q = useApi<any[]>('/reports'),
    tpl = useApi<any[]>('/report-templates'),
    s = useSession(),
    [make, setMake] = useState<any>(null),
    act = useAction();
  return (
    <div className="page">
      <Head title="Reports" sub="A report is a snapshot. It stays the same when new data arrives.">
        <Btn kind="primary" icon={<Plus size={16} />} onClick={() => setMake({})}>
          New report
        </Btn>
      </Head>
      {!!tpl.data?.length && (
        <Panel title="Your templates">
          <div className="chips">
            {tpl.data.map((t) => (
              <span key={t.id} className="chip plain">
                <button
                  className="btn quiet s"
                  style={{ minHeight: 0, padding: 0 }}
                  onClick={() => setMake(typeof t.config === 'string' ? JSON.parse(t.config) : t.config)}
                >
                  {t.name}
                </button>
                <button
                  className="btn quiet s icon"
                  style={{ minHeight: 20, width: 20 }}
                  aria-label={'Delete template ' + t.name}
                  onClick={() =>
                    act.run('t', async () => {
                      await api.del('/report-templates/' + t.id);
                      refresh('/report-templates');
                    })
                  }
                >
                  <Trash2 size={13} />
                </button>
              </span>
            ))}
          </div>
        </Panel>
      )}
      <Panel flush>
        <Load q={q}>
          {(l) =>
            l.length ? (
              <div className="list pad">
                {l.map((r: any) => (
                  <div key={r.id} className="row">
                    <FileText size={20} />
                    <div className="grow">
                      <Link href={'/reports/' + r.id}>
                        <b>{r.name}</b>
                      </Link>
                      <div className="muted small">
                        {fmt(r.created_at, s.ws.timezone)}
                        {r.author && ` · ${r.author}`}
                      </div>
                    </div>
                    <Btn
                      small
                      kind="quiet"
                      icon={<Trash2 size={16} />}
                      aria-label={'Delete ' + r.name}
                      onClick={async () => {
                        if (await confirm({ title: `Delete “${r.name}”?`, body: 'This cannot be undone.', action: 'Delete', danger: true }))
                          act.run('d', async () => {
                            await api.del('/reports/' + r.id);
                            refresh('/reports');
                          });
                      }}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <Empty icon={<ClipboardList size={30} />} title="No reports yet">
                Create one for a client or your team, then download it as PDF or CSV.
              </Empty>
            )
          }
        </Load>
      </Panel>
      {make && <Make init={make} onClose={() => setMake(null)} />}
    </div>
  );
}
function Make({ init, onClose }: { init: any; onClose: () => void }) {
  const s = useSession(),
    today = dayKey(Date.now(), s.ws.timezone),
    [f, set] = useState<any>({
      name: '',
      kind: 'overview',
      days: 30,
      from: addDays(today, -29),
      to: today,
      accounts: [],
      campaignId: '',
      sections: null,
      note: '',
      keep: false,
      ...init,
    }),
    acc = useApi<any[]>('/accounts'),
    camps = useApi<any[]>('/campaigns'),
    act = useAction(),
    [, go] = useLocation();
  const from = f.days ? addDays(today, -f.days + 1) : f.from,
    to = f.days ? today : f.to;
  return (
    <Modal
      title="New report"
      onClose={onClose}
      foot={
        <Btn
          kind="primary"
          busy={!!act.busy}
          disabled={!f.name.trim() || (f.kind === 'campaign' && !f.campaignId) || from > to}
          onClick={() =>
            act.run('m', async () => {
              const r = await api.post('/reports', {
                name: f.name,
                kind: f.kind,
                from,
                to,
                accounts: f.accounts.length ? f.accounts : null,
                campaignId: f.campaignId || null,
                sections: f.sections ?? undefined,
                note: f.note,
              });
              if (f.keep)
                await api.post('/report-templates', {
                  name: f.name,
                  config: { kind: f.kind, days: f.days || 30, accounts: f.accounts, campaignId: f.campaignId, sections: f.sections },
                });
              refresh('/reports', '/report-templates');
              go('/reports/' + r.id);
            })
          }
        >
          Create report
        </Btn>
      }
    >
      <Field label="Name">
        <Input maxLength={120} placeholder="Monthly results" value={f.name} onValue={(name) => set({ ...f, name })} />
      </Field>
      <div className="cols2">
        <Field label="Type">
          <Pick value={f.kind} options={KINDS} onValue={(kind) => set({ ...f, kind, sections: null })} />
        </Field>
        <Field label="Period">
          <Pick
            value={String(f.days)}
            options={[
              ['7', 'Last 7 days'],
              ['30', 'Last 30 days'],
              ['90', 'Last 90 days'],
              ['365', 'Last 12 months'],
              ['0', 'Choose dates'],
            ]}
            onValue={(v) => set({ ...f, days: Number(v) })}
          />
        </Field>
      </div>
      {!f.days && (
        <div className="cols2">
          <Field label="From">
            <Input type="date" value={f.from} max={f.to} onValue={(v) => set({ ...f, from: v })} />
          </Field>
          <Field label="To">
            <Input type="date" value={f.to} min={f.from} max={today} onValue={(v) => set({ ...f, to: v })} />
          </Field>
        </div>
      )}
      {f.kind === 'campaign' && (
        <Field label="Campaign">
          <Pick
            value={f.campaignId}
            options={[['', 'Choose…'], ...(camps.data ?? []).map((c) => [c.id, c.name] as [string, string])]}
            onValue={(campaignId) => set({ ...f, campaignId })}
          />
        </Field>
      )}
      {(acc.data?.length ?? 0) > 1 && (
        <div className="stack s">
          <span className="label">Accounts (all if none are chosen)</span>
          <AccountPicker accounts={acc.data!} value={f.accounts} onValue={(accounts) => set({ ...f, accounts })} />
        </div>
      )}
      {f.kind === 'overview' && (
        <div className="stack s">
          <span className="label">Sections</span>
          <div className="chips">
            {['summary', 'accounts', 'trend', 'platforms', 'formats', 'top', 'times', 'competitors'].map((x) => {
              const l = f.sections ?? ['summary', 'accounts', 'trend', 'platforms', 'formats', 'top', 'times'],
                on = l.includes(x);
              return (
                <button
                  type="button"
                  key={x}
                  className="chip plain"
                  aria-pressed={on}
                  onClick={() => set({ ...f, sections: on ? l.filter((y: string) => y !== x) : [...l, x] })}
                >
                  {SECTION[x]}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <Field label="Your comments">
        <Area maxLength={3000} value={f.note} onValue={(note) => set({ ...f, note })} />
      </Field>
      <Checkbox checked={f.keep} onValue={(keep) => set({ ...f, keep })}>
        Save as a template
      </Checkbox>
    </Modal>
  );
}
function View({ id }: { id: string }) {
  const q = useApi('/reports/' + id),
    act = useAction(),
    s = useSession();
  return (
    <div className="page">
      <Load q={q} h={500}>
        {(r) => {
          const d = r.data,
            T = d.totals,
            on = (x: string) => d.sections.includes(x);
          return (
            <>
              <Head
                title={r.name}
                sub={`${dayLabel(d.range.from, { day: 'numeric', month: 'short', year: 'numeric' })} – ${dayLabel(d.range.to, { day: 'numeric', month: 'short', year: 'numeric' })}`}
              >
                <Link className="btn no-print" href="/reports">
                  <ArrowLeft size={16} />
                  All reports
                </Link>
                <Btn icon={<Download size={16} />} onClick={() => csv(r)}>
                  CSV
                </Btn>
                <Btn kind="primary" icon={<Download size={16} />} busy={!!act.busy} onClick={() => act.run('p', () => pdf(r, s.ws.name))}>
                  PDF
                </Btn>
              </Head>
              {d.note && (
                <Panel title="Comments">
                  <p className="pre">{d.note}</p>
                </Panel>
              )}
              {on('summary') && (
                <>
                  <div className="kpis">
                    <Kpi label="Followers" value={T.followers} note={T.growth !== null ? signed(T.growth) : undefined} />
                    <Kpi label="Engagement rate" value={T.engagementRate} note={T.engagementRate !== null ? '% per post' : undefined} />
                    {METRICS.map(([k, l]) => (
                      <Kpi key={k} label={l} value={T[k].value} delta={T[k].change} />
                    ))}
                  </div>
                  {d.missing.length > 0 && (
                    <Note>
                      Not shared by the networks in this report: {d.missing.join(', ')}. These are left empty instead of being counted as
                      zero.
                    </Note>
                  )}
                </>
              )}
              {on('trend') && (
                <Panel title="Interactions by day">
                  <TimeChart
                    label="Interactions by day"
                    kind="bar"
                    days={d.days}
                    series={[{ name: 'Interactions', color: COLORS[0], values: d.daily.map((x: any) => x.interactions) }]}
                  />
                </Panel>
              )}
              {(on('platforms') || on('formats')) && (
                <div className="cols2">
                  {on('platforms') && (
                    <Panel title="Interactions per post, by network">
                      {d.byPlatform.length ? (
                        <Bars
                          rows={d.byPlatform.map((x: any) => ({ label: pf(x.key).name, value: x.perPost, note: `${x.posts} posts` }))}
                        />
                      ) : (
                        <p className="muted">No posts in this period.</p>
                      )}
                    </Panel>
                  )}
                  {on('formats') && (
                    <Panel title="Interactions per post, by format">
                      {d.byFormat.length ? (
                        <Bars
                          rows={d.byFormat.map((x: any) => ({ label: FORMAT[x.key] ?? x.key, value: x.perPost, note: `${x.posts} posts` }))}
                        />
                      ) : (
                        <p className="muted">No posts in this period.</p>
                      )}
                    </Panel>
                  )}
                </div>
              )}
              {on('accounts') && (
                <Panel title="Accounts" flush>
                  <Table
                    head={['Account', 'Followers', 'Growth', 'Posts', 'Interactions', 'Rate']}
                    rows={accRows(d)}
                    marks={d.accounts.map((a: any) => a.platform)}
                  />
                </Panel>
              )}
              {on('top') && (
                <Panel title="Top posts">
                  {d.top.length ? (
                    <div className="list">
                      {d.top.map((p: any) => (
                        <div key={p.remote_id} className="row top">
                          <Mark p={p.platform} />
                          <a className="grow clamp" style={{ color: 'inherit' }} href={p.url} target="_blank" rel="noreferrer">
                            {p.text || 'Media post'}
                          </a>
                          <b className="num">{num(p.interactions)}</b>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No posts in this period.</p>
                  )}
                </Panel>
              )}
              {on('times') && (
                <Panel title="Best times">
                  {d.times?.enough ? (
                    <ul className="stack s">
                      {d.times.best.map((b: any) => (
                        <li key={b.weekday + '-' + b.hour}>{time(b)}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">There were not enough posts with results to compare times.</p>
                  )}
                </Panel>
              )}
              {on('competitors') && (
                <Panel title="Competitors" flush>
                  {d.competitors?.length ? (
                    <Table head={COMP} rows={compRows(d)} marks={d.competitors.map((c: any) => c.platform)} />
                  ) : (
                    <p className="muted pad">No competitors were tracked.</p>
                  )}
                </Panel>
              )}
              {on('campaign') && d.campaign && (
                <Panel title={d.campaign.name}>
                  <div className="stack">
                    <p className="muted">{d.campaign.goal}</p>
                    {d.campaign.posts.length ? (
                      <div className="list">
                        {d.campaign.posts.map((p: any, i: number) => (
                          <div key={i} className="row wrap">
                            <Mark p={p.platform} />
                            <span className="grow clip">{p.title || p.body}</span>
                            <Status s={p.status} />
                            <span className="num small">
                              {p.likes === null ? 'No figures yet' : `${num(p.likes)} likes, ${num(p.comments)} comments`}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="muted">No posts in this campaign.</p>
                    )}
                    {d.campaign.links.length > 0 && (
                      <Table
                        head={['Tracked link', 'Clicks']}
                        rows={d.campaign.links.map((l: any) => [l.label || l.slug, num(l.clicks)])}
                      />
                    )}
                  </div>
                </Panel>
              )}
            </>
          );
        }}
      </Load>
    </div>
  );
}
const time = (b: any) => `${WEEKDAYS[b.weekday]} ${String(b.hour).padStart(2, '0')}:00, ${b.score}× your average (${b.posts} posts)`;
const accRows = (d: any) =>
  d.accounts.map((a: any) => [
    `${a.name} (${pf(a.platform).name})`,
    num(a.followers),
    signed(a.growth),
    num(a.posts),
    num(a.interactions),
    a.rate === null ? NA : a.rate + '%',
  ]);
const COMP = ['Competitor', 'Followers', 'Growth', 'Posts a week', 'Per post', 'Rate'];
const compRows = (d: any) =>
  (d.competitors ?? []).map((c: any) => [
    `${c.name ?? c.handle} (${pf(c.platform).name})`,
    num(c.followers),
    signed(c.growth),
    num(c.postsPerWeek),
    num(c.avgInteractions),
    c.rate === null ? NA : c.rate + '%',
  ]);
const Table = ({ head, rows, marks }: { head: string[]; rows: string[][]; marks?: string[] }) => (
  <div className="scroll">
    <table>
      <thead>
        <tr>
          {head.map((h, i) => (
            <th key={h} className={i ? 'r' : undefined}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, k) => (
          <tr key={k}>
            {r.map((c, i) => (
              <td key={i} className={i ? 'r' : undefined}>
                {!i && marks ? (
                  <span className="row">
                    <Mark p={marks[k]} size={18} />
                    {c}
                  </span>
                ) : (
                  c
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

function csv(r: any) {
  const d = r.data,
    out: any[][] = [['Report', r.name], ['From', d.range.from], ['To', d.range.to], []];
  if (d.sections.includes('summary'))
    out.push(
      ['Figure', 'Value', 'Change %'],
      ['Followers', d.totals.followers ?? 'not available', ''],
      ...METRICS.map(([k, l]) => [l, d.totals[k].value ?? 'not available', d.totals[k].change ?? '']),
      [],
    );
  if (d.sections.includes('accounts'))
    out.push(
      ['Account', 'Network', 'Followers', 'Growth', 'Posts', 'Interactions'],
      ...d.accounts.map((a: any) => [a.name, a.platform, a.followers ?? 'not available', a.growth ?? '', a.posts, a.interactions]),
      [],
    );
  if (d.sections.includes('trend'))
    out.push(['Day', 'Posts', 'Interactions'], ...d.daily.map((x: any) => [x.day, x.posts, x.interactions]), []);
  if (d.sections.includes('top'))
    out.push(['Post', 'Network', 'Interactions', 'Address'], ...d.top.map((p: any) => [p.text, p.platform, p.interactions, p.url]), []);
  if (d.competitors?.length)
    out.push(
      COMP,
      ...d.competitors.map((c: any) => [
        c.name ?? c.handle,
        c.followers ?? 'not available',
        c.growth ?? '',
        c.postsPerWeek,
        c.avgInteractions ?? '',
        c.rate ?? '',
      ]),
      [],
    );
  if (d.campaign)
    out.push(
      ['Campaign post', 'Network', 'Status', 'Likes', 'Comments', 'Address'],
      ...d.campaign.posts.map((p: any) => [p.title || p.body, p.platform, p.status, p.likes ?? '', p.comments ?? '', p.url ?? '']),
    );
  download(file(r) + '.csv', '\ufeff' + Papa.unparse(out, { escapeFormulae: true }), 'text/csv');
}
const file = (r: any) => (r.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'report').toLowerCase();

/** Text is drawn to a canvas by the browser, so every script (Malayalam, Arabic, Hindi, emoji) prints correctly. */
async function pdf(r: any, workspace: string) {
  const { jsPDF } = await import('jspdf');
  await document.fonts.ready;
  const W = 1240,
    H = 1754,
    M = 90,
    d = r.data,
    doc = new jsPDF({ unit: 'px', format: [W / 2, H / 2], compress: true }),
    body = '"Instrument Sans Variable", "Instrument Sans", system-ui, sans-serif',
    head = '"Bricolage Grotesque Variable", "Bricolage Grotesque", system-ui, sans-serif';
  let c!: HTMLCanvasElement,
    x!: CanvasRenderingContext2D,
    y = 0,
    page = 0;
  const flush = () => {
    x.fillStyle = '#66736e';
    x.font = `20px ${body}`;
    x.textAlign = 'left';
    x.fillText(`${r.name}`.slice(0, 80), M, H - 44);
    x.textAlign = 'right';
    x.fillText(String(page), W - M, H - 44);
    x.textAlign = 'left';
    if (page > 1) doc.addPage();
    doc.addImage(c.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, W / 2, H / 2);
  };
  const start = () => {
    if (page) flush();
    page++;
    c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    x = c.getContext('2d')!;
    x.fillStyle = '#fff';
    x.fillRect(0, 0, W, H);
    y = M;
  };
  const room = (h: number) => {
    if (y + h > H - 90) start();
  };
  const clip = (t: string, w: number) => {
    if (x.measureText(t).width <= w) return t;
    let s = [...t];
    while (s.length && x.measureText(s.join('') + '…').width > w) s = s.slice(0, -1);
    return s.join('') + '…';
  };
  const para = (t: string, size = 25, color = '#1d2a26') => {
    x.font = `${size}px ${body}`;
    for (const line of t.split('\n')) {
      let cur = '';
      for (const w of line.split(/(\s+)/)) {
        x.font = `${size}px ${body}`;
        if (cur && x.measureText(cur + w).width > W - 2 * M) {
          room(size * 1.5);
          x.font = `${size}px ${body}`;
          x.fillStyle = color;
          x.fillText(cur, M, y + size);
          y += size * 1.45;
          cur = w.trimStart();
        } else cur += w;
      }
      room(size * 1.5);
      x.font = `${size}px ${body}`;
      x.fillStyle = color;
      x.fillText(clip(cur, W - 2 * M), M, y + size);
      y += size * 1.45;
    }
  };
  const h2 = (t: string) => {
    room(190);
    y += 26;
    x.fillStyle = '#14201c';
    x.font = `600 34px ${head}`;
    x.fillText(t, M, y + 34);
    y += 56;
  };
  const table = (hd: string[], rows: string[][]) => {
    const first = (W - 2 * M) * (hd.length > 4 ? 0.34 : 0.4),
      w = (W - 2 * M - first) / (hd.length - 1),
      row = (cells: string[], bold: boolean) => {
        room(bold ? 96 : 46);
        x.font = `${bold ? '600 ' : ''}${hd.length > 4 ? 21 : 22}px ${body}`;
        x.fillStyle = bold ? '#52605a' : '#1d2a26';
        cells.forEach((v, i) => {
          x.textAlign = i ? 'right' : 'left';
          x.fillText(clip(v, i ? w - 10 : first - 16), i ? M + first + w * i : M, y + 28);
        });
        x.textAlign = 'left';
        x.strokeStyle = '#dbe2de';
        x.beginPath();
        x.moveTo(M, y + 42);
        x.lineTo(W - M, y + 42);
        x.stroke();
        y += 46;
      };
    row(hd, true);
    rows.forEach((q) => row(q, false));
  };
  start();
  x.fillStyle = '#bd4224';
  x.fillRect(M, y, 74, 8);
  y += 34;
  x.fillStyle = '#14201c';
  x.font = `700 58px ${head}`;
  x.fillText(clip(r.name, W - 2 * M), M, y + 52);
  y += 84;
  para(`${workspace}   ${d.range.from} to ${d.range.to}`, 25, '#52605a');
  if (d.note) {
    h2('Comments');
    para(d.note);
  }
  const on = (k: string) => d.sections.includes(k),
    T = d.totals;
  if (on('summary')) {
    h2('Key figures');
    table(
      ['Figure', 'Value', 'Change'],
      [
        ['Followers', T.followers === null ? 'Not available' : num(T.followers), T.growth === null ? '' : signed(T.growth)],
        ['Engagement rate per post', T.engagementRate === null ? 'Not available' : T.engagementRate + '%', ''],
        ...METRICS.map(([k, l]) => [
          l,
          T[k].value === null ? 'Not available' : num(T[k].value),
          T[k].change === null ? '' : signed(T[k].change) + '%',
        ]),
      ],
    );
  }
  if (on('trend')) {
    h2('Interactions by day');
    room(330);
    const v: number[] = d.daily.map((q: any) => q.interactions),
      mx = Math.max(...v, 1),
      bw = (W - 2 * M) / v.length,
      w = Math.min(44, Math.max(1, bw - 3));
    x.fillStyle = '#257de0';
    v.forEach((n, i) => {
      const h = (n / mx) * 240;
      if (h) {
        x.beginPath();
        x.roundRect(M + i * bw + (bw - w) / 2, y + 260 - h, w, h, [Math.min(6, w / 2), Math.min(6, w / 2), 0, 0]);
        x.fill();
      }
    });
    x.strokeStyle = '#9aa7a1';
    x.beginPath();
    x.moveTo(M, y + 260);
    x.lineTo(W - M, y + 260);
    x.stroke();
    x.fillStyle = '#52605a';
    x.font = `20px ${body}`;
    x.fillText(d.days[0], M, y + 292);
    x.textAlign = 'right';
    x.fillText(d.days.at(-1), W - M, y + 292);
    x.fillText('Highest day: ' + num(Math.max(...v, 0)), W - M, y + 8);
    x.textAlign = 'left';
    y += 312;
  }
  if (on('accounts')) {
    h2('Accounts');
    table(['Account', 'Followers', 'Growth', 'Posts', 'Interactions', 'Rate'], accRows(d));
  }
  for (const [k, l, rows] of [
    ['platforms', 'Networks', d.byPlatform.map((q: any) => [pf(q.key).name, num(q.posts), num(q.interactions), num(q.perPost)])],
    ['formats', 'Formats', d.byFormat.map((q: any) => [FORMAT[q.key] ?? q.key, num(q.posts), num(q.interactions), num(q.perPost)])],
  ] as any)
    if (on(k) && rows.length) {
      h2(l);
      table([l.slice(0, -1), 'Posts', 'Interactions', 'Per post'], rows);
    }
  if (on('top') && d.top.length) {
    h2('Top posts');
    table(
      ['Post', 'Network', 'Interactions'],
      d.top.map((p: any) => [(p.text || 'Media post').replace(/\s+/g, ' '), pf(p.platform).name, num(p.interactions)]),
    );
  }
  if (on('times') && d.times?.enough) {
    h2('Best times');
    d.times.best.forEach((b: any) => para(time(b)));
  }
  if (on('competitors') && d.competitors?.length) {
    h2('Competitors');
    table(COMP, compRows(d));
  }
  if (on('campaign') && d.campaign) {
    h2(d.campaign.name);
    if (d.campaign.goal) para(d.campaign.goal, 25, '#52605a');
    if (d.campaign.posts.length)
      table(
        ['Post', 'Network', 'Status', 'Likes'],
        d.campaign.posts.map((p: any) => [(p.title || p.body).replace(/\s+/g, ' '), pf(p.platform)?.name ?? '', p.status, num(p.likes)]),
      );
  }
  if (on('summary') && d.missing.length) {
    y += 18;
    para(`Not shared by these networks: ${d.missing.join(', ')}.`, 21, '#66736e');
  }
  flush();
  doc.save(file(r) + '.pdf');
  return true;
}
