import type { Account, Core } from '@eolian/core';
import { clearCookie, isSameOrigin, parseCookies, setCookie } from '../auth/cookies';
import { redirect } from '../auth/flow';
import type { Vault } from './vault';
import { ExtensionError, type ConnectResult, type ExtensionDef } from './types';

/**
 * Connect, paste-a-key and disconnect for any extension, free of Astro so it is tested with
 * plain Requests. The state cookie `eol_ext` (extension id + random state, 10 minutes)
 * is read by the callback.
 */
export interface ExtensionDeps {
  core: Core;
  vault: Vault;
  /** Origin of the account area; redirect URIs are built from it. */
  dash: string;
  fetch?: typeof fetch;
}

const STATE_COOKIE = 'eol_ext';
// Site-wide on purpose: the callback is /dashboard/extensions/... on one origin and /extensions/...
// on the dash origin (lib/hosts.ts), and a narrower path would keep the cookie from one of them.
const COOKIE_PATH = '/';
const MAX_SECRET = 2_000;

/** A connector has one row on its tab; an extension has a page of its own. */
export const detailPath = (def: ExtensionDef, q = '') =>
  def.area === 'connectors' ? `/dashboard/connectors${q}` : `/dashboard/extensions/${def.id}${q}`;
export const callbackUri = (d: ExtensionDeps, def: ExtensionDef) =>
  `${d.dash}/dashboard/${def.area ?? 'extensions'}/${def.id}/callback`;
const secure = (d: ExtensionDeps) => d.dash.startsWith('https://');

function randomState(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function store(
  d: ExtensionDeps,
  account: Account,
  def: ExtensionDef,
  r: ConnectResult,
): Promise<void> {
  const secret = r.secret.trim();
  if (!secret || secret.length > MAX_SECRET) throw new ExtensionError('The key is not valid.');
  const sealed = await d.vault.seal(account.id, def.id, secret);
  await d.core.setExtensionConnection(account.id, def.id, { sealed, meta: r.meta });
}

/** POST .../connect: send the person to the provider's consent page. */
export function startConnect(request: Request, d: ExtensionDeps, def: ExtensionDef): Response {
  if (!isSameOrigin(request, d.dash)) return new Response('Forbidden', { status: 403 });
  if (!def.connect || def.status !== 'available') return redirect(detailPath(def));
  const state = randomState();
  const to = def.connect.authorizeUrl({ state, redirectUri: callbackUri(d, def) });
  return redirect(to, [
    setCookie(STATE_COOKIE, `${def.id}.${state}`, {
      path: COOKIE_PATH,
      maxAgeSeconds: 600,
      secure: secure(d),
    }),
  ]);
}

/** GET .../callback: the provider sends the person back with ?state=&code=. */
export async function finishConnect(
  request: Request,
  d: ExtensionDeps,
  def: ExtensionDef,
  account: Account,
): Promise<Response> {
  const clear = clearCookie(STATE_COOKIE, { path: COOKIE_PATH, secure: secure(d) });
  const url = new URL(request.url);
  const saved = parseCookies(request.headers.get('cookie'))[STATE_COOKIE] ?? '';
  const state = url.searchParams.get('state') ?? '';
  if (!def.connect || !state || saved !== `${def.id}.${state}`) {
    return redirect(detailPath(def, '?error=state'), [clear]);
  }
  if (url.searchParams.get('error')) return redirect(detailPath(def, '?error=denied'), [clear]);
  const code = url.searchParams.get('code') ?? '';
  if (!code || code.length > 500) return redirect(detailPath(def, '?error=failed'), [clear]);
  try {
    const r = await def.connect.exchange({
      code,
      redirectUri: callbackUri(d, def),
      fetch: d.fetch ?? fetch,
    });
    await store(d, account, def, r);
  } catch (e) {
    if (!(e instanceof ExtensionError)) throw e;
    return redirect(detailPath(def, '?error=failed'), [clear]);
  }
  return redirect(def.home ? `${def.home}?installed=1` : detailPath(def, '?connected=1'), [clear]);
}

/** Paste-a-key form. Returns the error text to show, or null when connected. */
export async function connectWithKey(
  d: ExtensionDeps,
  def: ExtensionDef,
  account: Account,
  key: string,
): Promise<string | null> {
  if (!def.connect || def.status !== 'available') return 'This extension is not available yet.';
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > MAX_SECRET) return 'Paste the key from your account.';
  try {
    const r = await def.connect.verify(trimmed, { fetch: d.fetch ?? fetch });
    await store(d, account, def, r);
    return null;
  } catch (e) {
    if (e instanceof ExtensionError) return e.message;
    throw e;
  }
}

export async function disconnect(
  d: ExtensionDeps,
  def: ExtensionDef,
  account: Account,
): Promise<boolean> {
  if (def.onDisconnect) {
    const have = await getSecret(d, account.id, def.id).catch(() => null);
    if (have) {
      await def
        .onDisconnect({
          secret: have.secret,
          accountId: account.id,
          core: d.core,
          fetch: d.fetch ?? fetch,
        })
        .catch(() => undefined);
    }
  }
  return d.core.removeExtensionConnection(account.id, def.id);
}

/**
 * For extension screens: the plain secret of a connected extension, or null when the person has
 * not connected it (or the stored value no longer opens, e.g. after the secret was rotated).
 */
export async function getSecret(
  d: Pick<ExtensionDeps, 'core' | 'vault'>,
  accountId: string,
  extensionId: string,
): Promise<{ secret: string; meta: Record<string, unknown> } | null> {
  const row = await d.core.getExtensionConnection(accountId, extensionId);
  if (!row) return null;
  const secret = await d.vault.open(accountId, extensionId, row.sealed);
  return secret ? { secret, meta: row.meta } : null;
}
