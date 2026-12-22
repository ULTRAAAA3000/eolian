import type { APIRoute } from 'astro';
import { handleSlot } from '../../../../lib/slot/api';
import { getSlotDeps } from '../../../../lib/slot/runtime';

export const prerender = false;

export const ALL: APIRoute = async ({ request, params }) => {
  const deps = await getSlotDeps();
  if (!deps) return new Response('Not found', { status: 404 });
  return handleSlot(request, params.site ?? '', params.op ?? '', deps);
};
