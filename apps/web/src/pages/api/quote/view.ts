import type { APIRoute } from 'astro';
import { handleView } from '../../../lib/quote/api';
import { getQuoteDeps } from '../../../lib/quote/runtime';

export const prerender = false;

export const ALL: APIRoute = async ({ request }) => {
  const deps = await getQuoteDeps();
  if (!deps) return new Response('Not found', { status: 404 });
  return handleView(request, deps);
};
