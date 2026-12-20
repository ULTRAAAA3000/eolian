export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k && !(k in out)) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export interface CookieOptions {
  maxAgeSeconds?: number;
  path?: string;
  secure?: boolean;
  /** Default Lax. The admin panel uses Strict. */
  sameSite?: 'Lax' | 'Strict';
}

/** HttpOnly, SameSite=Lax cookie. Lax lets the redirect back from Google carry it. */
export function setCookie(name: string, value: string, o: CookieOptions = {}): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${o.path ?? '/'}`,
    'HttpOnly',
    `SameSite=${o.sameSite ?? 'Lax'}`,
  ];
  if (o.secure !== false) parts.push('Secure');
  if (o.maxAgeSeconds !== undefined) parts.push(`Max-Age=${Math.floor(o.maxAgeSeconds)}`);
  return parts.join('; ');
}

export const clearCookie = (name: string, o: Omit<CookieOptions, 'maxAgeSeconds'> = {}) =>
  setCookie(name, '', { ...o, maxAgeSeconds: 0 });

/** Mutating requests must come from our own pages (defence in depth next to SameSite=Lax). */
export function isSameOrigin(request: Request, origin: string): boolean {
  const o = request.headers.get('origin');
  if (o) return o === origin;
  const site = request.headers.get('sec-fetch-site');
  return site === 'same-origin' || site === 'none';
}
