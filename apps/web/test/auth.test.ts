import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { isSameOrigin, parseCookies } from '../src/lib/auth/cookies';
import {
  accountFromRequest,
  finishSignIn,
  sessionStatus,
  signOut,
  startSignIn,
  type AuthDeps,
} from '../src/lib/auth/flow';
import { buildAuthUrl, parseIdToken, pkceChallenge } from '../src/lib/auth/google';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';
const CLIENT = { clientId: 'cid.apps.googleusercontent.com', clientSecret: 'shh' };
const NOW = 1_800_000_000_000;

const b64 = (o: unknown) =>
  btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const idToken = (c: Record<string, unknown>) => `h.${b64(c)}.s`;
const goodClaims = (nonce: string, over: Record<string, unknown> = {}) => ({
  iss: 'https://accounts.google.com',
  aud: CLIENT.clientId,
  exp: NOW / 1000 + 600,
  nonce,
  sub: 'g-123',
  email: 'owner@example.com',
  email_verified: true,
  name: 'Owner',
  ...over,
});

async function world(over: Partial<AuthDeps> = {}) {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const deps: AuthDeps = { core, origin: ORIGIN, google: CLIENT, now: () => NOW, ...over };
  return { core, deps };
}

const cookiesOf = (res: Response) =>
  res.headers.getSetCookie().map((c) => [c.split('=')[0]!, c] as const);
const cookieHeader = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='))
    .join('; ');

/** Walks start -> Google -> callback with a fake Google that issues `claims`. */
async function signIn(
  deps: AuthDeps,
  opts: { claim?: string; claims?: (nonce: string) => Record<string, unknown> } = {},
) {
  const start = await startSignIn(
    new Request(`${ORIGIN}/api/auth/google/start${opts.claim ? `?claim=${opts.claim}` : ''}`),
    deps,
  );
  const auth = new URL(start.headers.get('location')!);
  const nonce = auth.searchParams.get('nonce')!;
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    const body = new URLSearchParams(init.body as URLSearchParams);
    expect(body.get('client_secret')).toBe(CLIENT.clientSecret);
    expect(body.get('code_verifier')).toBeTruthy();
    return Response.json({ id_token: idToken((opts.claims ?? goodClaims)(nonce)) });
  }) as unknown as typeof fetch;
  const callback = await finishSignIn(
    new Request(
      `${ORIGIN}/api/auth/google/callback?code=abc&state=${auth.searchParams.get('state')}`,
      {
        headers: { cookie: cookieHeader(start) },
      },
    ),
    { ...deps, fetch: fakeFetch },
  );
  return { start, auth, callback };
}

describe('google helpers', () => {
  it('builds a PKCE authorization URL', async () => {
    const challenge = await pkceChallenge('verifier');
    const u = new URL(
      buildAuthUrl({
        clientId: 'c',
        redirectUri: `${ORIGIN}/cb`,
        state: 's',
        nonce: 'n',
        challenge,
      }),
    );
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      response_type: 'code',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
      code_challenge: challenge,
    });
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('validates id token claims', () => {
    const e = { clientId: CLIENT.clientId, nonce: 'n1', nowMs: NOW };
    expect(parseIdToken(idToken(goodClaims('n1')), e)).toEqual({
      sub: 'g-123',
      email: 'owner@example.com',
      name: 'Owner',
    });
    for (const bad of [
      { iss: 'https://evil.example' },
      { aud: 'someone-else' },
      { exp: NOW / 1000 - 1 },
      { nonce: 'other' },
      { email_verified: false },
      { sub: '' },
    ]) {
      expect(() => parseIdToken(idToken(goodClaims('n1', bad)), e)).toThrow();
    }
    expect(() => parseIdToken('garbage', e)).toThrow();
  });
});

