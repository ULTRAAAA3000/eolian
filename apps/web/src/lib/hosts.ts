/**
 * Host split: the marketing site and the agent API live on the main origin (eolian.app); the
 * account area lives on its own origin (dash.eolian.app). Separate origins mean the session
 * cookie is host-only on dash, and nothing served from the main site can reach it.
 * With no DASH_URL both are the same origin and nothing here does anything.
 */

export interface HostConfig {
  main: string;
  dash: string;
}

/** Pages and endpoints that belong to the account area. Everything else stays on the main origin. */
const DASH_EXACT = new Set([
  '/dashboard',
  '/signin',
  '/signup',
  '/forgot',
  '/reset',
  '/verify',
  '/claim',
  '/oauth/authorize',
]);
const DASH_PREFIX = ['/dashboard/', '/api/auth/'];

export function isDashPath(pathname: string): boolean {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return DASH_EXACT.has(p) || DASH_PREFIX.some((x) => p.startsWith(x));
}

/** Origin validation for DASH_URL / SITE_URL: scheme + host (+ port), no path. */
export function cleanOrigin(v: string | undefined): string | undefined {
  if (!v) return undefined;
  try {
    const u = new URL(v.trim());
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return undefined;
    if (u.username || u.password) return undefined;
    return u.origin;
  } catch {
    return undefined;
  }
}

/** The dashboard's public address on the account origin is its root; /dashboard is legacy. */
const isLegacyHome = (pathname: string) => pathname.replace(/\/+$/, '') === '/dashboard';

/** True for the front door of the account origin ("/"), which serves the dashboard itself. */
export function isDashHome(url: URL, cfg: HostConfig): boolean {
  if (cfg.main === cfg.dash) return false;
  return url.host === new URL(cfg.dash).host && url.pathname === '/';
}

/**
 * Where a request for `url` should go instead, if it is on the wrong host. Null: serve it here.
 * Unknown hosts (workers.dev previews, localhost) are left alone.
 */
export function redirectForHost(
  url: URL,
  cfg: HostConfig,
): { to: string; status: 308 | 302 } | null {
  if (cfg.main === cfg.dash) return null;
  const main = new URL(cfg.main);
  const dash = new URL(cfg.dash);
  if (url.host === main.host && isDashPath(url.pathname)) {
    const path = isLegacyHome(url.pathname) ? '/' : url.pathname;
    return { to: `${cfg.dash}${path}${url.search}`, status: 308 };
  }
  if (url.host === dash.host) {
    if (isLegacyHome(url.pathname)) return { to: `${cfg.dash}/${url.search}`, status: 308 };
    if (url.pathname !== '/' && !isDashPath(url.pathname) && url.pathname !== '/robots.txt') {
      return { to: `${cfg.main}${url.pathname}${url.search}`, status: 308 };
    }
  }
  return null;
}
