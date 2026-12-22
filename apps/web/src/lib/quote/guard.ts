/** The checks every Quote screen of the dashboard does: signed in, installed, own site. */
import type { Site } from '@eolian/core';
import { accountFromRequest } from '../auth/flow';
import { isSameOrigin } from '../auth/cookies';
import { signInPath } from '../auth/next';
import { getExtensionRuntime } from '../cms/runtime';
import { isInstalled } from '../extensions/builtin';
import { getQuoteDeps } from './runtime';

export async function quoteGuard(request: Request, siteId: string, here: string) {
  const rt = await getExtensionRuntime();
  const deps = await getQuoteDeps();
  if (!rt || !deps) return new Response('Not found', { status: 404 });
  const account = await accountFromRequest(request, rt.core);
  const go = (to: string) => new Response(null, { status: 303, headers: { location: to } });
  if (!account) return go(signInPath(here));
  if (!(await isInstalled(rt.core, account.id, 'quote'))) return go('/dashboard/extensions/quote');
  const site: Site | null = await rt.core.siteOfAccount(account.id, siteId);
  if (!site) return go('/dashboard/extensions/quote');
  if (request.method === 'POST' && !isSameOrigin(request, rt.dash))
    return new Response('Forbidden', { status: 403 });
  return { rt, deps, core: rt.core, account, site, go };
}

export const STATUS_WORDS = {
  pending: 'Waiting for email',
  new: 'New',
  sent: 'Sent',
  accepted: 'Accepted',
  declined: 'Declined',
  done: 'Done',
} as const;
