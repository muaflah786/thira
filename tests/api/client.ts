// @ts-ignore plain JavaScript helper
import { boot } from '../server.mjs';
export async function start(n: number) {
  const port = 8800 + n,
    dport = 9800 + n,
    s = await boot({ port, dport, dir: 't' + n }),
    B = `http://127.0.0.1:${port}`,
    D = `http://127.0.0.1:${dport}`;
  class User {
    cookie = '';
    ws = '';
    constructor(public email: string) {}
    async raw(m: string, p: string, b?: any, h: Record<string, string> = {}) {
      const r = await fetch(B + p, {
        method: m,
        redirect: 'manual',
        headers: {
          'x-thira': '1',
          cookie: this.cookie,
          'x-workspace': this.ws,
          ...(b !== undefined && !(b instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}),
          ...h,
        },
        body: b === undefined ? undefined : b instanceof Uint8Array ? (b as any) : JSON.stringify(b),
      });
      const c = r.headers.get('set-cookie');
      if (c) this.cookie = c.split(';')[0];
      return r;
    }
    async call(m: string, p: string, b?: any) {
      const r = await this.raw(m, '/api' + p, b),
        t = await r.text();
      let j: any = t;
      try {
        j = JSON.parse(t);
      } catch {
        /* text */
      }
      return { status: r.status, body: j };
    }
    async ok(m: string, p: string, b?: any) {
      const r = await this.call(m, p, b);
      if (r.status !== 200)
        throw new Error(`${m} ${p} → ${r.status} ${JSON.stringify(r.body)}\n${r.status === 500 ? s.log().slice(-1800) : ''}`);
      return r.body;
    }
    async register(x: any = {}) {
      const r = await this.ok('POST', '/auth/register', {
        email: this.email,
        name: 'Tester',
        password: 'correct horse battery',
        timezone: 'Asia/Kolkata',
        ...x,
      });
      this.ws = r.workspaceId;
      return this;
    }
    async bluesky() {
      return this.ok('POST', '/accounts/connect', {
        platform: 'bluesky',
        fields: { identifier: 'tester.example', password: 'good-pass', service: D },
      });
    }
    async discord() {
      return this.ok('POST', '/accounts/connect', { platform: 'discord', fields: { url: 'https://discord.com/api/webhooks/123/abc' } });
    }
    /** The complete sign-in: developer app, redirect, callback. */
    async oauth(platform: string, extra: Record<string, string> = {}) {
      await this.ok('PUT', `/integrations/${platform}/app`, { clientId: 'cid', secret: 'sec', extra });
      const { url } = await this.ok('POST', `/oauth/${platform}/start`, {});
      const r = await this.raw('GET', `/api/oauth/callback?code=good&state=${new URL(url).searchParams.get('state')}`),
        to = r.headers.get('location') ?? '';
      if (!to.includes('connected=')) throw new Error(platform + ' did not connect: ' + decodeURIComponent(to));
      return (await this.ok('GET', '/accounts')).find((a: any) => a.platform === platform);
    }
    async post(accounts: any[], x: any = {}) {
      return this.ok('POST', '/posts', {
        body: 'Hello from the test',
        targets: accounts.map((a) => ({ accountId: a.id ?? a.accountId, options: a.options ?? {} })),
        ...x,
      });
    }
    async until(pid: string, st: string | string[], ms = 15000) {
      const e = Date.now() + ms,
        w = [st].flat();
      let p: any;
      while (Date.now() < e) {
        p = await this.ok('GET', '/posts/' + pid);
        if (w.includes(p.status)) return p;
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`Post stayed ${p.status}, wanted ${w}: ${JSON.stringify(p.targets)} ${JSON.stringify(p.log)}`);
    }
    async upload(bytes: Uint8Array, x: any = {}) {
      const i = await this.ok('POST', '/media', { name: 'a.jpg', mime: 'image/jpeg', size: bytes.length, width: 800, height: 800, ...x });
      if (i.duplicate) return i;
      for (let k = 0; k < i.chunks; k++) {
        const r = await this.raw('PUT', `/api/media/${i.id}/chunks/${k}`, bytes.slice(k * i.chunk, (k + 1) * i.chunk));
        if (!r.ok) throw new Error(await r.text());
      }
      return this.ok('POST', `/media/${i.id}/complete`);
    }
  }
  const dbl = async (): Promise<any> => (await fetch(D + '/__state')).json(),
    set = async (x: any) => {
      await fetch(D + '/__set', { method: 'POST', body: JSON.stringify(x) });
    },
    reset = async () => {
      await fetch(D + '/__reset');
    };
  const wait = async <T>(f: () => Promise<T | null | undefined | false>, ms = 15000): Promise<T> => {
    const e = Date.now() + ms;
    while (Date.now() < e) {
      const v = await f();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('Timed out waiting');
  };
  return {
    B,
    D,
    User,
    dbl,
    set,
    reset,
    wait,
    stop: s.stop,
    crash: s.crash,
    log: s.log,
    tick: () => fetch(`${B}/cdn-cgi/handler/scheduled`),
  };
}
export const jpeg = (n: number, seed = 1) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i += 97) b[i] = (i * seed) & 255;
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};
export const mp4 = (n: number, seed = 1) => {
  const b = jpeg(n, seed);
  b.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  return b;
};
