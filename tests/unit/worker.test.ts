import { describe, expect, it, vi } from 'vitest';
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));
import { b64u, hmac, open, safeUrl, seal, unb64u } from '../../worker/lib';
import { facets, rkey } from '../../worker/providers/open';
import { fill, parseFeed, test as cond } from '../../worker/automation';
import { interactions, pct } from '../../worker/analytics';
import { backoff } from '../../worker/engine';
const env: any = { MASTER_KEY: 'x'.repeat(40) };
describe('encryption', () => {
  it('round-trips and hides the value', async () => {
    const s = await seal(env, { token: 'secret' }, 'a');
    expect(s).not.toContain('secret');
    expect(await open(env, s, 'a')).toEqual({ token: 'secret' });
  });
  it('refuses a value moved to another owner, a changed value, or another key', async () => {
    const s = await seal(env, 1, 'a');
    await expect(open(env, s, 'b')).rejects.toThrow();
    const [i, c] = s.split('.'),
      b = unb64u(c);
    b[0] ^= 1;
    await expect(open(env, i + '.' + b64u(b), 'a')).rejects.toThrow();
    await expect(open({ MASTER_KEY: 'y'.repeat(40) } as any, s, 'a')).rejects.toThrow();
  });
  it('refuses to run with a weak key', async () => expect(hmac({ MASTER_KEY: 'short' } as any, 'x')).rejects.toThrow(/MASTER_KEY/));
});
describe('request forgery protection', () => {
  it.each([
    'http://example.com',
    'https://localhost',
    'https://127.0.0.1',
    'https://10.0.0.1',
    'https://[::1]',
    'https://2130706433',
    'https://metadata.google.internal',
    'https://a:b@example.com',
    'https://example.com:8080',
    'file:///etc/passwd',
    'https://printer.lan',
  ])('blocks %s', (u) => expect(() => safeUrl({} as any, u)).toThrow());
  it('allows public addresses', () => expect(safeUrl({} as any, 'https://example.com/x').hostname).toBe('example.com'));
});
describe('Bluesky text', () => {
  it('uses byte offsets for links and tags', async () => {
    const t = 'തിര https://example.com, #കടൽ @a.example',
      f = await facets(t, async () => 'did:x'),
      by = new TextEncoder().encode(t),
      cut = (x: any) => new TextDecoder().decode(by.slice(x.index.byteStart, x.index.byteEnd));
    expect(f.map(cut)).toEqual(['https://example.com', '#കടൽ', '@a.example']);
  });
  it('makes stable record keys', async () => {
    expect(await rkey('a')).toBe(await rkey('a'));
    expect(await rkey('a')).not.toBe(await rkey('b'));
    expect(await rkey('a')).toMatch(/^[2-7a-z]{13}$/);
  });
});
describe('automation helpers', () => {
  it('evaluates conditions', () => {
    expect(cond({ field: 'n', op: 'gte', value: '10' }, { n: 10 })).toBe(true);
    expect(cond({ field: 'n', op: 'gte', value: '10' }, {})).toBe(false);
    expect(cond({ field: 't', op: 'contains', value: 'SALE' }, { t: 'big sale' })).toBe(true);
    expect(cond({ field: 't', op: 'contains', value: '' }, { t: 'x' })).toBe(false);
  });
  it('fills templates', () => expect(fill('{title}: {missing}{url}', { title: 'T', url: 'U' })).toBe('T: U'));
  it('reads RSS and Atom', () => {
    expect(
      parseFeed(
        '<rss><channel><title>F</title><item><title><![CDATA[A & B]]></title><link>https://e.com/1</link><guid>1</guid></item></channel></rss>',
      ),
    ).toMatchObject({ title: 'F', items: [{ title: 'A & B', link: 'https://e.com/1', id: '1' }] });
    expect(
      parseFeed(
        '<feed><title>F</title><entry><title>Q &#8217;</title><link rel="alternate" href="https://e.com/2"/><id>2</id></entry></feed>',
      ).items[0],
    ).toMatchObject({ title: 'Q ’', link: 'https://e.com/2' });
    expect(parseFeed('<html>').items).toEqual([]);
  });
});
describe('numbers', () => {
  it('keeps unavailable separate from zero', () => {
    const z = { likes: null, comments: null, shares: null, saves: null };
    expect(interactions(z)).toBeNull();
    expect(interactions({ ...z, likes: 0 })).toBe(0);
    expect(pct(5, 0)).toBeNull();
    expect(pct(15, 10)).toBe(50);
  });
  it('backs off with growing delays', () => {
    const d = [1, 2, 3, 4, 5].map((n) => backoff(n, 0.5));
    expect(d).toEqual([...d].sort((a, b) => a - b));
    expect(d[0]).toBe(60000);
  });
});
