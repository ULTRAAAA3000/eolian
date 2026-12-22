import type { APIRoute } from 'astro';
import { contentTypeOf, isImagePath, CoreError } from '@eolian/core';
import { getCms } from '../../../lib/cms/runtime';
import { accountFromRequest } from '../../../lib/auth/flow';
import { dashParamId } from '../../../lib/hosts';

export const prerender = false;

/** One picture of the owner's draft, for thumbnails. */
export const GET: APIRoute = async ({ request }) => {
  const url = new URL(request.url);
  const cms = await getCms();
  const account = cms && (await accountFromRequest(request, cms.core));
  const site = account && (await cms.core.siteOfAccount(account.id, dashParamId(url)));
  const path = url.searchParams.get('path') ?? '';
  if (!cms || !site || !isImagePath(path)) return new Response('Not found', { status: 404 });
  try {
    const bytes = await cms.core.readFile(site.id, path, 'draft');
    return new Response(bytes as BodyInit, {
      headers: {
        'content-type': contentTypeOf(path),
        'cache-control': 'private, max-age=60',
        'x-content-type-options': 'nosniff',
        // An SVG opened on its own must not run anything on the account's origin.
        'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      },
    });
  } catch (e) {
    if (!(e instanceof CoreError)) throw e;
    return new Response('Not found', { status: 404 });
  }
};
