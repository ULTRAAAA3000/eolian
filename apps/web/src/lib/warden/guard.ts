/** The checks every Warden screen of the dashboard does: signed in, installed, own site. */
import type { Site } from '@eolian/core';
import { accountFromRequest } from '../auth/flow';
import { isSameOrigin } from '../auth/cookies';
import { signInPath } from '../auth/next';
import { getExtensionRuntime } from '../cms/runtime';
import { isInstalled } from '../extensions/builtin';

export async function wardenGuard(request: Request, siteId: string, here: string) {
  const rt = await getExtensionRuntime();
  if (!rt) return new Response('Not found', { status: 404 });
  const account = await accountFromRequest(request, rt.core);
  const go = (to: string) => new Response(null, { status: 303, headers: { location: to } });
  if (!account) return go(signInPath(here));
  if (!(await isInstalled(rt.core, account.id, 'warden')))
    return go('/dashboard/extensions/warden');
  const site: Site | null = await rt.core.siteOfAccount(account.id, siteId);
  if (!site) return go('/dashboard/extensions/warden');
  if (request.method === 'POST' && !isSameOrigin(request, rt.dash))
    return new Response('Forbidden', { status: 403 });
  return { rt, core: rt.core, account, site, go };
}
