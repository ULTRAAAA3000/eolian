import type { APIRoute } from 'astro';

// Server-rendered endpoint: runs in the Worker, not prerendered.
export const prerender = false;

export const GET: APIRoute = () =>
  new Response(JSON.stringify({ ok: true, service: 'eolian-web' }), {
    headers: { 'content-type': 'application/json' },
  });
