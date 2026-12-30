import type { Provider, Ctx, App } from './types';
import { ProviderError } from './types';
import { bluesky, mastodon, telegram, discord } from './open';
import { youtube, instagram, facebook, threads, tiktok, linkedin, xProvider, pinterest, gbp, twitch } from './oauth';
import { Env, J, now, one, open, seal, update, notify, bad } from '../lib';
export const providers: Record<string, Provider> = {
  bluesky,
  mastodon,
  telegram,
  discord,
  youtube,
  instagram,
  facebook,
  threads,
  tiktok,
  linkedin,
  x: xProvider,
  pinterest,
  gbp,
  twitch,
};
export async function getApp(env: Env, ws: string, platform: string): Promise<App | null> {
  const r = await one(env, 'SELECT * FROM oauth_apps WHERE workspace_id=? AND platform=?', ws, platform);
  return r ? { clientId: r.client_id, secret: await open(env, r.secret_enc, `app:${ws}:${platform}`), extra: J(r.extra, {}) } : null;
}
export const credAad = (ws: string, platform: string, remoteId: string) => `acct:${ws}:${platform}:${remoteId}`;
/** Loads an account with a valid token, refreshing it when it is about to expire. */
export async function accountCtx(env: Env, a: any, base: string, force = false): Promise<Ctx> {
  const p = providers[a.platform],
    aad = credAad(a.workspace_id, a.platform, a.remote_id);
  let creds = await open(env, a.creds_enc, aad);
  if (
    p.refresh &&
    a.token_expires_at &&
    (force || a.token_expires_at < now() + 5 * 6e4 || (a.platform === 'threads' && a.token_expires_at < now() + 14 * 864e5))
  ) {
    try {
      const r = await p.refresh(env, await getApp(env, a.workspace_id, a.platform), creds);
      creds = r.creds;
      await update(
        env,
        'accounts',
        { id: a.id },
        { creds_enc: await seal(env, creds, aad), token_expires_at: r.expiresAt ?? null, status: 'connected', last_error: null },
      );
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'auth') await markExpired(env, a, e.message);
      throw e;
    }
  } else if (!p.refresh && a.token_expires_at && a.token_expires_at < now()) {
    await markExpired(env, a, 'The sign-in has expired.');
    throw new ProviderError('auth', 'The sign-in has expired. Reconnect the account.');
  }
  return { env, base, account: a, creds, meta: J(a.meta, {}) };
}
export async function markExpired(env: Env, a: any, msg: string) {
  if (a.status === 'expired') return;
  await update(env, 'accounts', { id: a.id }, { status: 'expired', last_error: msg });
  a.status = 'expired';
  await notify(env, a.workspace_id, { kind: 'account', title: `${a.name} needs to be reconnected`, body: msg, link: '/integrations' });
}
export function mustProvider(id: string) {
  const p = providers[id];
  if (!p) throw bad('Unknown platform.');
  return p;
}
