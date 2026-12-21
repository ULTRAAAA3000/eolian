import { getExtensionRuntime } from '../cms/runtime';
import { accountFromRequest } from '../auth/flow';
import { EXTENSIONS } from './registry';

export interface InstalledTab {
  id: string;
  name: string;
  href: string;
}

/**
 * The extensions this account has installed, for the dashboard's tab row. Best effort: any
 * failure (no runtime, no session) simply means no extra tabs.
 */
export async function installedTabs(request: Request): Promise<InstalledTab[]> {
  try {
    const rt = await getExtensionRuntime();
    if (!rt) return [];
    const account = await accountFromRequest(request, rt.core);
    if (!account) return [];
    const have = new Set(
      (await rt.core.listExtensionConnections(account.id)).map((c) => c.extensionId),
    );
    return EXTENSIONS.filter((e) => have.has(e.id)).map((e) => ({
      id: e.id,
      name: e.name,
      href: e.home ?? `/dashboard/extensions/${e.id}`,
    }));
  } catch {
    return [];
  }
}
