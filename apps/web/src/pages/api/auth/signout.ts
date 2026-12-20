import type { APIRoute } from 'astro';
import { isSameOrigin } from '../../../lib/auth/cookies';
import { dashOf, signOut } from '../../../lib/auth/flow';
import { getAuthDeps } from '../../../lib/cms/runtime';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const deps = await getAuthDeps();
  if (!deps) return new Response('Not found', { status: 404 });
  if (!isSameOrigin(request, dashOf(deps))) return new Response('Forbidden', { status: 403 });
  return signOut(request, deps);
};
