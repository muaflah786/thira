// Deploys Thira to your own Cloudflare account on the free plan. Safe to run again: it updates an existing installation.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const NAME = process.env.THIRA_NAME || 'thira';
const CONFIG = 'wrangler.deploy.jsonc'; // generated and ignored by git
const SECRETS = '.deploy-secrets.tmp.json'; // removed as soon as the upload ends
const SETUP = 'SETUP_CODE.txt'; // ignored by git
const cli = 'node_modules/wrangler/bin/wrangler.js';

function wrangler(args, { quiet = false, optional = false } = {}) {
  const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', stdio: ['inherit', 'pipe', quiet ? 'pipe' : 'inherit'] });
  if (!quiet) process.stdout.write(r.stdout ?? '');
  if (r.status !== 0 && !optional) {
    console.error(r.stderr || r.stdout || 'wrangler failed');
    throw new Error(`"wrangler ${args.slice(0, 3).join(' ')}" failed.`);
  }
  return r;
}
const step = (t) => console.log(`\n> ${t}`);

if (!existsSync(cli)) throw new Error('Run "npm ci" first.');
step('Checking the Cloudflare sign-in');
const who = wrangler(['whoami', '--json'], { quiet: true, optional: true });
if (who.status !== 0) {
  console.error('Not signed in. Run "npx wrangler login", allow access in the browser, then run this again.');
  process.exit(1);
}

step('Finding or creating the database');
const list = () => JSON.parse(wrangler(['d1', 'list', '--json'], { quiet: true }).stdout);
let db = list().find((d) => d.name === NAME);
if (!db) {
  wrangler(['d1', 'create', NAME], { quiet: true });
  db = list().find((d) => d.name === NAME);
}
if (!db) throw new Error('The database could not be created.');
const config = readFileSync('wrangler.jsonc', 'utf8')
  .replace('REPLACED_BY_DEPLOY_SCRIPT', db.uuid)
  .replace('"name": "thira"', `"name": "${NAME}"`)
  .replace('"database_name": "thira"', `"database_name": "${NAME}"`);
writeFileSync(CONFIG, config);

step('Building the app');
const build = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { stdio: 'inherit' });
if (build.status !== 0) throw new Error('The build failed.');

step('Updating the database');
wrangler(['d1', 'migrations', 'apply', NAME, '--remote', '-c', CONFIG]);

step('Deploying');
const existing = wrangler(['secret', 'list', '--format', 'json', '-c', CONFIG], { quiet: true, optional: true });
const missing = /10007|not found|does not exist/i.test((existing.stderr ?? '') + (existing.stdout ?? ''));
if (existing.status !== 0 && !missing)
  throw new Error('The existing secrets could not be checked, so nothing was deployed.\n' + existing.stderr);
const names = existing.status === 0 ? JSON.parse(existing.stdout).map((x) => x.name) : [];
// MASTER_KEY encrypts the stored tokens. Replacing it would lock every connected account out, so it is only ever created once.
const secrets = {};
if (!names.includes('MASTER_KEY')) secrets.MASTER_KEY = randomBytes(32).toString('base64');
if (!names.includes('SETUP_CODE')) secrets.SETUP_CODE = randomBytes(12).toString('base64url');
const args = ['deploy', '-c', CONFIG];
let out;
try {
  if (Object.keys(secrets).length) {
    writeFileSync(SECRETS, JSON.stringify(secrets), { mode: 0o600 });
    args.push('--secrets-file', SECRETS);
  }
  if (secrets.SETUP_CODE) writeFileSync(SETUP, secrets.SETUP_CODE + '\n', { mode: 0o600 });
  out = wrangler(args).stdout;
} finally {
  rmSync(SECRETS, { force: true });
}

const url = /https:\/\/[\w.-]+\.workers\.dev/.exec(out)?.[0];
if (url) {
  step('Checking the live address');
  for (let i = 0; i < 12; i++) {
    const r = await fetch(url + '/api/health').catch(() => null);
    if (r?.ok) {
      console.log(JSON.stringify(await r.json()));
      break;
    }
    if (i === 11) console.warn('The address does not answer yet. New addresses can take a few minutes.');
    else await new Promise((s) => setTimeout(s, 5000));
  }
  console.log(`\nThira is at ${url}`);
}
if (secrets.SETUP_CODE) console.log(`The setup code for creating the first account is in ${SETUP}. Keep it private.`);
