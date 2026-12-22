import type { APIRoute } from 'astro';
import { openQuote } from '../../lib/quote/api';
import { quoteBlock, quotePage } from '../../lib/quote/page';
import { getQuoteDeps } from '../../lib/quote/runtime';
import { pickLang, siteLang } from '../../lib/slot/lang';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const deps = await getQuoteDeps();
  const site = deps ? await deps.core.getSiteBySlug(params.site ?? '') : null;
  if (!deps || !site || !(await openQuote(deps, site)))
    return new Response('There is no price form at this address.', { status: 404 });
  const lang = pickLang(await siteLang(deps.core, site.id));
  return quotePage(site.name, quoteBlock(site.slug), lang);
};
