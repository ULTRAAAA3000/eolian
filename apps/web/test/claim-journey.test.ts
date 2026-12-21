import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { claimForSignedIn, type AuthDeps } from '../src/lib/auth/flow';
import { claimCodeFrom } from '../src/lib/auth/next';
import { createCmsExtension } from '../src/lib/cms/mcp';
import { handleMcpRequest } from '../src/lib/doctor/mcp';
import { MemoryStore } from '../src/lib/doctor/store';
import { sqliteD1 } from './support';

/**
 * The journey that broke in production: an agent publishes without an account, the owner
 * gets a claim link and finds the site in the dashboard. Every step is checked through the
 * same entry points the Worker uses.
 */

const ORIGIN = 'https://eolian.test';
const DASH = 'https://dash.eolian.test';
const HTML =
  '<!doctype html><html lang="en"><head><title>Cafe</title><meta name="description" content="x"></head><body><h1>Hi</h1></body></html>';

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const store = new MemoryStore();
  const ext = createCmsExtension({ core, origin: ORIGIN, dashOrigin: DASH, store });
  let n = 0;
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await handleMcpRequest(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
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
    return ((await res.json()) as { result: any }).result; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const deps: AuthDeps = { core, origin: ORIGIN, dash: DASH };
  return { core, call, deps, db };
}

async function publishAnonymously(call: Awaited<ReturnType<typeof world>>['call']) {
  const created = await call('site_create', { name: 'Cafe' });
  const token = created.structuredContent.siteToken as string;
  await call('draft_write', {
    site_token: token,
    files: [
      { path: 'index.html', content: HTML },
      { path: 'site.json', content: '{"name":"Cafe"}' },
    ],
  });
  const pub = await call('publish', { site_token: token, message: 'Launch' });
  return { created, token, pub };
}

describe('agent to dashboard journey', () => {
  it('structured results carry everything the agent must tell the owner', async () => {
    const { call } = await world();
    const { created, pub } = await publishAnonymously(call);
    // Clients that show only structuredContent still get the text, the rules and the URLs.
    expect(created.structuredContent.message).toContain('Site created');
    expect(created.structuredContent.rules).toContain('Eolian site rules');
    expect(created.structuredContent.site.expiresAt).toMatch(/^\d{4}-/);
    expect(created.structuredContent.liveUrl).toBe(
      `${ORIGIN}/s/${created.structuredContent.site.slug}/`,
    );
    expect(pub.isError).toBeUndefined();
    expect(pub.structuredContent.liveUrl).toBe(created.structuredContent.liveUrl);
    expect(pub.structuredContent.claimUrl).toMatch(
      new RegExp(`^${DASH.replace(/\./g, '\\.')}/claim\\?c=clm_`),
    );
    expect(pub.structuredContent.message).toContain(pub.structuredContent.claimUrl);
    expect(pub.content[0].text).toContain(pub.structuredContent.claimUrl);
  });

  it('the claim link from publish still works hours later, not just for an hour', async () => {
    const { core, call, db } = await world();
    const { pub, created } = await publishAnonymously(call);
    const code = claimCodeFrom(pub.structuredContent.claimUrl)!;
    const site = await core.peekClaimCode(code);
    expect(site?.id).toBe(created.structuredContent.site.id);
    const row = await db
      .prepare('SELECT expires_at FROM claim_codes')
      .first<{ expires_at: number }>();
    // The link lives exactly as long as the unclaimed site (48 hours), not one hour.
    expect(row!.expires_at).toBe(site!.expiresAt);
  });

  it('a signed-in owner claims with one click and the site appears in the dashboard', async () => {
    const { core, call, deps } = await world();
    const { pub, created, token } = await publishAnonymously(call);
    const account = await core.upsertAccount({ googleSub: 'g-1', email: 'owner@example.com' });
    const session = await core.createSession(account.id);
    expect(await core.listSitesForAccount(account.id)).toHaveLength(0);

    const res = await claimForSignedIn(
      new Request(`${DASH}/claim`, {
        method: 'POST',
        headers: { origin: DASH, cookie: `eol_session=${session.token}` },
      }),
      deps,
      pub.structuredContent.claimUrl,
    );
    const siteId = created.structuredContent.site.id;
    expect(res.headers.get('location')).toBe(`/dashboard/${siteId}?claimed=1`);
    const mine = await core.listSitesForAccount(account.id);
    expect(mine.map((s) => s.id)).toEqual([siteId]);
    expect(mine[0]!.expiresAt).toBeNull();

    // The agent that built it keeps working, and no longer hands out claim links.
    const again = await call('publish', { site_token: token, message: 'Nothing new' });
    expect(again.structuredContent?.claimUrl).toBeUndefined();
    const link = await call('site_claim_link', { site_token: token });
    expect(link.structuredContent.claimed).toBe(true);
  });

  it('the dashboard form accepts a pasted link or a bare code; bad input fails softly', async () => {
    const { core, call, deps } = await world();
    const { pub } = await publishAnonymously(call);
    const account = await core.upsertAccount({ googleSub: 'g-2', email: 'b@example.com' });
    const session = await core.createSession(account.id);
    const req = () =>
      new Request(`${DASH}/dashboard`, {
        method: 'POST',
        headers: { origin: DASH, cookie: `eol_session=${session.token}` },
      });
    const bad = await claimForSignedIn(req(), deps, 'not a link');
    expect(bad.headers.get('location')).toBe('/dashboard?claim=failed');
    const ok = await claimForSignedIn(
      req(),
      deps,
      `  ${claimCodeFrom(pub.structuredContent.claimUrl)}  `,
    );
    expect(ok.headers.get('location')).toMatch(/^\/dashboard\/site_.+\?claimed=1$/);
    const used = await claimForSignedIn(req(), deps, pub.structuredContent.claimUrl);
    // Reopening a used link leads to the owner's site; for anyone else it is an error.
    expect(used.headers.get('location')).toMatch(/^\/dashboard\/site_/);
    const other = await core.upsertAccount({ googleSub: 'g-3', email: 'c@example.com' });
    const otherSession = await core.createSession(other.id);
    const stolen = await claimForSignedIn(
      new Request(`${DASH}/dashboard`, {
        method: 'POST',
        headers: { origin: DASH, cookie: `eol_session=${otherSession.token}` },
      }),
      deps,
      pub.structuredContent.claimUrl,
    );
    expect(stolen.headers.get('location')).toBe('/dashboard?claim=failed');
  });

  it('refuses cross-site posts and sends signed-out visitors to sign in with the code', async () => {
    const { call, deps } = await world();
    const { pub } = await publishAnonymously(call);
    const evil = await claimForSignedIn(
      new Request(`${DASH}/claim`, { method: 'POST', headers: { origin: 'https://evil.test' } }),
      deps,
      pub.structuredContent.claimUrl,
    );
    expect(evil.status).toBe(403);
    const anon = await claimForSignedIn(
      new Request(`${DASH}/claim`, { method: 'POST', headers: { origin: DASH } }),
      deps,
      pub.structuredContent.claimUrl,
    );
    expect(anon.headers.get('location')).toMatch(/^\/claim\?c=clm_/);
  });

  it('form_snippet works and points at the form endpoint on the main origin', async () => {
    const { call } = await world();
    const { token, created } = await publishAnonymously(call);
    const r = await call('form_snippet', { site_token: token, name: 'contact' });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent.action).toBe(
      `${ORIGIN}/f/${created.structuredContent.site.slug}/contact`,
    );
    expect(r.structuredContent.message).toContain('not claimed yet');
  });
});
