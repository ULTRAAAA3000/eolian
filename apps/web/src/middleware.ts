import { defineMiddleware } from 'astro:middleware';
import { adminFromRequest, handleLogin } from './lib/admin/auth';
import { getAdminDeps } from './lib/admin/runtime';
import { internalDashPath, isDashHost, redirectForHost, withPublicDashLinks } from './lib/hosts';
import { hostConfig } from './lib/cms/runtime';
import { withReadCache } from './lib/cms/read-cache';
import { isForbiddenCrossSite } from './lib/csrf';
import { withBaseline } from './lib/security-headers';

/**
 * Owner admin panel guard (docs/admin.md). Everything under /admin is handled here:
 *  - panel not configured: indistinguishable from any unknown page (the normal 404);
 *  - not signed in: only the login page is reachable;
 *  - every response: no caching, no indexing, strict framing and script rules.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  'frame-src https://challenges.cloudflare.com',
  "connect-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function harden(res: Response): Response {
  const h = new Headers(res.headers);
  h.set('cache-control', 'no-store');
  h.set('x-robots-tag', 'noindex, nofollow, noarchive');
  h.set('content-security-policy', CSP);
  h.set('x-frame-options', 'DENY');
  // Not 'no-referrer': that makes browsers send `Origin: null` on form posts, and every admin
  // form (sign-in included) then fails the same-origin check.
  h.set('referrer-policy', 'same-origin');
  h.set('x-content-type-options', 'nosniff');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export const onRequest = defineMiddleware(async (context, next) => {
  // Host split (lib/hosts.ts): account pages live on the dash origin, the rest on the main one.
  const cfg = hostConfig();
  const wrongHost = redirectForHost(context.url, cfg);
  if (wrongHost) return context.redirect(wrongHost.to, wrongHost.status);

  if (!context.isPrerendered && isForbiddenCrossSite(context.request, context.url)) {
    return new Response('Cross-site form submissions are not accepted here.', { status: 403 });
  }

  const path = context.url.pathname.replace(/\/+$/, '') || '/';
  if (path !== '/admin' && !path.startsWith('/admin/')) {
    const https = context.url.protocol === 'https:';
    if (context.isPrerendered || !isDashHost(context.url, cfg)) {
      return withBaseline(await next(), path, https);
    }
    const internal = internalDashPath(context.url.pathname);
    const page = () => (internal ? next(`${internal}${context.url.search}`) : next());
    // A page view only reads, so look-ups it repeats are answered once (lib/cms/read-cache.ts).
    const res = await (context.request.method === 'GET' ? withReadCache(page) : page());
    return withBaseline(await withPublicDashLinks(res, cfg.dash), path, https);
  }

  const deps = await getAdminDeps();
  if (!deps) return harden(await context.rewrite('/not-found'));

  if (path === '/admin/login') {
    if (context.request.method === 'POST') return harden(await handleLogin(context.request, deps));
    if (await adminFromRequest(context.request, deps)) {
      return harden(context.redirect('/admin', 303));
    }
    context.locals.admin = undefined;
    return harden(await next());
  }

  const ctx = await adminFromRequest(context.request, deps);
  if (!ctx) return harden(context.redirect('/admin/login', 303));
  context.locals.admin = { deps, ctx };
  return harden(await next());
});
