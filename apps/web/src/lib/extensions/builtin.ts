/**
 * Extensions that are part of Eolian (status `builtin`): installed with one press, no key. The
 * connection row only records that the account asked for it.
 */
import type { Core } from '@eolian/core';

const PLACEHOLDER = 'builtin';

export async function isInstalled(core: Core, accountId: string, id: string): Promise<boolean> {
  return (await core.listExtensionConnections(accountId)).some((c) => c.extensionId === id);
}

export const installBuiltin = (core: Core, accountId: string, id: string) =>
  core.setExtensionConnection(accountId, id, { sealed: PLACEHOLDER });

export const uninstallBuiltin = (core: Core, accountId: string, id: string) =>
  core.removeExtensionConnection(accountId, id);
