import type { APIRoute } from 'astro';
import { handleManage } from '../../../lib/slot/api';
import { getSlotDeps } from '../../../lib/slot/runtime';

export const prerender = false;

export const ALL: APIRoute = async ({ request }) => {
  const deps = await getSlotDeps();
  if (!deps) return new Response('Not found', { status: 404 });
  return handleManage(request, deps);
};
