import type { APIRoute } from 'astro';
import { handleLogout } from '../../lib/admin/auth';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
  const a = locals.admin;
  if (!a) return new Response('Forbidden', { status: 403 });
  return handleLogout(request, a.deps, a.ctx);
};
