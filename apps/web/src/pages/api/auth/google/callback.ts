import type { APIRoute } from 'astro';
import { finishSignIn } from '../../../../lib/auth/flow';
import { getAuthDeps } from '../../../../lib/cms/runtime';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const deps = await getAuthDeps();
  if (!deps) return new Response('Not found', { status: 404 });
  return finishSignIn(request, deps);
};
