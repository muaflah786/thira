import { useMemo, useState } from 'react';
import { Link, useSearch } from 'wouter';
import Papa from 'papaparse';
import { FileUp, PenLine, Repeat } from 'lucide-react';
import { api, refresh, useApi } from '../api';
import {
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
  Pill,
  Status,
  Tabs,
  confirm,
  toast,
  useAction,
} from '../ui';
import { ago, download, fmt, useSession, zones } from '../util';
const TABS: [string, string, string][] = [
  ['all', 'All', ''],
  ['drafts', 'Drafts', 'draft'],
  ['ready', 'Ready', 'ready'],
  ['pending', 'Waiting for approval', ''],
  ['scheduled', 'Scheduled', 'scheduled,processing,publishing'],
  ['published', 'Published', 'published,partial'],
  ['failed', 'Needs attention', 'failed,manual,partial'],
  ['cancelled', 'Cancelled', 'cancelled'],
];

export default function Content() {
  const s = useSession(),
    sp = new URLSearchParams(useSearch()),
    [tab, setTab] = useState(sp.get('tab') ?? 'all'),
    [q, setQ] = useState(''),
    [camp, setCamp] = useState(sp.get('campaign') ?? ''),
    [sel, setSel] = useState<string[]>([]),
    [imp, setImp] = useState(false),
    [mins, setMins] = useState('60'),
    act = useAction(),
    camps = useApi<any[]>('/campaigns'),
    t = TABS.find((x) => x[0] === tab)!;
  const r = useApi<any[]>(
      `/posts?q=${encodeURIComponent(q)}${t[2] ? '&status=' + t[2] : ''}${tab === 'pending' ? '&approval=pending' : ''}${camp ? '&campaign=' + camp : ''}`,
      { every: 20000 },
    ),
    tz = s.ws.timezone;
  const bulk = async (action: string, extra: any = {}, ask?: { title: string; body: string; action: string }) => {
    if (ask && !(await confirm({ ...ask, danger: true }))) return;
    await act.run(action, async () => {
      const o = await api.post('/posts/bulk', { ids: sel, action, ...extra }),
        bad = o.filter((x: any) => !x.ok);
      setSel(bad.map((x: any) => x.id));
      refresh('/posts?', '/overview');
      if (bad.length) toast(`${o.length - bad.length} done, ${bad.length} not changed: ${bad[0].error}`, { bad: true });
      else toast(`${o.length} post${o.length > 1 ? 's' : ''} updated`);
    });
  };
  return (
    <div className="page">
      <Head title="Content" sub="Every post, from first draft to published.">
        {s.can('post.create') && (
          <>
            <Btn icon={<FileUp size={16} />} onClick={() => setImp(true)}>
              Import CSV
            </Btn>
            <Link href="/compose" className="btn primary">
              <PenLine size={16} />
              New post
            </Link>
          </>
        )}
      </Head>
      <Tabs
        value={tab}
        onValue={(v) => {
          setTab(v);
          setSel([]);
        }}
        tabs={TABS.map(([k, l]) => [k, l])}
      />
      <div className="row wrap">
        <Input
          type="search"
          aria-label="Search posts"
          placeholder="Search text and titles"
          style={{ maxWidth: 300 }}
          value={q}
          onValue={setQ}
        />
        {!!camps.data?.length && (
          <Pick
            aria-label="Campaign"
            style={{ width: 'auto' }}
            value={camp}
            options={[['', 'All campaigns'], ...camps.data.map((c) => [c.id, c.name] as [string, string])]}
            onValue={setCamp}
          />
        )}
      </div>
      {sel.length > 0 && (
        <div className="panel row wrap">
          <b>{sel.length} selected</b>
          {s.can('post.publish') && (
            <>
              <Input type="number" aria-label="Minutes" style={{ width: 88 }} value={mins} onValue={setMins} />
              <Btn small busy={act.busy === 'shift'} onClick={() => bulk('shift', { minutes: Number(mins) || 0 })}>
                Shift by minutes
              </Btn>
              <Btn small onClick={() => bulk('unschedule')}>
                Move to drafts
              </Btn>
              <Btn small onClick={() => bulk('cancel')}>
                Cancel
              </Btn>
            </>
          )}
          {s.can('post.create') && (
            <>
              <Btn small onClick={() => bulk('ready')}>
                Mark ready
              </Btn>
              <Btn small onClick={() => bulk('duplicate')}>
                Duplicate
              </Btn>
              <Pick
                aria-label="Set campaign"
                style={{ width: 160 }}
                value=""
                options={[['', 'Set campaign…'], ['none', 'None'], ...(camps.data ?? []).map((c) => [c.id, c.name] as [string, string])]}
                onValue={(v) => v && bulk('campaign', { campaignId: v === 'none' ? null : v })}
              />
              <Btn
                small
                kind="danger"
                onClick={() =>
                  bulk(
                    'delete',
                    {},
                    { title: `Delete ${sel.length} posts?`, body: 'Posts that are already online stay online.', action: 'Delete' },
                  )
                }
              >
                Delete
              </Btn>
            </>
          )}
          <Btn small kind="quiet" onClick={() => setSel([])}>
            Clear
          </Btn>
        </div>
      )}
      <Panel flush>
        <Load q={r} h={300}>
          {(l) =>
            l.length ? (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: 34 }}>
                        <input
                          type="checkbox"
                          aria-label="Select all"
                          checked={sel.length === l.length}
                          onChange={(e) => setSel(e.target.checked ? l.slice(0, 100).map((p: any) => p.id) : [])}
                        />
                      </th>
                      <th>Post</th>
                      <th>Accounts</th>
                      <th>Status</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {l.map((p: any) => (
                      <tr key={p.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label="Select post"
                            checked={sel.includes(p.id)}
                            onChange={() => setSel((x) => (x.includes(p.id) ? x.filter((y) => y !== p.id) : [...x, p.id]))}
                          />
                        </td>
                        <td style={{ maxWidth: 420, minWidth: 190 }}>
                          <Link href={'/compose/' + p.id} style={{ color: 'inherit', textDecoration: 'none' }}>
                            <div className="strong clip">{p.title || p.body || 'Media post'}</div>
                            {p.title && <div className="muted small clip">{p.body}</div>}
                          </Link>
                        </td>
                        <td>
                          <span className="row" style={{ gap: 4 }}>
                            {p.targets.map((t: any) => (
                              <Mark key={t.id} p={t.platform} size={20} />
                            ))}
                            {!p.targets.length && <span className="muted small">None</span>}
                          </span>
                        </td>
                        <td>
                          <span className="row wrap" style={{ gap: 5 }}>
                            <Status s={p.status} />
                            {p.approval === 'pending' && <Pill kind="warn">Approval</Pill>}
                            {p.recurrence && <Repeat size={15} aria-label="Repeats" />}
                          </span>
                        </td>
                        <td className="nowrap small">
                          {p.scheduled_at ? fmt(p.scheduled_at, tz) : <span className="muted">Edited {ago(p.updated_at)}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty
                title={q || camp ? 'Nothing matches' : tab === 'all' ? 'No posts yet' : 'Nothing here'}
                action={
                  tab === 'all' &&
                  !q &&
                  s.can('post.create') && (
                    <Link className="btn primary" href="/compose">
                      Write a post
                    </Link>
                  )
                }
              >
                {tab === 'all' && !q ? 'Write one, import a CSV, or let an automation create drafts from a feed.' : ''}
              </Empty>
            )
          }
        </Load>
      </Panel>
      {imp && <Import onClose={() => setImp(false)} />}
    </div>
  );
}
const COLS = ['text', 'date', 'time', 'accounts', 'title', 'media', 'campaign'];
function Import({ onClose }: { onClose: () => void }) {
  const s = useSession(),
    [rows, setRows] = useState<any[]>([]),
    [tz, setTz] = useState(s.ws.timezone),
    [sched, setSched] = useState(false),
    [res, setRes] = useState<any[] | null>(null),
    [err, setErr] = useState(''),
    act = useAction();
  const bad = useMemo(() => rows.filter((r) => !r.text && !r.media).length, [rows]);
  const read = (f: File) =>
    Papa.parse<any>(f, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) =>
        h
          .trim()
          .toLowerCase()
          .replace(/^\ufeff/, ''),
      complete: (r) => {
        setRes(null);
        if (!r.meta.fields?.includes('text') && !r.meta.fields?.includes('media')) {
          setErr('The first row must name the columns. At least “text” is needed.');
          setRows([]);
          return;
        }
        if (r.data.length > 1000) {
          setErr('Import up to 1,000 rows at a time.');
          return;
        }
        setErr('');
        setRows(r.data.map((x) => Object.fromEntries(COLS.map((c) => [c, String(x[c] ?? '').trim()]))));
      },
    });
  return (
    <Modal
      wide
      title="Import posts from CSV"
      onClose={onClose}
      foot={
        res ? (
          <Btn kind="primary" onClick={onClose}>
            Done
          </Btn>
        ) : (
          <Btn
            kind="primary"
            disabled={!rows.length}
            busy={!!act.busy}
            onClick={() =>
              act.run('i', async () => {
                const out: any[] = [];
                for (let i = 0; i < rows.length; i += 50)
                  out.push(
                    ...(await api.post('/posts/import', { timezone: tz, schedule: sched, rows: rows.slice(i, i + 50) })).map((x: any) => ({
                      ...x,
                      row: x.row + i,
                    })),
                  );
                setRes(out);
                refresh('/posts?', '/overview');
              })
            }
          >
            Import {rows.length || ''} rows
          </Btn>
        )
      }
    >
      {res ? (
        <>
          <Note kind={res.every((x) => x.ok) ? 'good' : 'warn'}>
            {res.filter((x) => x.ok).length} of {res.length} rows were imported{sched ? ' and scheduled' : ' as drafts'}.
          </Note>
          <div className="list">
            {res
              .filter((x) => !x.ok)
              .map((x) => (
                <div key={x.row}>
                  <b>Row {x.row}:</b> {x.error}
                </div>
              ))}
          </div>
        </>
      ) : (
        <>
          <p className="muted">
            Columns: <code>text</code>, <code>date</code> (2027-01-31), <code>time</code> (14:30), <code>accounts</code>, <code>title</code>
            , <code>media</code> and <code>campaign</code>. Separate several accounts or files with a semicolon. Accounts can be a network,
            a name or an @handle. Media uses file names from your library.
          </p>
          <div className="row wrap">
            <input
              type="file"
              accept=".csv,text/csv"
              aria-label="CSV file"
              onChange={(e) => e.target.files?.[0] && read(e.target.files[0])}
            />
            <Btn
              small
              onClick={() =>
                download(
                  'thira-example.csv',
                  '\ufeff' +
                    Papa.unparse([
                      {
                        text: 'Monday tip: write the hook first.',
                        date: '2027-01-04',
                        time: '09:00',
                        accounts: 'bluesky;mastodon',
                        title: 'Monday tip',
                        media: '',
                        campaign: '',
                      },
                    ]),
                  'text/csv',
                )
              }
            >
              Download an example
            </Btn>
          </div>
          {err && <Note kind="bad">{err}</Note>}
          {rows.length > 0 && (
            <>
              <div className="cols2">
                <Field label="Times are in">
                  <Pick value={tz} options={zones().map((z) => [z, z])} onValue={setTz} />
                </Field>
                {s.can('post.publish') && (
                  <Checkbox checked={sched} onValue={setSched}>
                    Schedule rows that have a date. Otherwise they become drafts.
                  </Checkbox>
                )}
              </div>
              {bad > 0 && <Note kind="warn">{bad} rows have no text or media.</Note>}
              <div className="scroll" style={{ maxHeight: 280 }}>
                <table>
                  <thead>
                    <tr>
                      {COLS.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 20).map((r, i) => (
                      <tr key={i}>
                        {COLS.map((c) => (
                          <td key={c} className="clip" style={{ maxWidth: 220 }}>
                            {r[c]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length > 20 && <p className="hint">Showing the first 20 of {rows.length}.</p>}
            </>
          )}
        </>
      )}
    </Modal>
  );
}
