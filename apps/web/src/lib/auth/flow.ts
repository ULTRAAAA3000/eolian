import type { Account, Core } from '@eolian/core';
import { once } from '../cms/read-cache';
import { clearCookie, isSameOrigin, parseCookies, setCookie } from './cookies';
import type { Mailer } from '../waitlist/mailer';
import { claimCodeFrom, claimError, safeNext } from './next';
import { buildAuthUrl, exchangeCode, parseIdToken, pkceChallenge, randomUrlSafe } from './google';

/**
 * Sign-in, claim and sign-out logic, free of Astro so it can be tested with plain Requests.
 * Cookies: `eol_session` (30 days, site-wide), `eol_oauth` (state + PKCE, 10 minutes) and
 * `eol_claim` (claim code, 1 hour); the last two only travel to /api/auth.
 */

export interface AuthDeps {
  core: Core;
  origin: string;
  /** Origin of the account area (cookies, redirect URIs, links in emails). Default: origin. */
  dash?: string;
  google?: { clientId: string; clientSecret: string };
  /** Email + password sign-in is on only when both Turnstile and the mailer are configured. */
  password?: { siteKey: string; secret: string; mailer: Mailer };
  fetch?: typeof fetch;
  now?: () => number;
}

export const SESSION_COOKIE = 'eol_session';
const OAUTH_COOKIE = 'eol_oauth';
const CLAIM_COOKIE = 'eol_claim';
const AUTH_PATH = '/api/auth';

export const redirect = (to: string, cookies: string[] = []): Response => {
  const h = new Headers({ location: to, 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 303, headers: h });
};

export const dashOf = (d: AuthDeps) => d.dash ?? d.origin;
export const secure = (d: AuthDeps) => dashOf(d).startsWith('https://');
const redirectUri = (d: AuthDeps) => `${dashOf(d)}/api/auth/google/callback`;

export async function accountFromRequest(request: Request, core: Core): Promise<Account | null> {
  const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  // The page and its header both ask who is here.
  return once(`session ${token}`, () => core.accountForSession(token));
}

/**
 * GET /api/auth/status: tells the public site whether this browser is signed in. The session
 * cookie is host-only on the account origin, so the landing page on the main origin has to ask.
 * Only that one origin may read the answer, and it is a single yes or no.
 */
export async function sessionStatus(request: Request, d: AuthDeps): Promise<Response> {
  const signedIn = (await accountFromRequest(request, d.core)) !== null;
  return Response.json(
    { signedIn },
    {
      headers: {
        'cache-control': 'no-store',
        'access-control-allow-origin': d.origin,
        'access-control-allow-credentials': 'true',
        vary: 'origin',
      },
    },
  );
}

/** GET /api/auth/google/start[?claim=<code>] */
export async function startSignIn(request: Request, d: AuthDeps): Promise<Response> {
  if (!d.google) return redirect('/signin?error=not_configured');
  const url = new URL(request.url);
  const cookies: string[] = [];
  const claim = url.searchParams.get('claim');
  if (claim) {
    if (!(await d.core.peekClaimCode(claim))) return redirect('/signin?error=claim_invalid');
    cookies.push(
      setCookie(CLAIM_COOKIE, claim, { path: AUTH_PATH, maxAgeSeconds: 3600, secure: secure(d) }),
    );
  } else {
    // A claim started earlier and abandoned must not take over this plain sign-in.
    cookies.push(clearCookie(CLAIM_COOKIE, { path: AUTH_PATH, secure: secure(d) }));
  }
  const next = safeNext(url.searchParams.get('next'));
  const state = randomUrlSafe(24);
  const nonce = randomUrlSafe(24);
  const verifier = randomUrlSafe(48);
  cookies.push(
    setCookie(OAUTH_COOKIE, JSON.stringify({ state, nonce, verifier, next }), {
      path: AUTH_PATH,
      maxAgeSeconds: 600,
      secure: secure(d),
    }),
  );
  return redirect(
    buildAuthUrl({
      clientId: d.google.clientId,
      redirectUri: redirectUri(d),
      state,
      nonce,
      challenge: await pkceChallenge(verifier),
    }),
    cookies,
  );
}

