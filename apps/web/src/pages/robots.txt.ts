import type { APIRoute } from 'astro';
import { hostConfig } from '../lib/cms/runtime';

export const prerender = false;

export const GET: APIRoute = ({ request, site }) => {
  const base = site ?? new URL('https://eolian.app');
  const host = new URL(request.url).host;
  const cfg = hostConfig();
  // The account origin is never indexed.
  const onDash = cfg.main !== cfg.dash && host === new URL(cfg.dash).host;
  const body = onDash
    ? 'User-agent: *\nDisallow: /\n'
    : `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /s/\nDisallow: /f/\nDisallow: /dashboard\nDisallow: /claim\nDisallow: /signin\nDisallow: /signup\nDisallow: /forgot\nDisallow: /reset\nDisallow: /verify\n\nSitemap: ${new URL('/sitemap.xml', base).href}\n`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
