import { readBytes } from '../body';
import type { Core } from '@eolian/core';
import { CORS_HEADERS, json } from '../doctor/http';
import { consume, clientKey } from '../doctor/rate-limit';
import type { KeyValueStore } from '../doctor/store';

/**
 * HTTP side of the OAuth 2.1 authorization server used by MCP clients:
 * metadata (RFC 8414, RFC 9728), dynamic client registration (RFC 7591) and the token endpoint.
 * Public clients only (no client secret), PKCE S256 required. The authorization endpoint is a page.
 */

export interface OAuthDeps {
  core: Core;
  origin: string;
  store: KeyValueStore;
}

/** The MCP endpoint that requires sign-in. `/mcp` stays open for anonymous publishing. */
export const MCP_ACCOUNT_PATH = '/mcp/account';

export const protectedResourceMetadata = (origin: string) => ({
  resource: `${origin}${MCP_ACCOUNT_PATH}`,
  authorization_servers: [origin],
  bearer_methods_supported: ['header'],
  scopes_supported: ['mcp'],
  resource_name: 'Eolian',
});

/** The consent page lives on the account origin (`dash`); the API endpoints stay on `origin`. */
export const authServerMetadata = (origin: string, dash: string = origin) => ({
  issuer: origin,
  authorization_endpoint: `${dash}/oauth/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  registration_endpoint: `${origin}/oauth/register`,
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  scopes_supported: ['mcp'],
});

export const metadataResponse = (body: unknown) =>
  json(body, 200, { 'cache-control': 'public, max-age=300' });

const oauthError = (error: string, description: string, status = 400) =>
  json({ error, error_description: description }, status, { pragma: 'no-cache' });

/**
 * Per address. Hosted clients (claude.ai and the like) register once per new connection from a
 * handful of shared addresses, so this has to be far above what one person needs.
 */
export const REGISTER_POLICY = { scope: 'oauth-register', limit: 600, windowSeconds: 3600 };

/** POST /oauth/register */
export async function register(request: Request, d: OAuthDeps): Promise<Response> {
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  const rate = await consume(d.store, clientKey(request), REGISTER_POLICY);
  if (!rate.allowed) return oauthError('temporarily_unavailable', 'Too many registrations.', 429);
  let body: Record<string, unknown>;
  try {
    const bytes = await readBytes(request, 8192);
    if (!bytes) throw new Error('large');
    const text = new TextDecoder().decode(bytes);
    body = JSON.parse(text);
  } catch {
    return oauthError('invalid_client_metadata', 'Body must be JSON.');
  }
  try {
    const c = await d.core.registerClient({
      name: body.client_name,
      redirectUris: body.redirect_uris,
    });
    return json(
      {
        client_id: c.id,
        client_name: c.name,
        redirect_uris: c.redirectUris,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
      201,
    );
  } catch {
    return oauthError(
      'invalid_redirect_uri',
      'redirect_uris must be 1-5 https, loopback or app-scheme URIs.',
    );
  }
}

/** POST /oauth/token (application/x-www-form-urlencoded) */
export async function token(request: Request, d: OAuthDeps): Promise<Response> {
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  let form: URLSearchParams;
  try {
    const bytes = await readBytes(request, 8192);
    if (!bytes) throw new Error('large');
    const text = new TextDecoder().decode(bytes);
    form = new URLSearchParams(text);
  } catch {
    return oauthError('invalid_request', 'Bad body.');
  }
  const get = (k: string) => form.get(k) ?? '';
  const clientId = get('client_id');
  if (!(await d.core.getClient(clientId)))
    return oauthError('invalid_client', 'Unknown client.', 401);
  try {
    let t;
    if (get('grant_type') === 'authorization_code') {
      t = await d.core.exchangeCode({
        code: get('code'),
        clientId,
        redirectUri: get('redirect_uri'),
        codeVerifier: get('code_verifier'),
      });
    } else if (get('grant_type') === 'refresh_token') {
      t = await d.core.refresh({ refreshToken: get('refresh_token'), clientId });
    } else {
      return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
    }
    return json(
      {
        access_token: t.accessToken,
        token_type: 'Bearer',
        expires_in: t.expiresIn,
        refresh_token: t.refreshToken,
        scope: 'mcp',
      },
      200,
      { pragma: 'no-cache' },
    );
  } catch {
    return oauthError(
      'invalid_grant',
      'The code or refresh token is invalid, expired or already used.',
    );
  }
}

export interface AuthorizeRequest {
  clientId: string;
  clientName: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Exact match, except that a loopback redirect may use any port (RFC 8252 section 7.3): desktop
 * clients such as Claude Code listen on a new port each time they sign in.
 */
export function sameRedirect(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  try {
    const a = new URL(registered);
    const b = new URL(requested);
    if (a.protocol !== 'http:' || !LOOPBACK.includes(a.hostname)) return false;
    a.port = '';
    b.port = '';
    return a.href === b.href && !requested.includes('#');
  } catch {
    return false;
  }
}

/**
 * Validate an authorization request. Problems with the client or redirect URI must NOT redirect
 * (that would make us an open redirector), so they come back as `fatal`.
 */
export async function parseAuthorizeRequest(
  params: URLSearchParams,
  core: Core,
): Promise<{ ok: true; req: AuthorizeRequest } | { ok: false; fatal: string }> {
  const client = await core.getClient(params.get('client_id'));
  if (!client) return { ok: false, fatal: 'Unknown application.' };
  const redirectUri = params.get('redirect_uri') ?? '';
  if (!client.redirectUris.some((u) => sameRedirect(u, redirectUri)))
    return { ok: false, fatal: 'The redirect address is not registered for this application.' };
  if (params.get('response_type') !== 'code')
    return { ok: false, fatal: 'Unsupported response type.' };
  const challenge = params.get('code_challenge') ?? '';
  if (params.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
    return { ok: false, fatal: 'This application did not use PKCE (S256), which is required.' };
  }
  return {
    ok: true,
    req: {
      clientId: client.id,
      clientName: client.name,
      redirectUri,
      state: params.get('state') ?? '',
      codeChallenge: challenge,
    },
  };
}

export function redirectBack(req: AuthorizeRequest, extra: Record<string, string>): Response {
  const u = new URL(req.redirectUri);
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
  if (req.state) u.searchParams.set('state', req.state);
  return new Response(null, {
    status: 303,
    headers: { location: u.toString(), 'cache-control': 'no-store' },
  });
}

export const unauthorized = (origin: string): Response =>
  json(
    { error: 'unauthorized', error_description: 'Sign in to Eolian to use this endpoint.' },
    401,
    {
      'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    },
  );
