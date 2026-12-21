import type { APIRoute } from 'astro';

// A real route for the short account address, so the Worker runs for it (see sites/[...path].ts).
export const prerender = false;

export const ALL: APIRoute = () => new Response('Not found', { status: 404 });