/** GET /api/auth/google/callback */
export async function finishSignIn(request: Request, d: AuthDeps): Promise<Response> {
  const sec = secure(d);
  const clear = [
    clearCookie(OAUTH_COOKIE, { path: AUTH_PATH, secure: sec }),
    clearCookie(CLAIM_COOKIE, { path: AUTH_PATH, secure: sec }),
  ];
  if (!d.google) return redirect('/signin?error=not_configured', clear);
  const url = new URL(request.url);
  const jar = parseCookies(request.headers.get('cookie'));
  let saved: { state?: string; nonce?: string; verifier?: string; next?: string } = {};
  try {
    saved = JSON.parse(jar[OAUTH_COOKIE] ?? '{}');
  } catch {
    /* treated as missing below */
  }
  const code = url.searchParams.get('code');
  if (
    url.searchParams.get('error') ||
    !code ||
    !saved.state ||
    !saved.nonce ||
    !saved.verifier ||
    url.searchParams.get('state') !== saved.state
  ) {
    return redirect('/signin?error=failed', clear);
  }

  let account: Account;
  try {
    const idToken = await exchangeCode({
      fetch: d.fetch ?? fetch,
      clientId: d.google.clientId,
      clientSecret: d.google.clientSecret,
      redirectUri: redirectUri(d),
      code,
      verifier: saved.verifier,
    });
    const id = parseIdToken(idToken, {
      clientId: d.google.clientId,
      nonce: saved.nonce,
      nowMs: (d.now ?? Date.now)(),
    });
    account = await d.core.upsertAccount({ googleSub: id.sub, email: id.email, name: id.name });
  } catch {
    return redirect('/signin?error=failed', clear);
  }

  const session = await d.core.createSession(account.id);
  const cookies = [
    ...clear,
    setCookie(SESSION_COOKIE, session.token, {
      maxAgeSeconds: (session.expiresAt - (d.now ?? Date.now)()) / 1000,
      secure: sec,
    }),
  ];
  const claim = jar[CLAIM_COOKIE];
  if (claim) {
    try {
      const site = await d.core.claimSite(claim, account.id);
      return redirect(`/dashboard/${site.id}?claimed=1`, cookies);
    } catch (e) {
      return redirect(`/dashboard?claim=${claimError(e)}`, cookies);
    }
  }
  return redirect(safeNext(saved.next) ?? '/dashboard', cookies);
}

/** POST /api/auth/signout */
export async function signOut(request: Request, d: AuthDeps): Promise<Response> {
  const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  if (token) await d.core.deleteSession(token);
  return redirect('/', [clearCookie(SESSION_COOKIE, { secure: secure(d) })]);
}

/**
 * POST from the claim page or the dashboard by someone who is already signed in: attach the
 * site to that account without another sign-in round trip. Same-origin only (CSRF).
 */
export async function claimForSignedIn(
  request: Request,
  d: AuthDeps,
  input: string,
): Promise<Response> {
  if (!isSameOrigin(request, dashOf(d))) return new Response('Forbidden', { status: 403 });
  const account = await accountFromRequest(request, d.core);
  const code = claimCodeFrom(input);
  if (!account) {
    return redirect(code ? `/claim?c=${encodeURIComponent(code)}` : '/signin');
  }
  if (!code) return redirect('/dashboard?claim=failed');
  try {
    const site = await d.core.claimSite(code, account.id);
    return redirect(`/dashboard/${site.id}?claimed=1`);
  } catch (e) {
    const mine = await d.core.claimedSiteOf(code, account.id);
    return redirect(mine ? `/dashboard/${mine.id}` : `/dashboard?claim=${claimError(e)}`);
  }
}
