/** A photo attached to a request, for the site's owner only. */
import type { APIRoute } from 'astro';
import { internalDashPath } from '../../../../../lib/hosts';
import { quoteGuard } from '../../../../../lib/quote/guard';

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  // Read from the address: endpoints get the wrong params on the dash origin (lib/hosts.ts).
  const path = internalDashPath(url.pathname) ?? url.pathname;
  const siteId = /^\/dashboard\/extensions\/quote\/([^/]+)\/photo/.exec(path)?.[1] ?? '';
  const g = await quoteGuard(request, siteId, path);
  if (g instanceof Response) return g;
  const photo = await g.core.readQuotePhoto(g.site.id, url.searchParams.get('id') ?? '');
  if (!photo) return new Response('Not found', { status: 404 });
  return new Response(photo.bytes as unknown as BodyInit, {
    headers: {
      'content-type': `image/${photo.kind}`,
      'content-disposition': 'inline',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
};
