import type { APIRoute } from 'astro';
import { getCms } from '../../../lib/cms/runtime';
import { accountFromRequest, redirect } from '../../../lib/auth/flow';
import { signInPath } from '../../../lib/auth/next';
import { dashParamId } from '../../../lib/hosts';

export const prerender = false;

/** Form messages of a site as a spreadsheet. Owner only (session cookie). */
export const GET: APIRoute = async ({ request, url }) => {
  const siteId = dashParamId(url);
  const cms = await getCms();
  if (!cms) return new Response('Not found', { status: 404 });
  const account = await accountFromRequest(request, cms.core);
  if (!account) return redirect(signInPath(`/dashboard/${siteId}`));
  const site = await cms.core.siteOfAccount(account.id, siteId);
  if (!site) return new Response('Not found', { status: 404 });
  return new Response(await cms.core.exportSubmissionsCsv(site.id), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${site.slug}-messages.csv"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
};
