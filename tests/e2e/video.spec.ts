import { readFileSync } from 'node:fs';
import { expect, Page, test } from '@playwright/test';
// tests/fixtures/clip.mp4 is a generated test pattern with a tone: 4 seconds, 640×360.
test.describe.configure({ mode: 'serial' });
let page: Page, ws: string;
const problems: string[] = [];
test.beforeAll(async ({ browser }) => {
  const c = await browser.newContext();
  page = await c.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  const r = await page.request.post('/api/auth/register', {
    headers: { 'x-thira': '1' },
    data: { email: 'video@example.com', name: 'Vid', password: 'correct horse battery', timezone: 'Asia/Kolkata' },
  });
  expect(r.ok()).toBe(true);
  ws = (await r.json()).workspaceId;
  await page.goto('/media');
  await page.locator('input[type=file]').first().setInputFiles('tests/fixtures/clip.mp4');
  await expect(page.getByRole('button', { name: 'Open clip.mp4' })).toBeVisible({ timeout: 20_000 });
});
test.afterAll(() => page?.context().close());
test.afterEach(() => expect(problems.splice(0), 'browser errors').toEqual([]));

const library = async (): Promise<any[]> => {
  const r = await page.request.get('/api/media', { headers: { 'x-thira': '1', 'x-workspace': ws } });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()).items;
};
const edit = async (name: string) => {
  await page.getByRole('button', { name: 'Open ' + name }).click();
  await page.getByRole('button', { name: /^Edit/ }).click();
  const d = page.getByRole('dialog', { name: 'Edit video' });
  await expect(d).toBeVisible();
  return d;
};
/** What a real player reports about a stored file. */
const measure = (id: string) =>
  page.evaluate(async (src) => {
    const v = document.createElement('video');
    v.src = src;
    await new Promise((y, n) => {
      v.onloadeddata = y;
      v.onerror = () => n(new Error('The result does not play'));
    });
    return { w: v.videoWidth, h: v.videoHeight, s: v.duration };
  }, `/m/${id}`);

test('trims, reshapes and speeds up a video, and saves a playable copy', async () => {
  test.setTimeout(120_000);
  const before = await library();
  expect(before[0].duration).toBeCloseTo(4, 0);
  const d = await edit('clip.mp4');
  await d.getByLabel(/^Start/).fill('1');
  await d.getByLabel(/^End/).fill('3');
  await d.getByLabel('Shape').selectOption({ index: 1 });
  await d.getByLabel('Speed').selectOption('2');
  await d.getByLabel('Remove the sound').check();
  await d.getByRole('button', { name: 'Save as a new video' }).click();
  await expect(page.getByText(/Saved a new copy/)).toBeVisible({ timeout: 100_000 });
  const made = (await library()).find((m) => !before.some((b) => b.id === m.id));
  const x = await measure(made.id);
  expect(x.s).toBeGreaterThan(0.8);
  expect(x.s).toBeLessThan(1.3);
  expect(x.w).toBeLessThan(640);
  expect(x.w % 2).toBe(0);
});
test('saves a frame and the sound track', async () => {
  await page.goto('/media');
  const d = await edit('clip.mp4');
  await d.getByRole('button', { name: 'Save this frame' }).click();
  await expect(page.getByText('Frame saved to the library')).toBeVisible();
  expect((await library()).some((m) => m.kind === 'image' && m.width === 640 && m.height === 360)).toBe(true);
  const wait = page.waitForEvent('download', { timeout: 50_000 });
  await d.getByRole('button', { name: 'Download the sound' }).click();
  const f = readFileSync((await (await wait).path())!);
  expect(f.subarray(4, 8).toString()).toBe('ftyp');
  expect(f.length).toBeGreaterThan(5000);
});
