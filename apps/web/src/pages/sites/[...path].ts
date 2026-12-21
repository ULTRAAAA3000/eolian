import type { APIRoute } from 'astro';

// A real route for the short dashboard URLs, so the Worker runs for them. On the dash origin
// the middleware serves the matching /dashboard page instead; anywhere else this is a 404.
export const prerender = false;

export const ALL: APIRoute = () => new Response('Not found', { status: 404 });
