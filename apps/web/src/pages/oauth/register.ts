import type { APIRoute } from 'astro';
import { getOAuthDeps } from '../../lib/oauth/context';
import { register } from '../../lib/oauth/http';

export const prerender = false;

export const ALL: APIRoute = async ({ request }) => {
  const deps = await getOAuthDeps();
  return deps ? register(request, deps) : new Response('Not found', { status: 404 });
};
