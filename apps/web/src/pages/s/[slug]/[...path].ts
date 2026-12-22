import { isPreviewLabel } from '@eolian/core';
import type { APIRoute } from 'astro';
import { getCms } from '../../../lib/cms/runtime';

export const prerender = false;

/**
 * Temporary live view of published sites at /s/<slug>/...
 *
 * User content must not live on the main domain long term (docs/core-architecture.md, section 2).
 * Until the serve Worker and the sites domain exist (stage 2.2) this route shows published
 * versions only, in a CSP sandbox (opaque origin: scripts cannot touch eolian.app), unindexed.
 * Root-relative links ("/about") inside a site point at eolian.app, not the site; use relative ones.
 */
export const GET: APIRoute = async ({ params, request }) => {
  const url = new URL(request.url);
  // Relative links only work from a folder URL.
  if (!params.path && !url.pathname.endsWith('/')) {
    return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 308);
  }
  const cms = await getCms();
  if (!cms) return new Response('Not found', { status: 404 });
  // On the real domain user pages are never shown, even if the variable is lost: a stranger's
  // page under eolian.app would carry our name.
  const sites = cms.sitesDomain ?? (url.hostname === 'eolian.app' ? 'eolian.fyi' : undefined);
  if (sites && /^[a-z0-9-]+$/.test(params.slug ?? '')) {
    // The real address exists: send visitors (and old links) there.
    const rest = params.path ? `/${params.path}` : '/';
    return Response.redirect(`https://${params.slug}.${sites}${rest}${url.search}`, 308);
  }
  // preview--<token> shows the open draft of a site instead of its published version.
  const label = params.slug ?? '';
  const preview = isPreviewLabel(label);
  const previewId = preview ? await cms.core.siteIdForPreview(label) : null;
  const site = preview
    ? previewId
      ? await cms.core.getSite(previewId)
      : null
    : await cms.core.getSiteBySlug(label);
  if (!site || site.status === 'suspended' || (!preview && !site.liveCommitId)) {
    return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  if (site.expiresAt !== null && site.expiresAt <= Date.now()) {
    return new Response('This unclaimed site has expired.', {
      status: 410,
      headers: { 'cache-control': 'no-store' },
    });
  }
  const res = await cms.core.serve(site.id, `/${params.path ?? ''}`, {
    ref: preview ? 'draft' : 'live',
    ifNoneMatch: request.headers.get('if-none-match'),
    accept: request.headers.get('accept'),
    // The files made for AI describe the published site, not a draft.
    baseUrl: preview ? undefined : `${url.origin}/s/${site.slug}/`,
    reportUrl: site.accountId === null ? `${cms.origin}/report?site=${site.slug}` : undefined,
  });
  return new Response(res.body as BodyInit | null, {
    status: res.status,
    headers: {
      ...res.headers,
      'content-security-policy': 'sandbox allow-scripts allow-forms allow-popups',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
};
