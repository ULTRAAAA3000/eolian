import type { APIRoute } from 'astro';

// A real route for the short account addresses (/account, /account/pro), so the Worker runs
// for them (see sites/[...path].ts).
export const prerender = false;

export const ALL: APIRoute = () => new Response('Not found', { status: 404 });