describe('cookies', () => {
  it('parses cookies and checks origins', () => {
    expect(parseCookies('a=1; b=x%20y; a=2')).toEqual({ a: '1', b: 'x y' });
    const r = (h: Record<string, string>) => new Request(ORIGIN, { method: 'POST', headers: h });
    expect(isSameOrigin(r({ origin: ORIGIN }), ORIGIN)).toBe(true);
    expect(isSameOrigin(r({ origin: 'https://evil.test' }), ORIGIN)).toBe(false);
    expect(isSameOrigin(r({ 'sec-fetch-site': 'cross-site' }), ORIGIN)).toBe(false);
    expect(isSameOrigin(r({}), ORIGIN)).toBe(false);
    // Firefox sends "Origin: null" under a no-referrer policy: Fetch Metadata decides then.
    expect(isSameOrigin(r({ origin: 'null', 'sec-fetch-site': 'same-origin' }), ORIGIN)).toBe(true);
    expect(isSameOrigin(r({ origin: 'null', 'sec-fetch-site': 'cross-site' }), ORIGIN)).toBe(false);
    expect(isSameOrigin(r({ origin: 'null' }), ORIGIN)).toBe(false);
  });
});

describe('sign-in flow', () => {
  it('returns to the consent page after sign-in, but never to arbitrary addresses', async () => {
    const { deps } = await world();
    const walk = async (next: string) => {
      const start = await startSignIn(
        new Request(`${ORIGIN}/api/auth/google/start?next=${encodeURIComponent(next)}`),
        deps,
      );
      const auth = new URL(start.headers.get('location')!);
      const f = (async () =>
        Response.json({
          id_token: idToken(goodClaims(auth.searchParams.get('nonce')!)),
        })) as unknown as typeof fetch;
      return finishSignIn(
        new Request(
          `${ORIGIN}/api/auth/google/callback?code=a&state=${auth.searchParams.get('state')}`,
          { headers: { cookie: cookieHeader(start) } },
        ),
        { ...deps, fetch: f },
      );
    };
    const good = '/oauth/authorize?client_id=cli_1&state=x';
    expect((await walk(good)).headers.get('location')).toBe(good);
    for (const bad of [
      'https://evil.test/',
      '//evil.test',
      '/dashboard',
      '/oauth/authorize',
      '/oauth/authorize?x= y',
    ]) {
      expect((await walk(bad)).headers.get('location')).toBe('/dashboard');
    }
  });

  it('signs a person in, creates the account and a hardened session cookie', async () => {
    const { deps, core } = await world();
    const { start, callback } = await signIn(deps);
    const oauth = cookiesOf(start).find(([n]) => n === 'eol_oauth')![1];
    expect(oauth).toMatch(/HttpOnly/);
    expect(oauth).toMatch(/SameSite=Lax/);
    expect(oauth).toMatch(/Path=\/api\/auth/);
    expect(callback.status).toBe(303);
    expect(callback.headers.get('location')).toBe('/dashboard');
    const session = cookiesOf(callback).find(([n]) => n === 'eol_session')![1];
    expect(session).toMatch(/HttpOnly; SameSite=Lax; Secure|Secure/);
    const account = await accountFromRequest(
      new Request(ORIGIN, { headers: { cookie: session.split(';')[0]! } }),
      core,
    );
    expect(account).toMatchObject({ email: 'owner@example.com', name: 'Owner' });
  });

  it('claims the site from the claim link in the same trip', async () => {
    const { deps, core } = await world();
    const site = await core.createSite({ name: 'Anon' });
    const code = await core.createClaimCode(site.id);
    const { callback } = await signIn(deps, { claim: code });
    expect(callback.headers.get('location')).toBe(`/dashboard/${site.id}?claimed=1`);
    const s = await core.getSite(site.id);
    expect(s.status).toBe('claimed');
    expect(s.accountId).not.toBeNull();
    // the code is single use
    const again = await startSignIn(
      new Request(`${ORIGIN}/api/auth/google/start?claim=${code}`),
      deps,
    );
    expect(again.headers.get('location')).toBe('/signin?error=claim_invalid');
  });

  it('rejects an invalid claim link before leaving for Google', async () => {
    const { deps } = await world();
    const res = await startSignIn(
      new Request(`${ORIGIN}/api/auth/google/start?claim=clm_nope`),
      deps,
    );
    expect(res.headers.get('location')).toBe('/signin?error=claim_invalid');
  });

  it('fails closed on wrong state, wrong nonce, unverified email and missing config', async () => {
    const { deps, core } = await world();
    const start = await startSignIn(new Request(`${ORIGIN}/api/auth/google/start`), deps);
    const cookie = cookieHeader(start);
    const badState = await finishSignIn(
      new Request(`${ORIGIN}/api/auth/google/callback?code=x&state=wrong`, { headers: { cookie } }),
      deps,
    );
    expect(badState.headers.get('location')).toBe('/signin?error=failed');
    const noCookie = await finishSignIn(
      new Request(`${ORIGIN}/api/auth/google/callback?code=x&state=y`),
      deps,
    );
    expect(noCookie.headers.get('location')).toBe('/signin?error=failed');
    const denied = await finishSignIn(
      new Request(`${ORIGIN}/api/auth/google/callback?error=access_denied`),
      deps,
    );
    expect(denied.headers.get('location')).toBe('/signin?error=failed');

    for (const claims of [
      (n: string) => goodClaims(n, { email_verified: false }),
      () => goodClaims('not-the-nonce'),
    ]) {
      const { callback } = await signIn(deps, { claims });
      expect(callback.headers.get('location')).toBe('/signin?error=failed');
      expect(cookiesOf(callback).some(([n]) => n === 'eol_session')).toBe(false);
    }
    expect((await core.upsertAccount({ googleSub: 'g-123', email: 'a@b.co' })).id).toBeTruthy();

    const off = await startSignIn(new Request(`${ORIGIN}/api/auth/google/start`), {
      ...deps,
      google: undefined,
    });
    expect(off.headers.get('location')).toBe('/signin?error=not_configured');
  });

  it('signs out and kills the session server-side', async () => {
    const { deps, core } = await world();
    const { callback } = await signIn(deps);
    const cookie = cookieHeader(callback);
    const out = await signOut(
      new Request(`${ORIGIN}/api/auth/signout`, { method: 'POST', headers: { cookie } }),
      deps,
    );
    expect(out.headers.get('location')).toBe('/');
    expect(out.headers.getSetCookie()[0]).toMatch(/eol_session=;.*Max-Age=0/);
    expect(await accountFromRequest(new Request(ORIGIN, { headers: { cookie } }), core)).toBeNull();
  });
});

