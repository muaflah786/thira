import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-ignore plain JavaScript helper
import { boot } from '../server.mjs';
export default async function setup() {
  rmSync(join(tmpdir(), 'thira-e2e-auth.json'), { force: true });
  const s = await boot({ port: 8850, dport: 9850, dir: 'e2e' });
  return async () => {
    if (process.env.SHOW_LOG) console.log(s.log().slice(-6000));
    await s.stop();
  };
}
