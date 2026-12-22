import type { APIRoute } from 'astro';
import { CoreError } from '@eolian/core';
import { getCms } from '../../../lib/cms/runtime';
import { accountFromRequest, redirect } from '../../../lib/auth/flow';
import { signInPath } from '../../../lib/auth/next';
import { dashParamId } from '../../../lib/hosts';

export const prerender = false;

/** Download of the live version as a tar archive. Owner only (session cookie). */
export const GET: APIRoute = async ({ request, url }) => {
  const siteId = dashParamId(url);
  const cms = await getCms();
  if (!cms) return new Response('Not found', { status: 404 });
  const account = await accountFromRequest(request, cms.core);
  if (!account) return redirect(signInPath(`/dashboard/${siteId}`));
  const site = await cms.core.siteOfAccount(account.id, siteId);
  if (!site) return new Response('Not found', { status: 404 });
  try {
    const baseUrl = cms.sitesDomain
      ? `https://${site.slug}.${cms.sitesDomain}/`
      : `${cms.origin}/s/${site.slug}/`;
    const { tar } = await cms.core.exportSite(site.id, { baseUrl });
    return new Response(tar as BodyInit, {
      headers: {
        'content-type': 'application/x-tar',
        'content-disposition': `attachment; filename="${site.slug}.tar"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (e) {
    if (e instanceof CoreError) return new Response(e.message, { status: 409 });
    throw e;
  }
};