describe('account origin', () => {
  it('sends Google back to the dash origin and scopes the cookie to it', async () => {
    const { deps } = await world({ dash: 'https://dash.eolian.test' });
    const res = await startSignIn(
      new Request('https://dash.eolian.test/api/auth/google/start'),
      deps,
    );
    const to = new URL(res.headers.get('location')!);
    expect(to.searchParams.get('redirect_uri')).toBe(
      'https://dash.eolian.test/api/auth/google/callback',
    );
    const cookie = res.headers.getSetCookie().join(';');
    expect(cookie).toMatch(/Secure/);
    expect(cookie).not.toMatch(/Domain=/i);
  });
});

describe('session status for the public site', () => {
  const ask = (cookie = '') =>
    new Request(`${ORIGIN}/api/auth/status`, { headers: cookie ? { cookie } : {} });

  it('says no without a session and yes with one', async () => {
    const { deps } = await world();
    expect(await (await sessionStatus(ask(), deps)).json()).toEqual({ signedIn: false });
    const { callback } = await signIn(deps);
    const res = await sessionStatus(ask(cookieHeader(callback)), deps);
    expect(await res.json()).toEqual({ signedIn: true });
  });

  it('lets only the main origin read it, and is never cached', async () => {
    const { deps } = await world({ dash: 'https://dash.eolian.test' });
    const res = await sessionStatus(ask(), deps);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
