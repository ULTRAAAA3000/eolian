import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { createCmsExtension } from '../src/lib/cms/mcp';
import { handleMcpRequest } from '../src/lib/doctor/mcp';
import { MemoryStore } from '../src/lib/doctor/store';
import {
  authServerMetadata,
  parseAuthorizeRequest,
  protectedResourceMetadata,
  redirectBack,
  sameRedirect,
  REGISTER_POLICY,
  register,
  token,
  unauthorized,
  type OAuthDeps,
} from '../src/lib/oauth/http';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';
const verifier = 'q'.repeat(60);
const challenge = async () =>
  btoa(
    String.fromCharCode(
      ...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
    ),
  )
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const store = new MemoryStore();
  const deps: OAuthDeps = { core, origin: ORIGIN, store };
  const me = await core.upsertAccount({ googleSub: 'g1', email: 'me@x.io' });
  return { core, deps, store, me };
}

const post = (path: string, body: string | object, type = 'application/x-www-form-urlencoded') =>
  new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

async function connect(deps: OAuthDeps, accountId: string, siteId: string | null = null) {
  const reg = await register(
    post(
      '/oauth/register',
      { client_name: 'Claude', redirect_uris: ['https://claude.ai/cb'] },
      'application/json',
    ),
    deps,
  );
  expect(reg.status).toBe(201);
  const client = (await reg.json()) as { client_id: string };
  const params = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: 'https://claude.ai/cb',
    response_type: 'code',
    code_challenge: await challenge(),
    code_challenge_method: 'S256',
    state: 'st',
  });
  const parsed = await parseAuthorizeRequest(params, deps.core);
  if (!parsed.ok) throw new Error(parsed.fatal);
  const code = await deps.core.createAuthCode({
    clientId: parsed.req.clientId,
    accountId,
    siteId,
    redirectUri: parsed.req.redirectUri,
    codeChallenge: parsed.req.codeChallenge,
  });
  const res = await token(
    post(
      '/oauth/token',
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: client.client_id,
        redirect_uri: 'https://claude.ai/cb',
        code_verifier: verifier,
      }).toString(),
    ),
    deps,
  );
  return { client, res, parsed };
}

describe('oauth http', () => {
  it('publishes discovery metadata that points at the account endpoint', () => {
    expect(protectedResourceMetadata(ORIGIN)).toMatchObject({
      resource: `${ORIGIN}/mcp/account`,
      authorization_servers: [ORIGIN],
    });
    expect(authServerMetadata(ORIGIN)).toMatchObject({
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      registration_endpoint: `${ORIGIN}/oauth/register`,
    });
  });

  it('registers clients, rejects bad redirect URIs and rate limits', async () => {
    const { deps } = await world();
    const bad = await register(
      post('/oauth/register', { redirect_uris: ['http://evil.test/cb'] }, 'application/json'),
      deps,
    );
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'invalid_redirect_uri' });
    expect(
      (await register(post('/oauth/register', 'not json', 'application/json'), deps)).status,
    ).toBe(400);
    let last = 201;
    for (let i = 0; i < REGISTER_POLICY.limit; i++) {
      last = (
        await register(
          post('/oauth/register', { redirect_uris: ['https://a.test/cb'] }, 'application/json'),
          deps,
        )
      ).status;
    }
    expect(last).toBe(429);
  });

  it('runs the code and refresh flows through the token endpoint', async () => {
    const { deps, me } = await world();
    const { client, res } = await connect(deps, me.id);
    expect(res.status).toBe(200);
    const t = (await res.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
    };
    expect(t).toMatchObject({ token_type: 'Bearer', expires_in: 3600 });
    expect(res.headers.get('cache-control')).toBe('no-store');
    const refreshed = await token(
      post(
        '/oauth/token',
        new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: t.refresh_token,
          client_id: client.client_id,
        }).toString(),
      ),
      deps,
    );
    expect(refreshed.status).toBe(200);
    const again = await token(
      post(
        '/oauth/token',
        new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: t.refresh_token,
          client_id: client.client_id,
        }).toString(),
      ),
      deps,
    );
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ error: 'invalid_grant' });
    const unknown = await token(
      post('/oauth/token', 'grant_type=refresh_token&client_id=nope&refresh_token=x'),
      deps,
    );
    expect(unknown.status).toBe(401);
    expect(
      await (
        await token(post('/oauth/token', `grant_type=password&client_id=${client.client_id}`), deps)
      ).json(),
    ).toMatchObject({ error: 'unsupported_grant_type' });
  });

  it('refuses authorization requests that could be abused, without redirecting', async () => {
    const { deps } = await world();
    const reg = (await (
      await register(
        post('/oauth/register', { redirect_uris: ['https://claude.ai/cb'] }, 'application/json'),
        deps,
      )
    ).json()) as { client_id: string };
    const base = {
      client_id: reg.client_id,
      redirect_uri: 'https://claude.ai/cb',
      response_type: 'code',
      code_challenge: await challenge(),
      code_challenge_method: 'S256',
    };
    const ok = await parseAuthorizeRequest(new URLSearchParams(base), deps.core);
    expect(ok.ok).toBe(true);
    for (const over of [
      { client_id: 'unknown' },
      { redirect_uri: 'https://evil.test/cb' },
      { response_type: 'token' },
      { code_challenge_method: 'plain' },
      { code_challenge: 'short' },
    ]) {
      expect(
        (await parseAuthorizeRequest(new URLSearchParams({ ...base, ...over }), deps.core)).ok,
      ).toBe(false);
    }
    if (ok.ok) {
      const r = redirectBack({ ...ok.req, state: 'abc' }, { error: 'access_denied' });
      expect(r.headers.get('location')).toBe('https://claude.ai/cb?error=access_denied&state=abc');
    }
    expect(unauthorized(ORIGIN).headers.get('www-authenticate')).toContain(
      '/.well-known/oauth-protected-resource',
    );
  });
});

