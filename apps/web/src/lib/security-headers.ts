/**
 * Baseline security headers for every response the Worker renders (audit F-01).
 *
 * Before this, nothing stopped another site from framing /oauth/authorize or the dashboard, so a
 * page could hide the consent screen under a fake button and get a visitor to click "Allow access"
 * for an attacker-registered MCP client (clickjacking). The admin panel adds its own, stricter set
 * (middleware.ts). Prerendered pages are served by static assets and get the same rules from
 * public/_headers.
 */

/** Paths that are meant to be embedded or called from other origins. */
const OPEN = [
  '/s/',
  '/f/',
  '/mcp',
  '/oauth/token',
  '/oauth/register',
  '/api/doctor',
  '/api/slot',
  '/api/quote',
  '/.well-known/',
];

export const isOpenPath = (pathname: string): boolean =>
  OPEN.some((p) => pathname === p.replace(/\/$/, '') || pathname.startsWith(p));

export function baselineHeaders(pathname: string, https: boolean): Record<string, string> {
  const h: Record<string, string> = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
  if (https) h['strict-transport-security'] = 'max-age=31536000';
  if (!isOpenPath(pathname)) {
    h['x-frame-options'] = 'DENY';
    h['content-security-policy'] = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'";
  }
  return h;
}

/** Adds the baseline to a response without overriding anything a route chose itself. */
export function withBaseline(res: Response, pathname: string, https: boolean): Response {
  const add = baselineHeaders(pathname, https);
  const h = new Headers(res.headers);
  let changed = false;
  for (const [k, v] of Object.entries(add)) {
    if (!h.has(k)) {
      h.set(k, v);
      changed = true;
    }
  }
  if (!changed) return res;
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
