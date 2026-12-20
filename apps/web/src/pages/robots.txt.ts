import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL('https://eolian.app');
  const body = `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /s/\nDisallow: /f/\nDisallow: /dashboard\nDisallow: /claim\nDisallow: /signin\nDisallow: /signup\nDisallow: /forgot\nDisallow: /reset\nDisallow: /verify\n\nSitemap: ${new URL('/sitemap.xml', base).href}\n`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
