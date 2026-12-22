import type { Account } from '@eolian/core';
import { getExtensionRuntime } from '../../cms/runtime';
import { accountFromRequest } from '../../auth/flow';
import { getSecret } from '../flow';
import { VaneApiError, VaneClient } from './client';

export type VaneContext =
  | { kind: 'ok'; account: Account; client: VaneClient; dash: string }
  | { kind: 'redirect'; to: string };

/**
 * What every Vane screen starts with: the signed-in account and a Vane client for its key.
 * Not signed in goes to sign-in, not connected goes to the connect page.
 */
export async function vaneContext(request: Request): Promise<VaneContext | null> {
  const rt = await getExtensionRuntime();
  if (!rt || !rt.vault) return null;
  const account = await accountFromRequest(request, rt.core);
  if (!account) return { kind: 'redirect', to: '/signin?next=/dashboard/extensions/vane' };
  const conn = await getSecret({ core: rt.core, vault: rt.vault }, account.id, 'vane');
  if (!conn) return { kind: 'redirect', to: '/dashboard/extensions/vane' };
  return { kind: 'ok', account, client: new VaneClient(conn.secret), dash: rt.dash };
}

/** Text for a failed call. A revoked key is said plainly, with the way out. */
export function vaneProblem(e: unknown): { message: string; reconnect: boolean } {
  if (e instanceof VaneApiError) {
    return e.keyRejected
      ? { message: 'Vane no longer accepts the connection (the key was revoked).', reconnect: true }
      : { message: e.message, reconnect: false };
  }
  throw e;
}
