/**
 * Google sign-in (OpenID Connect, authorization code flow with PKCE). No library needed.
 *
 * The ID token is received directly from Google's token endpoint over TLS in exchange for our
 * one-time code and client secret, so (per OIDC Core 3.1.3.7) its signature need not be verified;
 * we still check issuer, audience, expiry, nonce and that the email is verified.
 */

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

export function randomUrlSafe(bytes = 32): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(d)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function buildAuthUrl(p: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  challenge: string;
}): string {
  const u = new URL(GOOGLE_AUTH_URL);
  u.search = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: p.state,
    nonce: p.nonce,
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return u.toString();
}

export async function exchangeCode(p: {
  fetch: typeof fetch;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  verifier: string;
}): Promise<string> {
  const res = await p.fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: p.code,
      client_id: p.clientId,
      client_secret: p.clientSecret,
      redirect_uri: p.redirectUri,
      code_verifier: p.verifier,
    }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
  const body = (await res.json()) as { id_token?: unknown };
  if (typeof body.id_token !== 'string') throw new Error('Google returned no id_token');
  return body.id_token;
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

export function parseIdToken(
  idToken: string,
  expect: { clientId: string; nonce: string; nowMs: number },
): GoogleIdentity {
  const part = idToken.split('.')[1];
  if (!part) throw new Error('Malformed id_token');
  let c: Record<string, unknown>;
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    c = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))));
  } catch {
    throw new Error('Malformed id_token');
  }
  if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') {
    throw new Error('Wrong issuer');
  }
  if (c.aud !== expect.clientId) throw new Error('Wrong audience');
  if (typeof c.exp !== 'number' || c.exp * 1000 <= expect.nowMs) throw new Error('Token expired');
  if (c.nonce !== expect.nonce) throw new Error('Wrong nonce');
  if (typeof c.sub !== 'string' || !c.sub) throw new Error('No subject');
  if (typeof c.email !== 'string' || c.email_verified !== true)
    throw new Error('Email not verified');
  return { sub: c.sub, email: c.email, name: typeof c.name === 'string' ? c.name : '' };
}
