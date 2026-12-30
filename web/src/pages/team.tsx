import { useState } from 'react';
import { Plus, Trash2, UserPlus } from 'lucide-react';
import { api, refresh, useApi } from '../api';
import {
  AccountPicker,
  Avatar,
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
  Tabs,
  confirm,
  useAction,
} from '../ui';
import { ago, fmt, useSession } from '../util';
import { actionText } from './overview';

export default function Team() {
  const s = useSession(),
    q = useApi('/team'),
    [tab, setTab] = useState<'people' | 'roles' | 'audit'>('people'),
    [invite, setInvite] = useState(false),
    can = s.can('team.manage');
  return (
    <div className="page">
      <Head title="Team" sub="Who can do what in this workspace.">
        {can && (
          <Btn kind="primary" icon={<UserPlus size={16} />} onClick={() => setInvite(true)}>
            Invite someone
          </Btn>
        )}
      </Head>
      <Tabs
        value={tab}
        onValue={setTab}
        tabs={[['people', 'People'], ['roles', 'Roles'], ...(can ? [['audit', 'Activity log'] as ['audit', string]] : [])]}
      />
      <Load q={q}>{(d) => (tab === 'people' ? <People d={d} can={can} /> : tab === 'roles' ? <Roles d={d} can={can} /> : <Audit />)}</Load>
      {invite && q.data && <Invite roles={q.data.roles} onClose={() => setInvite(false)} />}
    </div>
  );
}
function People({ d, can }: { d: any; can: boolean }) {
  const s = useSession(),
    acc = useApi<any[]>('/accounts'),
    act = useAction(),
    [limit, setLimit] = useState<any>(null),
    [ids, setIds] = useState<string[]>([]);
  return (
    <>
      <Panel flush>
        <div className="list pad">
          {d.members.map((m: any) => (
            <div key={m.id} className="row wrap">
              <Avatar name={m.name} />
              <div className="grow" style={{ minWidth: 170 }}>
                <b>
                  {m.name}
                  {m.id === s.user.id && ' (you)'}
                </b>
                <div className="muted small">{m.email}</div>
              </div>
              {m.account_ids && (
                <Pill>
                  {m.account_ids.length} {m.account_ids.length === 1 ? 'account' : 'accounts'} only
                </Pill>
              )}
              {can && m.id !== s.user.id ? (
                <>
                  <Pick
                    aria-label={'Role of ' + m.name}
                    style={{ width: 'auto' }}
                    value={m.role_id}
                    options={d.roles.map((r: any) => [r.id, r.name])}
                    onValue={(roleId) =>
                      act.run(
                        'r',
                        async () => {
                          await api.patch('/team/' + m.id, { roleId });
                          refresh('/team');
                        },
                        'Role changed',
                      )
                    }
                  />
                  <Btn
                    small
                    onClick={() => {
                      setLimit(m);
                      setIds(m.account_ids ?? []);
                    }}
                  >
                    Accounts
                  </Btn>
                </>
              ) : (
                <span>{m.role}</span>
              )}
              {(can || m.id === s.user.id) && (
                <Btn
                  small
                  kind="quiet"
                  icon={<Trash2 size={16} />}
                  aria-label={m.id === s.user.id ? 'Leave the workspace' : 'Remove ' + m.name}
                  onClick={async () => {
                    const me = m.id === s.user.id;
                    if (
                      await confirm({
                        title: me ? 'Leave this workspace?' : `Remove ${m.name}?`,
                        body: me ? 'You need a new invitation to return.' : 'They lose access at once. Their posts are kept.',
                        action: me ? 'Leave' : 'Remove',
                        danger: true,
                      })
                    )
                      act.run('x', async () => {
                        await api.del('/team/' + m.id);
                        if (me) location.href = '/';
                        else refresh('/team');
                      });
                  }}
                />
              )}
            </div>
          ))}
        </div>
      </Panel>
      {d.invites?.length > 0 && (
        <Panel title="Open invitations">
          <div className="list">
            {d.invites.map((i: any) => (
              <div key={i.id} className="row wrap">
                <span className="grow">{i.email}</span>
                <span className="muted small">
                  {i.role} · ends {fmt(i.expires_at, s.ws.timezone, { day: 'numeric', month: 'short' })}
                </span>
                <Btn
                  small
                  onClick={() =>
                    act.run(
                      'i',
                      async () => {
                        await api.del('/team/invites/' + i.id);
                        refresh('/team');
                      },
                      'Invitation withdrawn',
                    )
                  }
                >
                  Withdraw
                </Btn>
              </div>
            ))}
          </div>
        </Panel>
      )}
      {limit && (
        <Modal
          title={`Accounts for ${limit.name}`}
          onClose={() => setLimit(null)}
          foot={
            <>
              <Btn
                onClick={() =>
                  act.run(
                    'l',
                    async () => {
                      await api.patch('/team/' + limit.id, { accountIds: null });
                      refresh('/team');
                      setLimit(null);
                    },
                    'All accounts allowed',
                  )
                }
              >
                Allow all accounts
              </Btn>
              <Btn
                kind="primary"
                disabled={!ids.length}
                onClick={() =>
                  act.run(
                    'l',
                    async () => {
                      await api.patch('/team/' + limit.id, { accountIds: ids });
                      refresh('/team');
                      setLimit(null);
                    },
                    'Saved',
                  )
                }
              >
                Only these accounts
              </Btn>
            </>
          }
        >
          <p className="muted">{limit.name} will see and use only the accounts you choose.</p>
          {acc.data?.length ? <AccountPicker accounts={acc.data} value={ids} onValue={setIds} /> : <p>No accounts are connected.</p>}
        </Modal>
      )}
    </>
  );
}
function Invite({ roles, onClose }: { roles: any[]; onClose: () => void }) {
  const [f, set] = useState({ email: '', roleId: roles.find((r) => r.name === 'Editor')?.id ?? roles[0].id }),
    [link, setLink] = useState(''),
    act = useAction();
  return (
    <Modal
      title="Invite someone"
      onClose={onClose}
      foot={
        link ? (
          <Btn kind="primary" onClick={onClose}>
            Done
          </Btn>
        ) : (
          <Btn
            kind="primary"
            busy={!!act.busy}
            disabled={!/.+@.+\..+/.test(f.email)}
            onClick={() =>
              act.run('i', async () => {
                setLink((await api.post('/team/invites', f)).link);
                refresh('/team');
              })
            }
          >
            Create invitation
          </Btn>
        )
      }
    >
      {link ? (
        <>
          <Note kind="good">Send this link to {f.email}. It works once, for seven days, and is not shown again.</Note>
          <code>{link}</code>
          <div>
            <Copy text={link} label="Copy link" />
          </div>
        </>
      ) : (
        <>
          <Field label="Email">
            <Input type="email" value={f.email} onValue={(email) => set({ ...f, email })} />
          </Field>
          <Field label="Role">
            <Pick value={f.roleId} options={roles.map((r) => [r.id, r.name])} onValue={(roleId) => set({ ...f, roleId })} />
          </Field>
          <p className="hint">Thira does not send email. You get a link to share yourself.</p>
        </>
      )}
    </Modal>
  );
}
function Roles({ d, can }: { d: any; can: boolean }) {
  const [edit, setEdit] = useState<any>(null),
    act = useAction(),
    s = useSession();
  return (
    <>
      <Panel
        flush
        title="Roles"
        action={
          can && (
            <Btn icon={<Plus size={16} />} onClick={() => setEdit({ name: '', permissions: ['post.create'] })}>
              New role
            </Btn>
          )
        }
      >
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Permission</th>
                {d.roles.map((r: any) => (
                  <th key={r.id} style={{ textAlign: 'center' }}>
                    {r.builtin || !can ? (
                      r.name
                    ) : (
                      <button className="btn quiet s" onClick={() => setEdit(r)}>
                        {r.name}
                      </button>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.permissions.map(([k, l]: any) => (
                <tr key={k}>
                  <td>{l}</td>
                  {d.roles.map((r: any) => (
                    <td key={r.id} style={{ textAlign: 'center' }}>
                      {r.permissions.includes(k) ? 'Yes' : <span className="muted">No</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      {edit && (
        <Modal
          title={edit.id ? 'Edit role' : 'New role'}
          onClose={() => setEdit(null)}
          foot={
            <>
              {edit.id && (
                <Btn
                  kind="danger"
                  onClick={() =>
                    act.run(
                      'd',
                      async () => {
                        await api.del('/roles/' + edit.id);
                        refresh('/team');
                        setEdit(null);
                      },
                      'Role deleted',
                    )
                  }
                >
                  Delete
                </Btn>
              )}
              <Btn
                kind="primary"
                disabled={!edit.name.trim()}
                busy={!!act.busy}
                onClick={() =>
                  act.run(
                    's',
                    async () => {
                      const b = { name: edit.name, permissions: edit.permissions };
                      await (edit.id ? api.patch('/roles/' + edit.id, b) : api.post('/roles', b));
                      refresh('/team');
                      setEdit(null);
                    },
                    'Role saved',
                  )
                }
              >
                Save
              </Btn>
            </>
          }
        >
          <Field label="Name">
            <Input maxLength={40} value={edit.name} onValue={(name) => setEdit({ ...edit, name })} />
          </Field>
          <div className="stack s">
            {d.permissions.map(([k, l]: any) => (
              <Checkbox
                key={k}
                disabled={!s.can(k)}
                checked={edit.permissions.includes(k)}
                onValue={(v) =>
                  setEdit({ ...edit, permissions: v ? [...edit.permissions, k] : edit.permissions.filter((x: string) => x !== k) })
                }
              >
                {l}
              </Checkbox>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
function Audit() {
  const q = useApi<any[]>('/audit');
  return (
    <Panel flush>
      <Load q={q}>
        {(l) =>
          l.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Who</th>
                    <th>What</th>
                    <th>Detail</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {l.map((x: any) => (
                    <tr key={x.id}>
                      <td>{x.name ?? 'System'}</td>
                      <td>{actionText(x.action)}</td>
                      <td className="small muted">{[x.subject, x.detail].filter(Boolean).join(' ')}</td>
                      <td className="nowrap small">{ago(x.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="Nothing logged yet" />
          )
        }
      </Load>
    </Panel>
  );
}
