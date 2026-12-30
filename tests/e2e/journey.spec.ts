import AxeBuilder from '@axe-core/playwright';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { Browser, BrowserContext, expect, Page, test } from '@playwright/test';

const D = 'http://127.0.0.1:9850',
  PASS = 'correct horse battery',
  shot = (p: Page, name: string) => p.screenshot({ path: `docs/screenshots/${name}.png` });
/** A valid picture made here: hills in the rain, so the screenshots show something. */
const PNG = (() => {
  const w = 900,
    h = 700,
    raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const far = 330 + 60 * Math.sin(x / 130) + 25 * Math.sin(x / 41),
        near = 470 + 70 * Math.sin(x / 190 + 2) + 18 * Math.sin(x / 33),
        rain = (x * 3 + y) % 97 < 2 && y % 37 < 22,
        c = y > near ? [22, 74, 58] : y > far ? [74, 128, 112] : [196 - y / 6, 214 - y / 9, 210 - y / 12];
      for (let k = 0; k < 3; k++) raw[y * (w * 3 + 1) + 1 + x * 3 + k] = Math.min(255, c[k] + (rain ? 34 : 0));
    }
  const chunk = (t: string, d: Buffer) => {
      const l = Buffer.alloc(4),
        c = Buffer.alloc(4),
        b = Buffer.concat([Buffer.from(t), d]);
      l.writeUInt32BE(d.length);
      c.writeUInt32BE(crc32(b));
      return Buffer.concat([l, b, c]);
    },
    head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
})();
let ctx: BrowserContext, page: Page;
const problems: string[] = [];
const watch = (p: Page, who: string) => {
  p.on('pageerror', (e) => problems.push(`${who}: ${e.message}`));
  p.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`${who} console: ${m.text()}`);
  });
  p.on('response', (r) => {
    if (r.status() === 500) problems.push(`${who}: ${r.status()} ${r.url()}`);
  });
};
const set = (x: any) => fetch(D + '/__set', { method: 'POST', body: JSON.stringify(x) }),
  state = async (): Promise<any> => (await fetch(D + '/__state')).json();
const nav = async (name: string) => {
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: new RegExp('^' + name) })
    .click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
};
const signUp = async (b: Browser, email: string, name: string, path = '/') => {
  const c = await b.newContext(),
    p = await c.newPage();
  watch(p, name);
  await p.goto(path);
  if (path === '/') await p.getByRole('button', { name: 'Create an account' }).click();
  await p.getByLabel('Your name').fill(name);
  if (path === '/') await p.getByLabel('Email').fill(email);
  await p.getByLabel('Password').fill(PASS);
  await p.getByRole('button', { name: 'Create account', exact: true }).click();
  return { c, p };
};
const AUTH = join(tmpdir(), 'thira-e2e-auth.json');
// After a failure Playwright starts a new worker. The saved sign-in lets the later tests still run.
test.beforeAll(async ({ browser }) => {
  if (existsSync(AUTH)) {
    ctx = await browser.newContext({ storageState: AUTH, viewport: { width: 1360, height: 860 } });
    page = await ctx.newPage();
    watch(page, 'Asha');
    await page.goto('/');
  }
});
test.afterEach(() => {
  const l = problems.splice(0);
  expect(l, 'browser errors').toEqual([]);
});

test('sign up, then connect Bluesky and Discord with real error messages', async ({ browser }) => {
  ({ c: ctx, p: page } = await signUp(browser, 'owner@example.com', 'Asha'));
  await expect(page.getByRole('heading', { name: 'Integrations' })).toBeVisible();
  const card = page.locator('section section', { hasText: 'Works immediately with an app password' });
  await card.getByRole('button', { name: 'Connect' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Handle').fill('tester.example');
  await dlg.getByLabel('App password').fill('wrong');
  await dlg.getByLabel('Server').fill(D);
  await dlg.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dlg.getByRole('alert')).toBeVisible();
  await dlg.getByLabel('App password').fill('good-pass');
  await dlg.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText('Test Profile').first()).toBeVisible();
  await page
    .locator('section section', { hasText: 'Works immediately with a channel webhook' })
    .getByRole('button', { name: 'Connect' })
    .click();
  await dlg.getByLabel('Webhook address').fill('https://discord.com/api/webhooks/123/abc');
  await dlg.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dlg).toBeHidden();
  await page.getByRole('button', { name: 'Test', exact: true }).first().click();
  await expect(dlg.getByText('Connection test')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  await shot(page, 'integrations');
  await ctx.storageState({ path: AUTH });
});

