import type { APIRoute } from 'astro';

// Bing Webmaster Tools ownership proof.
export const prerender = false;

export const GET: APIRoute = () =>
  new Response(
    '<?xml version="1.0"?>\n<users>\n\t<user>163E800F0C31553663D8966230C2479A</user>\n</users>\n',
    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
  );
