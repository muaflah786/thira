import { ReactNode, useEffect, useId, useRef, useState, cloneElement, ButtonHTMLAttributes, ReactElement } from 'react';
import { AlertTriangle, Ban, Check, CheckCircle2, CircleDashed, Clock, Hand, Info, Loader2, Send, Split, X } from 'lucide-react';
import { PLATFORMS, STATUS_LABEL } from '../../shared/platforms';
import { cx } from './util';
import { ApiError } from './api';

export function Btn({
  kind,
  small,
  icon,
  busy,
  children,
  className,
  ...p
}: { kind?: 'primary' | 'quiet' | 'danger'; small?: boolean; icon?: ReactNode; busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy} className={cx('btn', kind, small && 's', !children && 'icon', className)}>
      {busy ? <Loader2 size={16} className="spin" /> : icon}
      {children}
    </button>
  );
}
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactElement<any> }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id, 'aria-describedby': hint || error ? id + 'h' : undefined, 'aria-invalid': !!error || undefined })}
      {(hint || error) && (
        <span id={id + 'h'} className={error ? 'err' : 'hint'}>
          {error ?? hint}
        </span>
      )}
    </div>
  );
}
export const Input = ({ onValue, className, ...p }: { onValue?: (v: string) => void } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <input className={cx('in', className)} {...p} onChange={(e) => onValue?.(e.target.value)} />
);
export const Area = ({ onValue, ...p }: { onValue?: (v: string) => void } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea className="in" {...p} onChange={(e) => onValue?.(e.target.value)} />
);
export const Pick = ({
  onValue,
  options,
  ...p
}: { onValue?: (v: string) => void; options: [string, string][] } & React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <select className="in" {...p} onChange={(e) => onValue?.(e.target.value)}>
    {options.map(([v, l]) => (
      <option key={v} value={v}>
        {l}
      </option>
    ))}
  </select>
);
export const Checkbox = ({
  checked,
  onValue,
  children,
  disabled,
}: {
  checked: boolean;
  onValue: (v: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) => (
  <label className="check">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onValue(e.target.checked)} />
    <span>{children}</span>
  </label>
);
export const Switch = ({
  checked,
  onValue,
  label,
  disabled,
}: {
  checked: boolean;
  onValue: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) => (
  <input
    type="checkbox"
    role="switch"
    className="switch"
    aria-label={label}
    checked={checked}
    disabled={disabled}
    onChange={(e) => onValue(e.target.checked)}
  />
);
export const Seg = <T extends string>({
  value,
  onValue,
  options,
  label,
}: {
  value: T;
  onValue: (v: T) => void;
  options: [T, string][];
  label: string;
}) => (
  <div className="seg" role="group" aria-label={label}>
    {options.map(([v, l]) => (
      <button key={v} type="button" aria-pressed={v === value} onClick={() => onValue(v)}>
        {l}
      </button>
    ))}
  </div>
);
export function Tabs<T extends string>({ value, onValue, tabs }: { value: T; onValue: (v: T) => void; tabs: [T, ReactNode][] }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      className="tabs"
      role="tablist"
      ref={ref}
      onKeyDown={(e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        const i = tabs.findIndex((t) => t[0] === value),
          n = (i + d + tabs.length) % tabs.length;
        onValue(tabs[n][0]);
        (ref.current?.children[n] as HTMLElement)?.focus();
      }}
    >
      {tabs.map(([v, l]) => (
        <button key={v} type="button" role="tab" aria-selected={v === value} tabIndex={v === value ? 0 : -1} onClick={() => onValue(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
export function Modal({
  title,
  onClose,
  children,
  foot,
  wide,
  sheet,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  foot?: ReactNode;
  wide?: boolean;
  sheet?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const d = ref.current!,
      prev = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      prev?.focus?.();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={cx(wide && 'wide', sheet && 'sheet')}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) {
          const r = ref.current!.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose();
        }
      }}
    >
      <div className="dlg-head">
        <h2 id={id}>{title}</h2>
        <Btn kind="quiet" small icon={<X size={18} />} aria-label="Close" onClick={onClose} />
      </div>
      <div className="dlg-body">{children}</div>
      {foot && <div className="dlg-foot">{foot}</div>}
      <ToastHost inDialog />
    </dialog>
  );
}
export function Menu({
  label,
  icon,
  children,
  left,
  small = true,
  text,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  left?: boolean;
  small?: boolean;
  text?: string;
}) {
  const [open, set] = useState(false),
    ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const c = (e: Event) => {
        if (!ref.current?.contains(e.target as Node)) set(false);
      },
      k = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          set(false);
        }
      };
    document.addEventListener('mousedown', c);
    document.addEventListener('keydown', k, true);
    return () => {
      document.removeEventListener('mousedown', c);
      document.removeEventListener('keydown', k, true);
    };
  }, [open]);
  return (
    <div className="pop-wrap" ref={ref}>
      <Btn
        kind={text ? undefined : 'quiet'}
        small={small}
        icon={icon}
        aria-label={text ? undefined : label}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => set(!open)}
      >
        {text}
      </Btn>
      {open && (
        <div className={cx('pop', left && 'left')} onClick={() => set(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

// ---- toasts and confirmation
interface T {
  id: number;
  text: string;
  bad?: boolean;
  action?: { label: string; run: () => void };
}
let toasts: T[] = [],
  tl = new Set<() => void>(),
  n = 0;
const push = () => tl.forEach((f) => f());
export function toast(text: string, o: { bad?: boolean; action?: T['action'] } = {}) {
  const t = { id: ++n, text, ...o };
  toasts = [...toasts.slice(-2), t];
  push();
  setTimeout(
    () => {
      toasts = toasts.filter((x) => x.id !== t.id);
      push();
    },
    o.bad ? 8000 : 4500,
  );
}
export const fail = (e: any) => toast(e instanceof Error ? e.message : 'Something went wrong.', { bad: true });
export function ToastHost({ inDialog }: { inDialog?: boolean }) {
  const [, r] = useState(0);
  useEffect(() => {
    const f = () => r((x) => x + 1);
    tl.add(f);
    // Messages move between the page and an open dialog, so both redraw when one opens or closes.
    if (inDialog) push();
    return () => {
      tl.delete(f);
      if (inDialog) setTimeout(push);
    };
  }, [inDialog]);
  if (!inDialog && document.querySelector('dialog[open]')) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast', t.bad && 'bad')}>
          {t.bad ? <AlertTriangle size={17} /> : <Check size={17} />}
          <span>{t.text}</span>
          {t.action && <button onClick={t.action.run}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  );
}
let ask: ((o: any) => void) | null = null;
export const confirm = (o: { title: string; body?: string; action: string; danger?: boolean }) =>
  new Promise<boolean>((ok) => ask!({ ...o, ok }));
export function ConfirmHost() {
  const [o, set] = useState<any>(null);
  ask = set;
  if (!o) return null;
  const end = (v: boolean) => {
    set(null);
    o.ok(v);
  };
  return (
    <Modal
      title={o.title}
      onClose={() => end(false)}
      foot={
        <>
          <Btn onClick={() => end(false)}>Keep</Btn>
          <Btn kind={o.danger ? 'danger' : 'primary'} onClick={() => end(true)}>
            {o.action}
          </Btn>
        </>
      }
    >
      <p className="muted">{o.body}</p>
    </Modal>
  );
}
/** Runs an async action with a busy flag; problems are shown to the person. */
export function useAction() {
  const [busy, set] = useState<string | null>(null);
  return {
    busy,
    run: async (key: string, f: () => Promise<any>, done?: string) => {
      set(key);
      try {
        const r = await f();
        if (done) toast(done);
        return r ?? true;
      } catch (e) {
        fail(e);
        return null;
      } finally {
        set(null);
      }
    },
  };
}

// ---- display
const MARK: Record<string, string> = {
  bluesky: 'Bs',
  mastodon: 'Ma',
  telegram: 'Tg',
  discord: 'Dc',
  youtube: 'Yt',
  instagram: 'Ig',
  facebook: 'Fb',
  threads: 'Th',
  tiktok: 'Tt',
  linkedin: 'in',
  x: 'X',
  pinterest: 'Pi',
  gbp: 'G',
  twitch: 'Tw',
};
export const pf = (id: string) => PLATFORMS.find((p) => p.id === id)!;
export const Mark = ({ p, size = 20 }: { p: string; size?: number }) => (
  <span
    className="mark"
    role="img"
    aria-label={pf(p)?.name ?? p}
    title={pf(p)?.name}
    style={{ background: pf(p)?.color, width: size, height: size, fontSize: size * 0.5 }}
  >
    {MARK[p]}
  </span>
);
export function Avatar({ src, name, size = 34 }: { src?: string | null; name: string; size?: number }) {
  const [bad, set] = useState(false);
  return src && !bad ? (
    <img className="avatar" src={src} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => set(true)} />
  ) : (
    <span className="avatar" aria-hidden style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
export const AccountAvatar = ({ a, size = 34 }: { a: { avatar_url?: string | null; name: string; platform: string }; size?: number }) => (
  <span className="acc">
    <Avatar src={a.avatar_url} name={a.name} size={size} />
    <Mark p={a.platform} size={Math.max(15, size * 0.45)} />
  </span>
);
const ST: Record<string, [string, ReactNode]> = {
  draft: ['', <CircleDashed size={13} />],
  ready: ['info', <Check size={13} />],
  scheduled: ['info', <Clock size={13} />],
  processing: ['warn', <Loader2 size={13} className="spin" />],
  publishing: ['warn', <Send size={13} />],
  published: ['good', <CheckCircle2 size={13} />],
  failed: ['bad', <AlertTriangle size={13} />],
  manual: ['warn', <Hand size={13} />],
  cancelled: ['', <Ban size={13} />],
  partial: ['warn', <Split size={13} />],
};
export const Status = ({ s }: { s: string }) => (
  <span className={cx('pill', ST[s]?.[0])}>
    {ST[s]?.[1]}
    {STATUS_LABEL[s] ?? s}
  </span>
);
export const Pill = ({ kind, icon, children }: { kind?: 'good' | 'warn' | 'bad' | 'info'; icon?: ReactNode; children: ReactNode }) => (
  <span className={cx('pill', kind)}>
    {icon}
    {children}
  </span>
);
export const Note = ({ kind, children }: { kind?: 'warn' | 'bad' | 'good'; children: ReactNode }) => (
  <div className={cx('note', kind)} role={kind === 'bad' ? 'alert' : undefined}>
    {kind === 'good' ? <CheckCircle2 size={17} /> : kind ? <AlertTriangle size={17} /> : <Info size={17} />}
    <div className="grow">{children}</div>
  </div>
);
export const Empty = ({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="empty">
    {icon}
    <h3>{title}</h3>
    {children && <p>{children}</p>}
    {action}
  </div>
);
export const Skel = ({ h = 120 }: { h?: number }) => <div className="skel" style={{ height: h }} role="status" aria-label="Loading" />;
export function Load({
  q,
  children,
  h,
}: {
  q: { data?: any; error?: ApiError; loading: boolean; reload: () => void };
  children: (d: any) => ReactNode;
  h?: number;
}) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error)
    return (
      <Note kind="bad">
        <div className="row between wrap">
          <span>{q.error.message}</span>
          <Btn small onClick={q.reload}>
            Try again
          </Btn>
        </div>
      </Note>
    );
  return <Skel h={h} />;
}
export const Head = ({ title, children, sub }: { title: string; children?: ReactNode; sub?: ReactNode }) => {
  useEffect(() => {
    document.title = title + ' · Thira';
  }, [title]);
  return (
    <header className="head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="row wrap">{children}</div>}
    </header>
  );
};
export const Panel = ({
  title,
  action,
  children,
  flush,
  className,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) => (
  <section className={cx('panel', flush && 'flush', className)}>
    {(title || action) && (
      <div className="panel-head">
        <h2>{title}</h2>
        {action}
      </div>
    )}
    {children}
  </section>
);
export function AccountPicker({
  accounts,
  value,
  onValue,
  disabled,
}: {
  accounts: any[];
  value: string[];
  onValue: (v: string[]) => void;
  disabled?: (a: any) => boolean;
}) {
  return (
    <div className="chips" role="group" aria-label="Accounts">
      {accounts.map((a) => {
        const on = value.includes(a.id);
        return (
          <button
            key={a.id}
            type="button"
            className="chip"
            aria-pressed={on}
            disabled={disabled?.(a)}
            onClick={() => onValue(on ? value.filter((x) => x !== a.id) : [...value, a.id])}
          >
            <Mark p={a.platform} />
            <span className="clip">{a.name}</span>
          </button>
        );
      })}
    </div>
  );
}
export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  return (
    <Btn
      small
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => toast('Copied'),
          () => toast('Copying is blocked by the browser. Select the text instead.', { bad: true }),
        )
      }
    >
      {label}
    </Btn>
  );
}
