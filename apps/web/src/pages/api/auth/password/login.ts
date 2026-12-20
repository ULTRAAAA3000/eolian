import type { APIRoute } from 'astro';
import { signInWithPassword } from '../../../../lib/auth/password';
import { getAuthDeps } from '../../../../lib/cms/runtime';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const deps = await getAuthDeps();
  if (!deps) return new Response('Not found', { status: 404 });
  return signInWithPassword(request, deps);
};
