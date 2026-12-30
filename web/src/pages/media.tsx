import { useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { Download, Film, Folder, FolderPlus, ImageIcon, Layers, Pencil, SquarePen, Star, Trash2, Upload } from 'lucide-react';
import { api, refresh, useApi } from '../api';
import { Media, mediaSrc, uploadFile } from '../upload';
import { Btn, Empty, Field, Head, Input, Load, Modal, Pick, Seg, confirm, fail, toast, useAction } from '../ui';
import { ago, bytes, cx, secs, useSession } from '../util';
import { MediaEditor } from './media-editor';

interface Up {
  name: string;
  p: number;
  error?: string;
}
export function useUploads(folderId?: string | null) {
  const [list, set] = useState<Up[]>([]);
  const add = async (files: FileList | File[]) => {
    const out: Media[] = [];
    for (const f of [...files]) {
      const u: Up = { name: f.name, p: 0 };
      const tick = () => set((l) => [...l]);
      set((l) => [...l, u]);
      try {
        const r = await uploadFile(f, f.name, {
          folderId,
          onProgress: (p) => {
            u.p = p;
            tick();
          },
        });
        out.push(r.media);
        if (r.duplicate) toast(`${f.name} is already in the library`);
        set((l) => l.filter((x) => x !== u));
      } catch (e: any) {
        u.error = e.message;
        tick();
        fail(e);
        setTimeout(() => set((l) => l.filter((x) => x !== u)), 6000);
      }
    }
    return out;
  };
  const view = list.length ? (
    <div className="panel stack s" role="status">
      {list.map((u, i) => (
        <div key={i}>
          <div className="row between small">
            <span className="clip">{u.name}</span>
            <span className="num">{u.error ? 'Failed' : `${Math.round(u.p * 100)}%`}</span>
          </div>
          <progress value={u.p} max={1} aria-label={'Uploading ' + u.name} />
        </div>
      ))}
    </div>
  ) : null;
  return { add, view, busy: list.some((u) => !u.error) };
}
export const Thumb = ({ m }: { m: Media }) => (
  <>
    {m.thumb ? (
      <img src={m.thumb} alt={m.alt || m.name} loading="lazy" />
    ) : m.kind === 'image' ? (
      <img src={mediaSrc(m)} alt={m.alt || m.name} loading="lazy" />
    ) : (
      <Film size={26} />
    )}
    {m.kind === 'video' && (
      <span
        className="dur"
        style={{
          position: 'absolute',
          left: 6,
          bottom: 6,
          background: 'rgb(0 0 0 / .7)',
          color: '#fff',
          borderRadius: 5,
          fontSize: 12,
          padding: '0 6px',
          fontWeight: 600,
        }}
      >
        {secs(m.duration) || 'Video'}
      </span>
    )}
  </>
);
export function MediaPicker({
  onClose,
  onPick,
  multiple = true,
  kind,
}: {
  onClose: () => void;
  onPick: (m: Media[]) => void;
  multiple?: boolean;
  kind?: string;
}) {
  const [q, setQ] = useState(''),
    [sel, set] = useState<Media[]>([]),
    r = useApi(`/media?q=${encodeURIComponent(q)}${kind ? '&kind=' + kind : ''}`),
    up = useUploads(),
    inp = useRef<HTMLInputElement>(null);
  const tog = (m: Media) => set((s) => (s.some((x) => x.id === m.id) ? s.filter((x) => x.id !== m.id) : multiple ? [...s, m] : [m]));
  return (
    <Modal
      wide
      title="Choose media"
      onClose={onClose}
      foot={
        <>
          <Btn icon={<Upload size={16} />} busy={up.busy} onClick={() => inp.current!.click()}>
            Upload
          </Btn>
          <Btn kind="primary" disabled={!sel.length} onClick={() => onPick(sel)}>
            Add {sel.length || ''}
          </Btn>
        </>
      }
    >
      <input
        ref={inp}
        type="file"
        hidden
        multiple={multiple}
        accept={kind === 'image' ? 'image/*' : 'image/*,video/*'}
        onChange={async (e) => {
          const m = await up.add(e.target.files!);
          set((s) => (multiple ? [...s, ...m] : m.slice(0, 1)));
        }}
      />
      <Input type="search" placeholder="Search names, tags and descriptions" aria-label="Search media" value={q} onValue={setQ} />
      {up.view}
      <Load q={r}>
        {(d) =>
          d.items.length ? (
            <div className="grid-media">
              {d.items.map((m: Media) => (
                <div key={m.id} className="tile" data-selected={sel.some((x) => x.id === m.id)}>
                  <button type="button" aria-pressed={sel.some((x) => x.id === m.id)} aria-label={m.name} onClick={() => tog(m)}>
                    <Thumb m={m} />
                  </button>
                  <div className="cap clip">{m.name}</div>
                </div>
              ))}
            </div>
          ) : (
            <Empty title={q ? 'Nothing matches' : 'The library is empty'}>Upload a file to use it here.</Empty>
          )
        }
      </Load>
    </Modal>
  );
}
export default function MediaPage() {
  const s = useSession(),
    [, go] = useLocation(),
    can = s.can('media.manage'),
    [kind, setKind] = useState<'' | 'image' | 'video' | 'fav'>(''),
    [q, setQ] = useState(''),
    [where, setWhere] = useState(''),
    [sel, setSel] = useState<string[]>([]),
    [open, setOpen] = useState<Media | null>(null),
    [edit, setEdit] = useState<Media | null>(null),
    [over, setOver] = useState(false),
    [make, setMake] = useState(false),
    act = useAction(),
    inp = useRef<HTMLInputElement>(null);
  const folders = useApi<any[]>('/folders'),
    cur = folders.data?.find((f) => f.id === where),
    r = useApi(
      `/media?q=${encodeURIComponent(q)}${kind === 'fav' ? '&favorite=1' : kind ? '&kind=' + kind : ''}${cur ? `&${cur.kind}=${cur.id}` : ''}`,
    ),
    up = useUploads(cur?.kind === 'folder' ? cur.id : null);
  const picked = useMemo(() => (r.data?.items ?? []).filter((m: Media) => sel.includes(m.id)), [r.data, sel]);
  const add = async (f: FileList) => {
    const m = await up.add(f);
    if (cur?.kind === 'collection' && m.length) {
      await api.post(`/folders/${cur.id}/items`, { mediaIds: m.map((x) => x.id) }).catch(fail);
      refresh('/media');
    }
  };
  const bulk = (k: string, f: (id: string) => Promise<any>, done: string) =>
    act.run(
      k,
      async () => {
        for (const id of sel) await f(id);
        setSel([]);
        refresh('/media');
      },
      done,
    );
  const remove = async (ids: string[]) => {
    if (
      !(await confirm({
        title: `Delete ${ids.length > 1 ? ids.length + ' files' : 'this file'}?`,
        body: 'Drafts that use it will lose it. This cannot be undone.',
        action: 'Delete',
        danger: true,
      }))
    )
      return;
    await act.run(
      'del',
      async () => {
        for (const id of ids) await api.del('/media/' + id);
        setSel([]);
        setOpen(null);
        refresh('/media');
      },
      'Deleted',
    );
  };
  return (
    <div
      className="page"
      onDragOver={(e) => {
        if (can && e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (can && e.dataTransfer.files.length) add(e.dataTransfer.files);
      }}
    >
      <Head title="Media library" sub={r.data && `${bytes(r.data.used)} used by this workspace. The free plan stores up to 5 GB in total.`}>
        {can && (
          <>
            <Btn icon={<FolderPlus size={16} />} onClick={() => setMake(true)}>
              New folder
            </Btn>
            <Btn kind="primary" icon={<Upload size={16} />} onClick={() => inp.current!.click()}>
              Upload
            </Btn>
          </>
        )}
      </Head>
      <input
        ref={inp}
        type="file"
        hidden
        multiple
        accept="image/*,video/*"
        onChange={(e) => {
          add(e.target.files!);
          e.target.value = '';
        }}
      />
      <div className="row wrap">
        <Seg
          label="Type"
          value={kind}
          onValue={setKind}
          options={[
            ['', 'All'],
            ['image', 'Images'],
            ['video', 'Videos'],
            ['fav', 'Favourites'],
          ]}
        />
        <Input type="search" style={{ maxWidth: 280 }} placeholder="Search" aria-label="Search media" value={q} onValue={setQ} />
      </div>
      {!!folders.data?.length && (
        <div className="chips">
          <button className="chip plain" aria-pressed={!where} onClick={() => setWhere('')}>
            Everything
          </button>
          {folders.data.map((f) => (
            <button key={f.id} className="chip plain" aria-pressed={where === f.id} onClick={() => setWhere(where === f.id ? '' : f.id)}>
              {f.kind === 'folder' ? <Folder size={15} /> : <Layers size={15} />}
              {f.name}
            </button>
          ))}
          {cur && can && (
            <Btn
              small
              kind="danger"
              onClick={async () => {
                if (
                  await confirm({ title: `Delete “${cur.name}”?`, body: 'The files stay in the library.', action: 'Delete', danger: true })
                )
                  act.run('f', async () => {
                    await api.del('/folders/' + cur.id);
                    setWhere('');
                    refresh('/folders', '/media');
                  });
              }}
            >
              Delete {cur.kind}
            </Btn>
          )}
        </div>
      )}
      {over && <div className="drop over">Drop files to upload them{cur ? ` to ${cur.name}` : ''}</div>}
      {up.view}
      {sel.length > 0 && (
        <div className="panel row wrap">
          <b>{sel.length} selected</b>
          <Btn small icon={<SquarePen size={15} />} onClick={() => go('/compose?media=' + sel.join(','))}>
            Use in a post
          </Btn>
          {can && (
            <>
              <Pick
                aria-label="Move to"
                value=""
                options={[
                  ['', 'Move or add to…'],
                  ['none', 'No folder'],
                  ...(folders.data ?? []).map(
                    (f) => [f.id, (f.kind === 'folder' ? 'Folder: ' : 'Collection: ') + f.name] as [string, string],
                  ),
                ]}
                style={{ width: 190 }}
                onValue={(v) => {
                  const f = folders.data?.find((x) => x.id === v);
                  if (f?.kind === 'collection')
                    act.run(
                      'mv',
                      async () => {
                        await api.post(`/folders/${f.id}/items`, { mediaIds: sel });
                        setSel([]);
                        refresh('/media');
                      },
                      'Added to the collection',
                    );
                  else if (v) bulk('mv', (id) => api.patch('/media/' + id, { folderId: v === 'none' ? null : v }), 'Moved');
                }}
              />
              {cur?.kind === 'collection' && (
                <Btn
                  small
                  onClick={() =>
                    act.run('rm', async () => {
                      await api.post(`/folders/${cur.id}/items`, { mediaIds: sel, remove: true });
                      setSel([]);
                      refresh('/media');
                    })
                  }
                >
                  Remove from collection
                </Btn>
              )}
              <Btn small kind="danger" icon={<Trash2 size={15} />} busy={act.busy === 'del'} onClick={() => remove(sel)}>
                Delete
              </Btn>
            </>
          )}
          <Btn small kind="quiet" onClick={() => setSel([])}>
            Clear
          </Btn>
        </div>
      )}
      <Load q={r} h={300}>
        {(d) =>
          d.items.length ? (
            <div className="grid-media">
              {d.items.map((m: Media) => (
                <div key={m.id} className="tile" data-selected={sel.includes(m.id)}>
                  <input
                    type="checkbox"
                    className="sel"
                    aria-label={'Select ' + m.name}
                    checked={sel.includes(m.id)}
                    onChange={() => setSel((x) => (x.includes(m.id) ? x.filter((y) => y !== m.id) : [...x, m.id]))}
                  />
                  <button onClick={() => setOpen(m)} aria-label={'Open ' + m.name}>
                    <Thumb m={m} />
                  </button>
                  {can && (
                    <button
                      className={cx('fav', !!m.favorite && 'on')}
                      style={{ aspectRatio: 'auto' }}
                      aria-pressed={!!m.favorite}
                      aria-label="Favourite"
                      onClick={() =>
                        act.run('fav', async () => {
                          await api.patch('/media/' + m.id, { favorite: !m.favorite });
                          refresh('/media');
                        })
                      }
                    >
                      <Star size={15} fill={m.favorite ? 'currentColor' : 'none'} />
                    </button>
                  )}
                  <div className="cap">
                    <div className="clip strong">{m.name}</div>
                    <div className="muted clip">
                      {m.width ? `${m.width}×${m.height} · ` : ''}
                      {bytes(m.size)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty
              icon={<ImageIcon size={30} />}
              title={q || kind || where ? 'Nothing matches' : 'No media yet'}
              action={
                can &&
                !q && (
                  <Btn kind="primary" onClick={() => inp.current!.click()}>
                    Upload files
                  </Btn>
                )
              }
            >
              Drop images and videos here, or upload them. Files stay private until a post uses them.
            </Empty>
          )
        }
      </Load>
      {open && (
        <Detail
          key={open.id}
          m={picked.find((x: Media) => x.id === open.id) ?? open}
          folders={folders.data ?? []}
          can={can}
          onClose={() => setOpen(null)}
          onEdit={() => {
            setEdit(open);
            setOpen(null);
          }}
          onDelete={() => remove([open.id])}
          onUse={() => go('/compose?media=' + open.id)}
        />
      )}
      {edit && (
        <MediaEditor
          m={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            refresh('/media');
          }}
        />
      )}
      {make && <NewFolder onClose={() => setMake(false)} />}
    </div>
  );
}
function NewFolder({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState(''),
    [kind, setKind] = useState<'folder' | 'collection'>('folder'),
    act = useAction();
  return (
    <Modal
      title="New folder or collection"
      onClose={onClose}
      foot={
        <Btn
          kind="primary"
          disabled={!name.trim()}
          busy={!!act.busy}
          onClick={() =>
            act.run('x', async () => {
              await api.post('/folders', { name, kind });
              refresh('/folders');
              onClose();
            })
          }
        >
          Create
        </Btn>
      }
    >
      <Seg
        label="Kind"
        value={kind}
        onValue={setKind}
        options={[
          ['folder', 'Folder'],
          ['collection', 'Collection'],
        ]}
      />
      <p className="muted small">{kind === 'folder' ? 'A file sits in one folder.' : 'A file can be in many collections.'}</p>
      <Field label="Name">
        <Input autoFocus value={name} onValue={setName} />
      </Field>
    </Modal>
  );
}
function Detail({
  m,
  folders,
  can,
  onClose,
  onEdit,
  onDelete,
  onUse,
}: {
  m: Media;
  folders: any[];
  can: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onUse: () => void;
}) {
  const [f, set] = useState({ name: m.name, alt: m.alt, tags: m.tags.join(', '), folderId: m.folder_id ?? '' }),
    act = useAction();
  return (
    <Modal
      sheet
      title="File details"
      onClose={onClose}
      foot={
        can && (
          <>
            <Btn kind="danger" icon={<Trash2 size={16} />} onClick={onDelete}>
              Delete
            </Btn>
            <Btn
              kind="primary"
              busy={!!act.busy}
              onClick={() =>
                act.run(
                  's',
                  async () => {
                    await api.patch('/media/' + m.id, {
                      name: f.name,
                      alt: f.alt,
                      tags: f.tags
                        .split(',')
                        .map((x) => x.trim())
                        .filter(Boolean),
                      folderId: f.folderId || null,
                    });
                    refresh('/media');
                    onClose();
                  },
                  'Saved',
                )
              }
            >
              Save
            </Btn>
          </>
        )
      }
    >
      {m.kind === 'video' ? (
        <video src={mediaSrc(m)} controls playsInline style={{ width: '100%', maxHeight: 340, borderRadius: 10, background: '#000' }} />
      ) : (
        <img
          src={mediaSrc(m)}
          alt={m.alt || m.name}
          style={{ width: '100%', maxHeight: 340, objectFit: 'contain', borderRadius: 10, background: 'var(--sunken)' }}
        />
      )}
      <p className="muted small">
        {m.mime} · {bytes(m.size)}
        {m.width ? ` · ${m.width}×${m.height}` : ''}
        {m.duration ? ` · ${secs(m.duration)}` : ''} · added {ago(m.created_at)}
      </p>
      <div className="row wrap">
        <Btn small icon={<SquarePen size={15} />} onClick={onUse}>
          Use in a post
        </Btn>
        {can && (
          <Btn small icon={<Pencil size={15} />} onClick={onEdit}>
            Edit a copy
          </Btn>
        )}
        <a className="btn s" href={mediaSrc(m, true)}>
          <Download size={15} />
          Download
        </a>
      </div>
      <Field label="Name">
        <Input value={f.name} disabled={!can} onValue={(name) => set({ ...f, name })} />
      </Field>
      <Field label="Alternative text" hint="Describes the image for people who cannot see it. Sent to networks that support it.">
        <textarea className="in" disabled={!can} value={f.alt} onChange={(e) => set({ ...f, alt: e.target.value })} />
      </Field>
      <Field label="Tags" hint="Separate with commas">
        <Input value={f.tags} disabled={!can} onValue={(tags) => set({ ...f, tags })} />
      </Field>
      <Field label="Folder">
        <Pick
          value={f.folderId}
          disabled={!can}
          options={[['', 'No folder'], ...folders.filter((x) => x.kind === 'folder').map((x) => [x.id, x.name] as [string, string])]}
          onValue={(folderId) => set({ ...f, folderId })}
        />
      </Field>
    </Modal>
  );
}