test('write, autosave, reload, adapt per account, and publish for real', async () => {
  await page.getByRole('link', { name: 'New post' }).first().click();
  const text = page.getByLabel('Post text');
  await text.fill('Monsoon treks open on Saturday. Bring a raincoat! #Wayanad');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/compose\/post_/);
  await expect(text).toHaveValue(/raincoat/);
  await page
    .getByRole('group', { name: 'Accounts' })
    .getByRole('button', { name: /Test Profile/ })
    .click();
  await page.getByRole('group', { name: 'Accounts' }).getByRole('button', { name: /Hook/ }).click();
  await page.getByRole('tab', { name: /Hook/ }).click();
  await page.getByLabel('Text for Hook').fill('Trekkers: Saturday is on!');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Post text')).toHaveValue(/raincoat/);
  await page.getByRole('tab', { name: /Hook/ }).click();
  await expect(page.getByLabel('Text for Hook')).toHaveValue('Trekkers: Saturday is on!');
  await page.getByRole('tab', { name: 'All accounts' }).click();
  await page.getByLabel('Post text').fill('x'.repeat(301));
  await expect(page.getByText(/over the 300 limit/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish now' })).toBeDisabled();
  await page.getByLabel('Post text').fill('Monsoon treks open on Saturday. Bring a raincoat! #Wayanad');
  await page.getByRole('button', { name: 'Media', exact: true }).click();
  const dlg = page.getByRole('dialog');
  await dlg.locator('input[type=file]').first().setInputFiles({ name: 'trek.png', mimeType: 'image/png', buffer: PNG });
  await expect(dlg.getByRole('button', { name: 'trek.png' })).toHaveAttribute('aria-pressed', 'true');
  await dlg.getByRole('button', { name: 'Add 1' }).click();
  await expect(dlg).toBeHidden();
  await page.getByLabel(/Describe trek.png/).fill('Hills in the rain');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await shot(page, 'composer');
  await page.getByRole('button', { name: 'Publish now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
  await expect(page.getByRole('link', { name: 'View post' }).first()).toBeVisible({ timeout: 20000 });
  await expect(page.locator('header .pill', { hasText: 'Published' }).first()).toBeVisible();
  const s = await state();
  expect(Object.values<any>(s.records).at(-1).record.text).toContain('raincoat');
  expect(Object.values<any>(s.records).at(-1).record.embed.images[0].alt).toBe('Hills in the rain');
  expect(JSON.parse(s.discord.at(-1)).content).toBe('Trekkers: Saturday is on!');
  await expect(page.getByText('can no longer be edited')).toBeVisible();
});

test('a rejected post shows the reason and can be retried', async () => {
  await set({ fail: { '/discord/': { status: 400, times: 1, body: { message: 'Message was blocked' } } } });
  await page.goto('/compose');
  await page.getByLabel('Post text').fill('This one fails first');
  await page.getByRole('group', { name: 'Accounts' }).getByRole('button', { name: /Hook/ }).click();
  await page.getByRole('button', { name: 'Publish now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
  await expect(page.getByText(/Message was blocked/).first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('Published', { exact: true })).toHaveCount(0);
  await nav('Publish');
  await expect(page.getByText('This one fails first')).toBeVisible();
  await expect(page.getByText(/Message was blocked/).first()).toBeVisible();
  await shot(page, 'publish');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('Nothing needs you')).toBeVisible({ timeout: 20000 });
  expect((await state()).discord.at(-1)).toContain('This one fails first');
});

test('schedule, see it in every planner view, move it by dragging', async () => {
  for (const [t, h] of [
    ['Behind the scenes: packing the jeep', 30],
    ['Five leeches facts nobody asked for', 54],
    ['Guest photo of the week', 78],
  ] as const) {
    await page.goto('/compose');
    await page.getByLabel('Post text').fill(t);
    await page
      .getByRole('group', { name: 'Accounts' })
      .getByRole('button', { name: /Test Profile/ })
      .click();
    await page.getByRole('button', { name: 'Schedule' }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Date and time').fill(new Date(Date.now() + h * 36e5 + 5.5 * 36e5).toISOString().slice(0, 16));
    await d.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(d).toBeHidden();
    await expect(page.locator('header .pill', { hasText: 'Scheduled' }).first()).toBeVisible();
  }
  await nav('Planner');
  const views = page.getByRole('group', { name: 'View' });
  await views.getByRole('button', { name: 'List' }).click();
  await expect(page.getByText('packing the jeep').first()).toBeVisible();
  await views.getByRole('button', { name: 'Week' }).click();
  await shot(page, 'planner-week');
  await views.getByRole('button', { name: 'Month' }).click();
  const target = new Date(Date.now() + 5.5 * 36e5 + 5 * 864e5).toISOString().slice(0, 10);
  if (target.slice(0, 7) !== new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 7))
    await page.getByRole('button', { name: 'Later' }).click();
  const ev = page.locator('.ev', { hasText: 'Guest photo' }),
    label = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(
      new Date(target),
    ),
    cell = page.locator('.cell', { has: page.getByRole('button', { name: 'New post on ' + label }) });
  await expect(ev).toBeVisible();
  await ev.dragTo(cell);
  await expect(page.getByText(/^Moved to/)).toBeVisible();
  await expect(cell.locator('.ev', { hasText: 'Guest photo' })).toBeVisible();
  await shot(page, 'planner');
  await cell.locator('.ev', { hasText: 'Guest photo' }).click();
  await expect(page.getByRole('dialog').getByText('Guest photo of the week')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('import from CSV, search, and change posts in bulk', async () => {
  await nav('Content');
  await page.getByRole('button', { name: 'Import CSV' }).click();
  const d = page.getByRole('dialog');
  await d.getByLabel('CSV file').setInputFiles({
    name: 'p.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('text,date,time,accounts,title\n"From a, file",2030-01-05,09:00,bluesky,One\nSecond,,,nowhere,Two\n'),
  });
  await d.getByRole('button', { name: /Import 2/ }).click();
  await expect(d.getByText(/1 of 2 rows/)).toBeVisible();
  await expect(d.getByText(/Row 2/)).toBeVisible();
  await d.getByRole('button', { name: 'Done' }).click();
  await page.getByLabel('Search posts').fill('From a, file');
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.getByLabel('Select post').check();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Nothing matches')).toBeVisible();
  await page.getByLabel('Search posts').fill('');
  await expect(page.getByText('packing the jeep')).toBeVisible();
  await shot(page, 'content');
});

test('analytics, competitors and reports use collected data', async () => {
  await nav('Integrations');
  await page.getByRole('button', { name: 'More for Test Profile' }).click();
  await page.getByRole('button', { name: 'Update figures now' }).click();
  await expect(page.getByText('Updating the figures')).toBeVisible();
  await expect
    .poll(
      async () =>
        page.evaluate(
          async () =>
            (
              (await (
                await fetch('/api/analytics', { headers: { 'x-workspace': localStorage.getItem('thira.workspace')! } })
              ).json()) as any
            ).totals.interactions.value,
        ),
      { timeout: 20000 },
    )
    .toBeGreaterThan(0);
  await nav('Analytics');
  await expect(page.locator('.kpi', { hasText: 'Followers' }).getByText('120')).toBeVisible();
  await expect(page.locator('.kpi', { hasText: 'Reach' }).getByText('Not available')).toBeVisible();
  await shot(page, 'analytics');
  await page.getByRole('tab', { name: 'Posts' }).click();
  await expect(page.getByText(/raincoat/).first()).toBeVisible();
  await page.getByRole('tab', { name: 'Accounts' }).click();
  await page.getByRole('tab', { name: 'Best times' }).click();
  await expect(page.getByText('Not enough posts yet')).toBeVisible();
  await nav('Competitors');
  await page.getByRole('button', { name: 'Track an account' }).first().click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Account' }).fill('rival.example');
  await page.getByRole('dialog').getByRole('button', { name: 'Track' }).click();
  await expect(page.locator('tbody tr').filter({ hasNotText: '(you)' }).getByText('120')).toBeVisible({ timeout: 25000 });
  await shot(page, 'competitors');
  await nav('Reports');
  await page.getByRole('button', { name: 'New report' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('മാസ റിപ്പോർട്ട് December');
  await page.getByRole('dialog').getByRole('button', { name: 'Create report' }).click();
  await expect(page.getByRole('heading', { name: /December/ })).toBeVisible();
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF' }).click()]);
  await pdf.saveAs('test-results/report.pdf');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV' }).click()]);
  await csv.saveAs('test-results/report.csv');
  await shot(page, 'report');
});

test('AI: set up a provider, write, ask, and run agents that wait for approval', async () => {
  await nav('Settings');
  await page.getByRole('tab', { name: 'AI' }).click();
  await page.getByLabel('Model').fill('test-model');
  await page.getByLabel('Service address').fill(D + '/ai');
  await page.getByLabel(/^API key/).fill('k');
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('The model answered')).toBeVisible();
  await page.waitForTimeout(1500); // the result must stay after the settings reload
  await expect(page.getByText('The model answered')).toBeVisible();
  await nav('AI Studio');
  await page.getByLabel('Your question').fill('How are we doing?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Based on the facts.')).toBeVisible();
  await shot(page, 'ai-assistant');
  await page.getByRole('tab', { name: 'Writing tools' }).click();
  await page.locator('textarea').fill('rain');
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await expect(page.getByText('Three', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Agents' }).click();
  await page.getByLabel('Goal').fill('Three posts about coffee');
  await page
    .getByRole('group', { name: 'Accounts' })
    .getByRole('button', { name: /Test Profile/ })
    .click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText('Waiting for you')).toBeVisible({ timeout: 40000 });
  await shot(page, 'agents');
  await page.getByRole('button', { name: 'Approve and schedule' }).click();
  await expect(page.getByText(/3 of 3 drafts scheduled/)).toBeVisible({ timeout: 20000 });
});

test('automation: build one in the visual editor and see it run', async () => {
  await nav('Automation');
  await page.getByRole('button', { name: 'New automation' }).click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Name', { exact: true }).fill('Celebrate posts');
  await d.getByRole('button', { name: 'Add a condition' }).click();
  await d.getByLabel('Value').selectOption('platform');
  await d.getByLabel('Compare with').selectOption('discord');
  await d.getByLabel('Title').fill('Live: {text}');
  await shot(page, 'automation');
  await d.getByRole('button', { name: 'Save and switch on' }).click();
  await expect(d).toBeHidden();
  await expect(page.getByRole('switch', { name: /Celebrate/ })).toBeChecked();
  await page.goto('/compose');
  await page.getByLabel('Post text').fill('Trigger me');
  await page.getByRole('group', { name: 'Accounts' }).getByRole('button', { name: /Hook/ }).click();
  await page.getByRole('button', { name: 'Publish now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
  await expect(
    page
      .getByRole('link', { name: 'View post' })
      .or(page.locator('header .pill', { hasText: 'Published' }))
      .first(),
  ).toBeVisible({ timeout: 20000 });
  await nav('Automation');
  await expect(page.getByRole('button', { name: '1 run' })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: '1 run' }).click();
  await expect(d.getByText('Finished')).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByText('Live: Trigger me')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('inbox: read a comment, reply, note, finish', async () => {
  const uri = Object.keys((await state()).records)[0];
  await set({
    notifications: [
      {
        uri: 'at://did:plc:fan/app.bsky.feed.post/1',
        cid: 'c9',
        author: { did: 'did:plc:fan', handle: 'fan.example', displayName: 'Rainy Fan' },
        reason: 'reply',
        reasonSubject: uri,
        record: {
          text: 'Is there parking at the gate?',
          createdAt: new Date().toISOString(),
          reply: { root: { uri, cid: 'x' }, parent: { uri, cid: 'x' } },
        },
        indexedAt: new Date().toISOString(),
        isRead: false,
      },
    ],
  });
  await nav('Integrations');
  await page.getByRole('button', { name: 'More for Test Profile' }).click();
  await page.getByRole('button', { name: 'Update figures now' }).click();
  await nav('Inbox');
  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Rainy Fan')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 25000 });
  await page.getByText('Rainy Fan').click();
  await page.getByLabel('Your reply').fill('Yes, free parking until 6.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.msg.out', { hasText: 'free parking' })).toBeVisible();
  expect(Object.values<any>((await state()).records).some((r) => r.record.text === 'Yes, free parking until 6.' && r.record.reply)).toBe(
    true,
  );
  await page.getByRole('button', { name: 'Team note' }).click();
  await page.locator('textarea[aria-label="Team note"]').fill('Check the hours');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.note-msg', { hasText: 'Check the hours' })).toBeVisible();
  await shot(page, 'inbox');
  await page.getByRole('button', { name: 'Done', exact: true }).last().click();
  await expect(page.getByText('All caught up')).toBeVisible();
});

test('link page and tracked link work for visitors', async ({ browser }) => {
  await nav('Link in bio');
  await page.getByRole('button', { name: 'Create a page' }).click();
  await page.getByLabel('Address', { exact: true }).first().fill('monsoon');
  await page.getByRole('button', { name: 'Add a link' }).click();
  await page.getByLabel('Text', { exact: true }).fill('Book a trek');
  await page.locator('.list input[type=url]').fill('https://example.com/book');
  await page.getByRole('button', { name: 'Publish page' }).click();
  await expect(page.getByText('The page is live')).toBeVisible();
  await shot(page, 'link-in-bio');
  const v = await (await browser.newContext()).newPage();
  await v.goto('/b/monsoon');
  await expect(v.getByRole('link', { name: 'Book a trek' })).toBeVisible();
  await v.context().close();
  await page.getByRole('tab', { name: 'Tracked links' }).click();
  await page.getByRole('button', { name: 'New link' }).click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Address').fill('https://example.com/x');
  await d.getByLabel('Short name').fill('trek');
  await d.getByText('Add UTM tags').click();
  await d.getByLabel('Source').fill('bluesky');
  await d.getByRole('button', { name: 'Create link' }).click();
  await expect(d).toBeHidden();
  const r = await page.request.get('/l/trek', { maxRedirects: 0 });
  expect(r.headers().location).toBe('https://example.com/x?utm_source=bluesky&utm_medium=social');
});

test('a contributor needs approval and cannot reach settings', async ({ browser }) => {
  await nav('Settings');
  await page.getByRole('tab', { name: 'Workspace', exact: true }).click();
  await page.getByText('must be approved').click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();
  await nav('Team');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Email').fill('writer@example.com');
  await d.getByLabel('Role').selectOption({ label: 'Contributor' });
  await d.getByRole('button', { name: 'Create invitation' }).click();
  const link = await d.locator('code').innerText();
  await d.getByRole('button', { name: 'Done' }).click();
  const { c, p } = await signUp(browser, 'writer@example.com', 'Binu', new URL(link).pathname);
  await expect(p.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await p.goto('/compose');
  await p.getByLabel('Post text').fill('Please check this');
  await p.getByRole('group', { name: 'Accounts' }).getByRole('button', { name: /Hook/ }).click();
  await expect(p.getByRole('button', { name: 'Publish now' })).toHaveCount(0);
  await p.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(p.getByText('Waiting for approval').first()).toBeVisible();
  const url = p.url();
  await page.goto(url);
  await page.getByLabel('Note to the author').fill('Looks good');
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.locator('header').getByText('Approved')).toBeVisible();
  await p.goto('/settings');
  await expect(p.getByRole('tab', { name: 'Workspace', exact: true })).toHaveCount(0);
  await c.close();
});

const PAGES: [string, string][] = [
  ['/', 'Overview'],
  ['/planner', 'Planner'],
  ['/content', 'Content'],
  ['/media', 'Media library'],
  ['/publish', 'Publish'],
  ['/analytics', 'Analytics'],
  ['/competitors', 'Competitors'],
  ['/inbox', 'Inbox'],
  ['/ai', 'AI Studio'],
  ['/automation', 'Automation'],
  ['/reports', 'Reports'],
  ['/link-in-bio', 'Link in bio'],
  ['/integrations', 'Integrations'],
  ['/team', 'Team'],
  ['/settings', 'Settings'],
  ['/compose', 'New post'],
];
for (const scheme of ['light', 'dark'] as const)
  test(`every section passes the accessibility scan in ${scheme} colours`, async () => {
    test.setTimeout(150_000);
    await page.goto('/');
    await page.evaluate((s) => localStorage.setItem('thira.theme', s), scheme);
    const bad: string[] = [];
    for (const [u, h] of PAGES) {
      await page.goto(u);
      await expect(page.getByRole('heading', { name: h, level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle').catch(() => {});
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      for (const v of r.violations)
        bad.push(
          `${u} ${v.id}: ${v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(' ') + (v.id === 'color-contrast' ? ' ' + (n.any[0]?.data as any)?.contrastRatio : ''))
            .join(' | ')}`,
        );
      if (u === '/') await shot(page, 'overview' + (scheme === 'dark' ? '-dark' : ''));
      if (u === '/media' && scheme === 'light') await shot(page, 'media');
    }
    expect(bad).toEqual([]);
  });
test('every section fits a phone without sideways scrolling', async () => {
  test.setTimeout(100_000);
  await page.evaluate(() => localStorage.setItem('thira.theme', 'light'));
  await page.setViewportSize({ width: 390, height: 844 });
  const wide: string[] = [];
  for (const [u, h] of PAGES) {
    await page.goto(u);
    await expect(page.getByRole('heading', { name: h, level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle').catch(() => {});
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    if (w > 391) wide.push(`${u} ${w}`);
    if (['/', '/planner', '/compose', '/analytics', '/integrations'].includes(u))
      await page.screenshot({ path: `test-results/phone${u.replace('/', '-')}.png` });
    if (u === '/') await shot(page, 'phone-overview');
  }
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Team' }).click();
  await expect(page.getByRole('heading', { name: 'Team' })).toBeVisible();
  expect(wide).toEqual([]);
  await page.setViewportSize({ width: 1360, height: 860 });
});
test('sign out and sign in again', async () => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Your account' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await shot(page, 'sign-in');
  await page.getByLabel('Email').fill('owner@example.com');
  await page.getByLabel('Password').fill('nope');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Password').fill(PASS);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await ctx.close();
});
