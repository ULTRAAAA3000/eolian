import { getCms } from './runtime';
import { accountFromRequest } from '../auth/flow';
import { isSameOrigin } from '../auth/cookies';
import { signInPath } from '../auth/next';

/**
 * The signed-in owner and their site for a page under /dashboard/<id>/, or the response to send
 * instead. Posts must come from the dashboard itself.
 */
export async function ownedSite(request: Request, id: string, sub: string) {
  const cms = await getCms();
  if (!cms) return new Response('Not found', { status: 404 });
  const account = await accountFromRequest(request, cms.core);
  const go = (location: string) => new Response(null, { status: 302, headers: { location } });
  if (!account) return go(signInPath(`/dashboard/${id}/${sub}`));
  const site = await cms.core.siteOfAccount(account.id, id);
  if (!site) return go('/dashboard?site=missing');
  if (request.method === 'POST' && !isSameOrigin(request, cms.dashOrigin)) {
    return new Response('Forbidden', { status: 403 });
  }
  const unpublished = (await cms.core.draftStatus(site.id)).changes.length;
  return { cms, core: cms.core, account, site, unpublished };
}
