import type { APIRoute } from 'astro';
import { getOAuthDeps } from '../../lib/oauth/context';
import { token } from '../../lib/oauth/http';

export const prerender = false;

export const ALL: APIRoute = async ({ request }) => {
  const deps = await getOAuthDeps();
  return deps ? token(request, deps) : new Response('Not found', { status: 404 });
};
