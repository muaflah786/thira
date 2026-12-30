// Starts a fresh database, the real Worker runtime and the platform double.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDouble } from './double.mjs';
export async function boot({ port, dport, dir: name }) {
  const dir = join(tmpdir(), 'thira-' + name); // short path: Windows limits full paths to 260 characters
  rmSync(dir, { recursive: true, force: true });
  if (!existsSync('dist')) {
    mkdirSync('dist');
    writeFileSync('dist/index.html', '<!doctype html>');
  }
  const w = 'node_modules/wrangler/bin/wrangler.js',
    D = `http://127.0.0.1:${dport}`,
    env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };
  execFileSync(process.execPath, [w, 'd1', 'migrations', 'apply', 'thira', '--local', '-c', 'wrangler.dev.jsonc', '--persist-to', dir], {
    env,
    stdio: 'pipe',
  });
  const dbl = await startDouble(dport),
    bases = {
      'https://oauth2.googleapis.com/token': D + '/gtoken',
      'https://www.googleapis.com': D + '/gapi',
      'https://graph.facebook.com': D + '/graph',
      'https://discord.com': D + '/discord',
      'https://en.wikipedia.org': D,
      'https://public.api.bsky.app': D,
    };
  const p = spawn(
    process.execPath,
    [
      w,
      'dev',
      '-c',
      'wrangler.dev.jsonc',
      '--port',
      String(port),
      '--ip',
      '127.0.0.1',
      '--inspector-port',
      String(port + 2000),
      '--persist-to',
      dir,
      '--test-scheduled',
      '--var',
      `API_BASES:${JSON.stringify(bases)}`,
      '--var',
      'TIME_SCALE:0.002',
      '--var',
      `APP_URL:http://127.0.0.1:${port}`,
    ],
    { env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  p.stdout.on('data', (d) => (log += d));
  p.stderr.on('data', (d) => (log += d));
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break;
    } catch {
      /* starting */
    }
    if (i > 160 || p.exitCode !== null) {
      p.kill();
      dbl.close();
      throw new Error('The server did not start:\n' + log.slice(-3000));
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    log: () => log,
    stop: async () => {
      if (process.platform === 'win32') {
        try {
          execFileSync('taskkill', ['/pid', String(p.pid), '/t', '/f'], { stdio: 'ignore' });
        } catch {
          /* already gone */
        }
      } else p.kill('SIGTERM');
      dbl.closeAllConnections?.();
      dbl.close();
    },
  };
}
