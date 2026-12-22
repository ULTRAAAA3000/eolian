import type { APIRoute } from 'astro';

// Google Search Console ownership proof. A route, not a public/ file: the assets layer would
// redirect a .html file to its short address and the check wants the exact one.
export const prerender = false;

export const GET: APIRoute = () =>
  new Response('google-site-verification: google0ede6a60a79a5c5e.html', {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
