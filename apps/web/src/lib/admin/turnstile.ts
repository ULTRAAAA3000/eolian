/** Server-side check of a Cloudflare Turnstile token. Shared by every bot-protected form. */
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export interface TurnstileOptions {
  secretKey: string;
  token: string | null | undefined;
  remoteIp?: string;
  /** If given, the token must have been issued for this action (set on the widget). */
  action?: string;
  /** If given, the token must have been solved on this hostname. */
  hostname?: string;
  fetch?: typeof fetch;
}

export async function verifyTurnstile(o: TurnstileOptions): Promise<boolean> {
  if (!o.token || o.token.length > 2048) return false;
  const body = new URLSearchParams({ secret: o.secretKey, response: o.token });
  if (o.remoteIp && o.remoteIp !== 'unknown') body.set('remoteip', o.remoteIp);
  try {
    const res = await (o.fetch ?? fetch)(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return false;
    const r = (await res.json()) as { success?: boolean; action?: string; hostname?: string };
    if (r.success !== true) return false;
    if (o.action && r.action !== o.action) return false;
    if (o.hostname && r.hostname !== o.hostname) return false;
    return true;
  } catch {
    // Fail closed: if Cloudflare cannot be reached nobody gets in.
    return false;
  }
}
