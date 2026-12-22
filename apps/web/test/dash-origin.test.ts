import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { alreadySignedIn, claimCodeFrom, safeNext, signInPath } from '../src/lib/auth/next';
import { createCmsExtension } from '../src/lib/cms/mcp';
import { isForbiddenCrossSite } from '../src/lib/csrf';
import { handleMcpRequest } from '../src/lib/doctor/mcp';
import { MemoryStore } from '../src/lib/doctor/store';
import { dashParamId } from '../src/lib/hosts';
import { sqliteD1 } from './support';

describe('cross-site form guard', () => {
  const check = (url: string, headers: Record<string, string>, method = 'POST') =>
    isForbiddenCrossSite(new Request(url, { method, headers }), new URL(url));
  const form = { 'content-type': 'application/x-www-form-urlencoded' };
  const cross = { ...form, origin: 'https://cafe.eolian.fyi', 'sec-fetch-site': 'cross-site' };

  it('lets visitors of published sites and MCP clients post', () => {
    expect(check('https://eolian.app/f/cafe-1/contact', cross)).toBe(false);
    expect(check('https://eolian.app/oauth/token', cross)).toBe(false);
  });

  it('blocks cross-site posts to account pages, and lets our own through', () => {
    expect(check('https://dash.eolian.app/sites/site_1', cross)).toBe(true);
    expect(check('https://dash.eolian.app/claim', { ...form, origin: 'https://evil.test' })).toBe(
      true,
    );
    const own = { ...form, origin: 'https://dash.eolian.app', 'sec-fetch-site': 'same-origin' };
    expect(check('https://dash.eolian.app/claim', own)).toBe(false);
    expect(check('https://dash.eolian.app/claim', cross, 'GET')).toBe(false);
  });
});

describe('dashboard endpoints on either address', () => {
  it('finds the id in the internal and the public path', () => {
    const id = (u: string) => dashParamId(new URL(u, 'https://dash.eolian.app'));
    expect(id('/sites/site_1/export.tar')).toBe('site_1');
    expect(id('/dashboard/site_1/export.tar')).toBe('site_1');
    expect(id('/extensions/vane/callback?code=1')).toBe('vane');
    expect(id('/dashboard/extensions/gladnod/connect')).toBe('gladnod');
  });
});

describe('return address after sign-in', () => {
  it('accepts only our consent page and dashboard', () => {
    expect(safeNext('/dashboard/site_1/edit')).toBe('/dashboard/site_1/edit');
    expect(safeNext('/oauth/authorize?client_id=x')).toBe('/oauth/authorize?client_id=x');
    for (const bad of ['//evil.test', 'https://evil.test', '/dashboard//evil', '/admin', 5])
      expect(safeNext(bad)).toBeUndefined();
    expect(signInPath('/dashboard/site_1')).toBe('/signin?next=%2Fdashboard%2Fsite_1');
  });

  it('keeps the claim for someone who is already signed in', () => {
    const clm = `clm_${'a'.repeat(43)}`;
    expect(alreadySignedIn(new URLSearchParams({ claim: clm }))).toBe(`/claim?c=${clm}`);
    expect(alreadySignedIn(new URLSearchParams())).toBe('/dashboard');
  });
});

describe('signed-in agent and site deletion', () => {
  async function world() {
    const db = sqliteD1();
    await applyMigrations(db);
    const core = createCore({ db, blobs: new MemoryBlobStore() });
    const store = new MemoryStore();
    const account = await core.upsertAccount({ googleSub: 'g', email: 'o@example.com' });
    const connect = async (siteId: string | null) => {
      const redirectUri = 'https://client.test/cb';
      const client = await core.registerClient({ name: 'C', redirectUris: [redirectUri] });
      const codeVerifier = 'v'.repeat(50);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
      const code = await core.createAuthCode({
        clientId: client.id,
        accountId: account.id,
        siteId,
        redirectUri,
        codeChallenge: Buffer.from(digest).toString('base64url'),
      });
      return core.exchangeCode({ code, clientId: client.id, redirectUri, codeVerifier });
    };
    const ext = createCmsExtension({ core, origin: 'https://e.test', store, accountMode: true });
    const rpc = async (token: string, method: string, params: unknown) => {
      const res = await handleMcpRequest(
        new Request('https://e.test/mcp/account', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        }),
        { store },
        ext,
      );
      return ((await res.json()) as { result: any }).result; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    return { core, account, connect, rpc };
  }

  it('is not asked for site tokens and can add a site published anonymously', async () => {
    const { core, account, connect, rpc } = await world();
    const { accessToken } = await connect(null);
    const { tools } = await rpc(accessToken, 'tools/list', {});
    const asking = (tools as { name: string; inputSchema: { properties: object } }[])
      .filter((t) => 'site_token' in t.inputSchema.properties)
      .map((t) => t.name);
    expect(asking).toEqual(['site_add']);

    const anon = await core.createSite({ name: 'Anon' });
    const site_token = await core.issueSiteToken(anon.id);
    const add = { name: 'site_add', arguments: { site_token } };
    expect((await rpc(accessToken, 'tools/call', add)).structuredContent.site.id).toBe(anon.id);
    expect((await core.listSitesForAccount(account.id)).map((s) => s.id)).toEqual([anon.id]);
    expect((await rpc(accessToken, 'tools/call', add)).isError).toBeUndefined();
  });

  it('deleting a site never widens a connection that was limited to it', async () => {
    const { core, account, connect } = await world();
    const a = await core.createSite({ name: 'A', accountId: account.id });
    await core.createSite({ name: 'B', accountId: account.id });
    const { accessToken } = await connect(a.id);
    const other = await core.upsertAccount({ googleSub: 'z', email: 'z@example.com' });
    expect(await core.deleteSite(other.id, a.id)).toBeNull();
    expect(await core.deleteSite(account.id, a.id)).toEqual({ domains: [] });
    expect(await core.verifyAccess(accessToken)).toBeNull();
    expect((await core.listSitesForAccount(account.id)).map((s) => s.name)).toEqual(['B']);
  });

  it('reads a claim code out of whatever was pasted', () => {
    const code = `clm_${'x'.repeat(43)}`;
    expect(claimCodeFrom(`Open https://dash.eolian.app/claim?c=${code} now`)).toBe(code);
    expect(claimCodeFrom('nothing')).toBeNull();
  });
});
