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

/*
 * On the dash origin the dashboard has no /dashboard prefix:
 *   /  <->  /dashboard,  /sites/<id>  <->  /dashboard/<id>,
 *   /extensions  <->  /dashboard/extensions,  /account  <->  /dashboard/account
 * Pages and code keep using the internal /dashboard paths; the middleware translates.
 */
const PUBLIC_DASH = /^\/(sites|extensions|connectors|account)(\/|$)/;

/** Internal route that serves a public dash path, or null when the path is not a dashboard one. */
export function internalDashPath(pathname: string): string | null {
  if (pathname === '/' || pathname === '/sites' || pathname === '/sites/') return '/dashboard';
  if (!PUBLIC_DASH.test(pathname)) return null;
  return pathname.startsWith('/sites/')
    ? `/dashboard/${pathname.slice('/sites/'.length)}`
    : `/dashboard${pathname}`;
}

/** Public form of an internal link (query and hash are kept). Other links come back unchanged. */
export function publicDashPath(link: string): string {
  const [, path = '', tail = ''] = /^([^?#]*)(.*)$/s.exec(link) ?? [];
  if (path === '/dashboard' || path === '/dashboard/') return `/${tail}`;
  if (!path.startsWith('/dashboard/')) return link;
  const rest = path.slice('/dashboard/'.length);
  return /^(extensions|connectors|account)(\/|$)/.test(rest)
    ? `/${rest}${tail}`
    : `/sites/${rest}${tail}`;
}

/**
 * The `[id]` of a dashboard endpoint (.ts route). After a middleware rewrite Astro still hands
 * endpoints the params of the original catch-all route, so `params.id` is missing on the dash
 * origin; read it from the address instead. Pages (.astro) get the right params.
 */
export function dashParamId(url: URL): string {
  const path = internalDashPath(url.pathname) ?? url.pathname;
  const m = /^\/dashboard\/(?:(?:extensions|connectors)\/)?([^/]+)/.exec(path);
  return m?.[1] ?? '';
}

export function isDashHost(url: URL, cfg: HostConfig): boolean {
  return cfg.main !== cfg.dash && url.host === new URL(cfg.dash).host;
}

/** Rewrites /dashboard links in redirects and HTML served on the dash origin. */
export async function withPublicDashLinks(res: Response, dash: string): Promise<Response> {
  const headers = new Headers(res.headers);
  const location = headers.get('location');
  if (location) {
    const origin = location.startsWith(`${dash}/`) ? dash : '';
    headers.set('location', origin + publicDashPath(location.slice(origin.length)));
  }
  let body: BodyInit | null = res.body;
  if (headers.get('content-type')?.startsWith('text/html')) {
    // Attribute values from users are escaped, so their text can never match this.
    body = (await res.text()).replace(
      /\b(href|action)="(\/dashboard(?:[/?#][^"]*)?)"/g,
      (_, attr: string, link: string) => `${attr}="${publicDashPath(link)}"`,
    );
    headers.delete('content-length');
  }
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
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
    return { to: `${cfg.dash}${publicDashPath(url.pathname)}${url.search}`, status: 308 };
  }
  if (url.host === dash.host) {
    const clean = publicDashPath(url.pathname);
    if (clean !== url.pathname) return { to: `${cfg.dash}${clean}${url.search}`, status: 308 };
    if (internalDashPath(url.pathname)) return null;
    // The visit counter is called by pages of both origins, each on its own.
    if (!isDashPath(url.pathname) && !['/robots.txt', '/api/visit'].includes(url.pathname)) {
      return { to: `${cfg.main}${url.pathname}${url.search}`, status: 308 };
    }
  }
  return null;
}
