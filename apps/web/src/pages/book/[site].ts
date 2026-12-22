import type { APIRoute } from 'astro';
import { openSlot } from '../../lib/slot/api';
import { pickLang, siteLang } from '../../lib/slot/lang';
import { bookingBlock, bookPage } from '../../lib/slot/page';
import { getSlotDeps } from '../../lib/slot/runtime';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const deps = await getSlotDeps();
  const site = deps ? await deps.core.getSiteBySlug(params.site ?? '') : null;
  if (!deps || !site || !(await openSlot(deps, site)))
    return new Response('There is no online booking at this address.', { status: 404 });
  const lang = pickLang(await siteLang(deps.core, site.id));
  return bookPage(site.name, bookingBlock(site.slug), 200, lang);
};