describe('MCP with an account token', () => {
  async function rpcFor(core: ReturnType<typeof createCore>, access: string | null) {
    const store = new MemoryStore();
    const ext = createCmsExtension({ core, origin: ORIGIN, store });
    let n = 0;
    return async (name: string, args: Record<string, unknown> = {}) => {
      const res = await handleMcpRequest(
        new Request(`${ORIGIN}/mcp/account`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(access ? { authorization: `Bearer ${access}` } : {}),
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: ++n,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        }),
        { store },
        ext,
      );
      return (
        (await res.json()) as {
          result: {
            isError?: boolean;
            content: { text: string }[];
            structuredContent?: Record<string, unknown>;
          };
        }
      ).result;
    };
  }

  it('creates owned sites, needs no site token and picks sites by name or id', async () => {
    const { core, deps, me } = await world();
    const { res } = await connect(deps, me.id);
    const access = ((await res.json()) as { access_token: string }).access_token;
    const call = await rpcFor(core, access);

    const created = await call('site_create', { name: 'Cafe' });
    expect(created.isError).toBeFalsy();
    expect(created.structuredContent).not.toHaveProperty('siteToken');
    const siteId = (created.structuredContent!.site as { id: string }).id;
    expect((await core.getSite(siteId)).status).toBe('claimed');
    expect((await core.getSite(siteId)).accountId).toBe(me.id);

    // exactly one site: no "site" argument needed
    expect((await call('files_list')).isError).toBeFalsy();
    await call('site_create', { name: 'Second' });
    const ambiguous = await call('files_list');
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.content[0]!.text).toContain('Several sites');
    expect((await call('files_list', { site: siteId })).isError).toBeFalsy();
    expect((await call('site_claim_link', { site: siteId })).content[0]!.text).toContain(
      'already has an owner',
    );
  });

  it('keeps accounts apart and honours a single-site grant', async () => {
    const { core, deps, me } = await world();
    const other = await core.upsertAccount({ googleSub: 'g2', email: 'o@x.io' });
    const theirs = await core.createSite({ name: 'Theirs', accountId: other.id });
    const mine = await core.createSite({ name: 'Mine', accountId: me.id });
    const spare = await core.createSite({ name: 'Spare', accountId: me.id });

    const all = ((await (await connect(deps, me.id)).res.json()) as { access_token: string })
      .access_token;
    const callAll = await rpcFor(core, all);
    expect((await callAll('files_list', { site: theirs.id })).isError).toBe(true);

    const one = (
      (await (await connect(deps, me.id, mine.id)).res.json()) as { access_token: string }
    ).access_token;
    const callOne = await rpcFor(core, one);
    expect((await callOne('files_list')).isError).toBeFalsy(); // only Mine is visible, so no ambiguity
    expect((await callOne('files_list', { site: spare.id })).isError).toBe(true);
    const create = await callOne('site_create', { name: 'More' });
    expect(create.isError).toBe(true);
    expect(create.content[0]!.text).toContain('limited to one site');
  });

  it('treats an invalid or revoked access token like no token', async () => {
    const { core, deps, me } = await world();
    const { res } = await connect(deps, me.id);
    const access = ((await res.json()) as { access_token: string }).access_token;
    const grant = (await core.listGrants(me.id))[0]!;
    await core.revokeGrant(me.id, grant.id);
    const call = await rpcFor(core, access);
    const r = await call('files_list');
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain('invalid, revoked');
  });
});

describe('what hosted and desktop clients need', () => {
  it('accepts any port on a loopback redirect, and nothing else different', () => {
    expect(sameRedirect('http://localhost:3118/callback', 'http://localhost:51000/callback')).toBe(
      true,
    );
    expect(sameRedirect('http://127.0.0.1/callback', 'http://127.0.0.1:8787/callback')).toBe(true);
    expect(sameRedirect('http://localhost/callback', 'http://localhost:1/other')).toBe(false);
    expect(sameRedirect('http://localhost/callback', 'http://evil.example/callback')).toBe(false);
    expect(sameRedirect('https://claude.ai/cb', 'https://claude.ai:444/cb')).toBe(false);
  });

  it('lets many connections register from one shared address', async () => {
    const { deps } = await world();
    for (let i = 0; i < 50; i++) {
      const res = await register(
        post(
          '/oauth/register',
          { client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] },
          'application/json',
        ),
        deps,
      );
      expect(res.status).toBe(201);
    }
  });
});
