import { DurableObject } from 'cloudflare:workers';
import type { Env } from './lib';
export const CHUNK = 1_048_576; // 1 MiB per row
/** One Durable Object per file: a SQLite table of 1 MiB chunks, streamed on read. */
export class MediaStore extends DurableObject<Env> {
  sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec('CREATE TABLE IF NOT EXISTS chunks(n INTEGER PRIMARY KEY, data BLOB NOT NULL)');
  }
  async fetch(req: Request): Promise<Response> {
    const u = new URL(req.url);
    if (req.method === 'PUT') {
      const n = Number(u.searchParams.get('n')),
        buf = await req.arrayBuffer();
      if (!Number.isInteger(n) || n < 0 || buf.byteLength > CHUNK || !buf.byteLength) return new Response('bad chunk', { status: 400 });
      this.sql.exec('INSERT OR REPLACE INTO chunks(n,data) VALUES(?,?)', n, buf);
      return Response.json({ ok: true });
    }
    if (req.method === 'DELETE') {
      await this.ctx.storage.deleteAll();
      return Response.json({ ok: true });
    }
    if (u.pathname === '/status') {
      const rows = this.sql.exec('SELECT n, length(data) len FROM chunks ORDER BY n').toArray() as any[];
      return Response.json({ size: rows.reduce((a, r) => a + r.len, 0), chunks: rows.map((r) => r.n) });
    }
    const start = Number(u.searchParams.get('start') || 0),
      end = Number(u.searchParams.get('end')); // inclusive
    let n = Math.floor(start / CHUNK);
    const last = Math.floor(end / CHUNK),
      sql = this.sql;
    const body = new ReadableStream({
      pull(c) {
        if (n > last) {
          c.close();
          return;
        }
        const row = sql.exec('SELECT data FROM chunks WHERE n=?', n).toArray()[0] as any;
        if (!row) {
          c.error(new Error('missing chunk ' + n));
          return;
        }
        const d = new Uint8Array(row.data as ArrayBuffer);
        c.enqueue(d.subarray(n === Math.floor(start / CHUNK) ? start % CHUNK : 0, n === last ? (end % CHUNK) + 1 : CHUNK));
        n++;
      },
    });
    return new Response(body);
  }
}
const stub = (env: Env, mid: string) => env.MEDIA.get(env.MEDIA.idFromName(mid));
export const putChunk = (env: Env, mid: string, n: number, body: ArrayBuffer) =>
  stub(env, mid).fetch(`https://m/?n=${n}`, { method: 'PUT', body });
export const mediaStatus = async (env: Env, mid: string): Promise<{ size: number; chunks: number[] }> =>
  (await stub(env, mid).fetch('https://m/status')).json();
export const deleteMedia = (env: Env, mid: string) => stub(env, mid).fetch('https://m/', { method: 'DELETE' });
export const readMedia = async (env: Env, mid: string, start: number, end: number): Promise<ReadableStream> =>
  (await stub(env, mid).fetch(`https://m/?start=${start}&end=${end}`)).body!;
