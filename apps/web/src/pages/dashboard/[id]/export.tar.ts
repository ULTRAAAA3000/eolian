import type { APIRoute } from 'astro';
import { CoreError } from '@eolian/core';
import { getCms } from '../../../lib/cms/runtime';
import { accountFromRequest } from '../../../lib/auth/flow';

export const prerender = false;

/** Download of the live version as a tar archive. Owner only (session cookie). */
export const GET: APIRoute = async ({ request, params }) => {
  const cms = await getCms();
  if (!cms) return new Response('Not found', { status: 404 });
  const account = await accountFromRequest(request, cms.core);
  if (!account) return new Response('Unauthorized', { status: 401 });
  const site = await cms.core.siteOfAccount(account.id, params.id ?? '');
  if (!site) return new Response('Not found', { status: 404 });
  try {
    const { tar } = await cms.core.exportSite(site.id);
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
