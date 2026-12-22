import { CoreError } from '@eolian/core';

/**
 * Where to go after signing in. Only our own pages are allowed (no open redirect): the agent
 * consent page with its query, and pages of the dashboard.
 */
const CONSENT = /^\/oauth\/authorize\?[\x21-\x7e]*$/;
const DASHBOARD = /^\/dashboard(\/[A-Za-z0-9_-]+)*$/;
const MAX_NEXT = 4_000;

export function safeNext(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > MAX_NEXT) return undefined;
  return CONSENT.test(v) || DASHBOARD.test(v) ? v : undefined;
}

export const safeClaim = (v: unknown): string | undefined =>
  typeof v === 'string' && /^clm_[\w-]{20,80}$/.test(v) ? v : undefined;

/** `?a=1&b=2` from the values that are set, or an empty string. */
export function query(params: Record<string, string | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : '';
}

/** Sign-in address that brings the person back to `path` afterwards. */
export const signInPath = (path: string): string => `/signin${query({ next: safeNext(path) })}`;

/** Sign-in and sign-up pages opened by someone who is already signed in: do not lose the errand. */
export function alreadySignedIn(params: URLSearchParams): string {
  const claim = safeClaim(params.get('claim'));
  if (claim) return `/claim${query({ c: claim })}`;
  return safeNext(params.get('next')) ?? '/dashboard';
}

/** `?claim=` value on the dashboard after a claim that did not work. */
export const claimError = (e: unknown): 'limit' | 'failed' =>
  e instanceof CoreError && e.code === 'limit' ? 'limit' : 'failed';

/** Claim code from a pasted claim link, or from the bare code. */
export function claimCodeFrom(input: string): string | null {
  const m = /(clm_[\w-]{20,80})/.exec(input.trim());
  return m ? m[1]! : null;
}
