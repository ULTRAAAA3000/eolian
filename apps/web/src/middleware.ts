import { defineMiddleware } from 'astro:middleware';
import { adminFromRequest, handleLogin } from './lib/admin/auth';
import { getAdminDeps } from './lib/admin/runtime';
import { isDashHome, redirectForHost } from './lib/hosts';
import { hostConfig } from './lib/cms/runtime';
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
  h.set('referrer-policy', 'same-origin');
  h.set('x-content-type-options', 'nosniff');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export const onRequest = defineMiddleware(async (context, next) => {
  // Host split (lib/hosts.ts): account pages live on the dash origin, the rest on the main one.
  const wrongHost = redirectForHost(context.url, hostConfig());
  if (wrongHost) return context.redirect(wrongHost.to, wrongHost.status);
  // The account origin has no marketing front page: its root is the dashboard, at a clean URL.
  if (isDashHome(context.url, hostConfig())) {
    return withBaseline(
      await context.rewrite('/dashboard'),
      '/dashboard',
      context.url.protocol === 'https:',
    );
  }

  const path = context.url.pathname.replace(/\/+$/, '') || '/';
  if (path !== '/admin' && !path.startsWith('/admin/')) {
    return withBaseline(await next(), path, context.url.protocol === 'https:');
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
