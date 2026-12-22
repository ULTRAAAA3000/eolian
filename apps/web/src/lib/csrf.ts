import { isOpenPath } from './security-headers';

/**
 * Cross-site form protection for every on-demand route. It replaces Astro's built-in
 * `security.checkOrigin`, which has no exceptions: it answered 403 to every contact form on a
 * published site (they post from <slug>.<sites domain> to /f/) and to browser-based MCP clients
 * at /oauth/token. Those endpoints take no cookies, so cross-site posts to them are harmless.
 * Account pages keep their own, stricter `isSameOrigin` check on top of this one.
 */
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const FORM_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];

export function isForbiddenCrossSite(request: Request, url: URL): boolean {
  if (SAFE.has(request.method) || isOpenPath(url.pathname)) return false;
  // Other content types (JSON) cannot be sent cross-site without a CORS preflight.
  const type = request.headers.get('content-type')?.toLowerCase();
  if (type && !FORM_TYPES.some((t) => type.includes(t))) return false;
  const site = request.headers.get('sec-fetch-site');
  if (site) return site !== 'same-origin' && site !== 'none';
  const origin = request.headers.get('origin');
  return !!origin && origin !== url.origin;
}
