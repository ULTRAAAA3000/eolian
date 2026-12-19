import type { APIRoute } from 'astro';

// STUB: waitlist storage and branded Resend emails are not implemented yet.
export const prerender = false;

export const POST: APIRoute = () =>
  new Response(JSON.stringify({ ok: false, error: 'waitlist_not_live' }), {
    status: 501,
    headers: { 'content-type': 'application/json' },
  });
