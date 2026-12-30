import { useCallback, useEffect, useRef, useState } from 'react';
export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
  ) {
    super(message);
  }
}
let workspace = localStorage.getItem('thira.workspace') ?? '';
export const getWorkspace = () => workspace;
export function setWorkspace(id: string) {
  workspace = id;
  localStorage.setItem('thira.workspace', id);
  cache.clear();
}

export async function request(method: string, path: string, body?: any): Promise<Response> {
  let r: Response;
  try {
    r = await fetch('/api' + path, {
      method,
      credentials: 'same-origin',
      headers: {
        'x-thira': '1',
        'x-workspace': workspace,
        ...(body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer) ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : body instanceof Blob || body instanceof ArrayBuffer ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Thira could not be reached. Check your connection and try again.', 'offline', 0);
  }
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as any;
    if (r.status === 401 && e?.error?.code === 'unauthenticated') window.dispatchEvent(new Event('thira:signed-out'));
    throw new ApiError(e?.error?.message ?? 'Something went wrong. Try again.', e?.error?.code ?? 'error', r.status);
  }
  return r;
}
const send = async (m: string, p: string, b?: any) => (await request(m, p, b)).json() as Promise<any>;
export const api = {
  get: (p: string) => send('GET', p),
  post: (p: string, b?: any) => send('POST', p, b),
  put: (p: string, b?: any) => send('PUT', p, b),
  patch: (p: string, b?: any) => send('PATCH', p, b),
  del: (p: string, b?: any) => send('DELETE', p, b),
};

const cache = new Map<string, any>(),
  listeners = new Set<(prefix: string) => void>();
/** Refetch every mounted query whose path starts with one of the prefixes. */
export function refresh(...prefixes: string[]) {
  for (const p of prefixes) {
    for (const k of [...cache.keys()]) if (k.startsWith(p)) cache.delete(k);
    listeners.forEach((l) => l(p));
  }
}
export function useApi<T = any>(path: string | null, opts: { every?: number } = {}) {
  const [state, set] = useState<{ path: string | null; data?: T; error?: ApiError }>(() => ({
      path,
      data: path ? cache.get(path) : undefined,
    })),
    live = useRef(path);
  live.current = path;
  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api.get(path);
      cache.set(path, d);
      if (live.current === path) set({ path, data: d });
    } catch (e: any) {
      if (live.current === path) set((s) => ({ path, data: s.path === path ? s.data : undefined, error: e }));
    }
  }, [path]);
  useEffect(() => {
    if (path) set((s) => (s.path === path ? s : { path, data: cache.get(path) }));
    load();
  }, [load]);
  useEffect(() => {
    const l = (p: string) => {
      if (path?.startsWith(p)) load();
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, [path, load]);
  useEffect(() => {
    if (!opts.every) return;
    const t = setInterval(() => {
      if (!document.hidden) load();
    }, opts.every);
    return () => clearInterval(t);
  }, [load, opts.every]);
  const cur = state.path === path;
  return {
    data: cur ? state.data : undefined,
    error: cur ? state.error : undefined,
    loading: !!path && !(cur && (state.data !== undefined || state.error)),
    reload: load,
    setData: (d: T) => {
      if (path) cache.set(path, d);
      set({ path, data: d });
    },
  };
}
