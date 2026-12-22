import { readBytes } from '../../lib/body';
import type { APIRoute } from 'astro';
import { HOME_SITE_ID, SIGNUP_SITE_ID } from '@eolian/core';
import { getCms } from '../../lib/cms/runtime';
import { countedPath } from '../../lib/visits/paths';

export const prerender = false;

const MAX_BODY = 2048;

/**
 * POST /api/visit, sent by scripts/visit.ts. Takes the page, the referrer and the query string;
 * what is stored is the same as for visitors of published sites (core analytics.ts).
 */
export const POST: APIRoute = async ({ request, url }) => {
  const done = new Response(null, { status: 204 });
  // Only our own pages send this. Older browsers name the origin, newer ones say "same-origin".
  const site = request.headers.get('sec-fetch-site');
  if (site ? site !== 'same-origin' : request.headers.get('origin') !== url.origin) return done;
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return done;
  try {
    const bytes = await readBytes(request, MAX_BODY);
    if (!bytes) return done;
    const body = JSON.parse(new TextDecoder().decode(bytes)) as {
      p?: unknown;
      r?: unknown;
      q?: unknown;
    } | null;
    const path = typeof body?.p === 'string' ? countedPath(body.p) : null;
    if (!path) return done;
    const cms = await getCms();
    if (!cms) return done;
    const view = {
      path,
      userAgent: request.headers.get('user-agent'),
      ip: request.headers.get('cf-connecting-ip'),
      country: request.headers.get('cf-ipcountry'),
      referrer: typeof body!.r === 'string' ? body!.r : null,
      search: typeof body!.q === 'string' ? body!.q : null,
      host: url.host,
    };
    await cms.core.recordPageView({ ...view, siteId: HOME_SITE_ID });
    if (path === '/signup') await cms.core.recordPageView({ ...view, siteId: SIGNUP_SITE_ID });
  } catch (err) {
    // Counting must never show as a broken page.
    console.error('visit not counted', err);
  }
  return done;
};
