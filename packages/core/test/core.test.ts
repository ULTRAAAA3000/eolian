import { PNG } from './fixtures';
import { describe, expect, it } from 'vitest';
import { slugify } from '../src/core';
import type { CoreError } from '../src';
import { PAGE, dec, enc, setup } from './helpers';

async function siteWithHome() {
  const s = await setup();
  const site = await s.core.createSite({ name: 'Blue Door Café', accountId: 'acc_1' });
  // These tests are about drafts and versions; approval has its own file.
  await s.core.setPublishMode(site.id, 'auto');
  await s.core.writeDraft(site.id, [
    {
      path: 'index.html',
      content: enc(
        PAGE('Home', '<a href="/about">About</a><link rel="stylesheet" href="style.css">'),
      ),
    },
    { path: 'about.html', content: enc(PAGE('About')) },
    { path: 'style.css', content: enc('body{background:url(bg.png)}') },
    { path: 'bg.png', content: PNG },
    { path: 'site.json', content: enc('{"name":"Blue Door"}') },
  ]);
  return { ...s, site };
}

describe('sites', () => {
  it('creates claimed and anonymous sites with unique slugs', async () => {
    const { core } = await setup();
    const a = await core.createSite({ name: 'Blue Door Café', accountId: 'acc' });
    const b = await core.createSite({ name: 'Blue Door Café' });
    expect(a.slug).toMatch(/^blue-door-cafe-[0-9a-f]{6}$/);
    expect(a.slug).not.toBe(b.slug);
    expect(a.status).toBe('claimed');
    expect(a.expiresAt).toBeNull();
    expect(b.status).toBe('anonymous');
    expect(b.expiresAt).toBeGreaterThan(b.createdAt);
    await expect(core.createSite({ name: '  ' })).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('draft and publish', () => {
  it('keeps live untouched until publish, then serves the new version', async () => {
    const { core, site } = await siteWithHome();
    expect(await core.listFiles(site.id, 'live')).toEqual([]);
    expect((await core.serve(site.id, '/')).status).toBe(404);
    expect((await core.serve(site.id, '/', { ref: 'draft' })).status).toBe(200);

    const { commit, warnings } = await core.publish(site.id, { message: 'First version' });
    expect(commit.seq).toBe(1);
    expect(commit.parentId).toBeNull();
    expect(warnings).toEqual([]);
    expect((await core.getSite(site.id)).liveCommitId).toBe(commit.id);
    expect(dec((await core.serve(site.id, '/')).body!)).toContain('<title>Home</title>');
    expect((await core.draftStatus(site.id)).exists).toBe(false);
  });

  it('applies the draft as an overlay on the previous version', async () => {
    const { core, site } = await siteWithHome();
    await core.publish(site.id, { message: 'v1' });
    await core.writeDraft(site.id, [
      { path: 'about.html', content: enc(PAGE('About us')) },
      { path: 'bg.png', delete: true },
    ]);
    await core.writeDraft(site.id, [{ path: 'style.css', content: enc('body{color:red}') }]);
    const st = await core.draftStatus(site.id);
    expect(st.changes).toEqual([
      { path: 'about.html', change: 'modified' },
      { path: 'bg.png', change: 'deleted' },
      { path: 'style.css', change: 'modified' },
    ]);
    // reading the draft sees the overlay, live still sees v1
    expect(dec(await core.readFile(site.id, 'about.html', 'draft'))).toContain('About us');
    expect(dec(await core.readFile(site.id, 'about.html', 'live'))).not.toContain('About us');
    const v2 = await core.publish(site.id, { message: 'Renamed About' });
    expect(v2.commit.seq).toBe(2);
    expect((await core.listFiles(site.id)).map((f) => f.path)).toEqual([
      'about.html',
      'index.html',
      'site.json',
      'style.css',
    ]);
  });

  it('refuses to publish without a draft or an empty site, and validates the message', async () => {
    const { core, site } = await siteWithHome();
    await expect(core.publish(site.id, { message: '  ' })).rejects.toMatchObject({
      code: 'invalid',
    });
    await core.publish(site.id, { message: 'v1' });
    await expect(core.publish(site.id, { message: 'again' })).rejects.toMatchObject({
      code: 'invalid',
    });
    await core.writeDraft(
      site.id,
      ['index.html', 'about.html', 'style.css', 'bg.png', 'site.json'].map((path) => ({
        path,
        delete: true as const,
      })),
    );
    await expect(core.publish(site.id, { message: 'wipe' })).rejects.toMatchObject({
      code: 'invalid',
    });
  });

  it('blocks publishing on failed checks and reports them', async () => {
    const { core, site } = await siteWithHome();
    await core.writeDraft(site.id, [
      { path: 'secret.txt', content: enc('key: ' + 'AKIA' + 'ABCDEFGHIJKLMNOP') },
      { path: 'index.html', content: enc(PAGE('Home', '<a href="/missing">x</a>')) },
    ]);
    const err = (await core.publish(site.id, { message: 'try' }).catch((e) => e)) as CoreError;
    expect(err.code).toBe('blocked');
    expect(err.findings?.map((f) => f.code)).toEqual(expect.arrayContaining(['C-001', 'C-003']));
    expect((await core.getSite(site.id)).liveCommitId).toBeNull();
    // fixing the draft unblocks it
    await core.writeDraft(site.id, [
      { path: 'secret.txt', delete: true },
      { path: 'index.html', content: enc(PAGE('Home')) },
    ]);
    // about.html etc. still reference nothing broken
    const { commit } = await core.publish(site.id, { message: 'fixed' });
    expect(commit.seq).toBe(1);
  });

  it('detects a stale draft after live moved, and rebase fixes it', async () => {
    const { core, site } = await siteWithHome();
    const v1 = (await core.publish(site.id, { message: 'v1' })).commit;
    await core.writeDraft(site.id, [{ path: 'about.html', content: enc(PAGE('B')) }]);
    await core.writeDraft(site.id, [{ path: 'style.css', content: enc('a{}') }]);
    // somebody else publishes in between (second writer is simulated through a new draft+publish)
    // -> emulate by rolling back to v1 after publishing v2 from a second state
    await core.publish(site.id, { message: 'v2' });
    await core.writeDraft(site.id, [{ path: 'about.html', content: enc(PAGE('C')) }]);
    await core.rollback(site.id, { toCommitId: v1.id });
    expect((await core.draftStatus(site.id)).stale).toBe(true);
    await expect(core.publish(site.id, { message: 'x' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await core.rebaseDraft(site.id);
    expect((await core.draftStatus(site.id)).stale).toBe(false);
    expect((await core.publish(site.id, { message: 'x' })).commit.seq).toBe(4);
  });

  it('does not move live when a draft changes during publish (CAS on rev)', async () => {
    const { core, site, db } = await siteWithHome();
    // Simulate a concurrent writer by bumping the draft rev between check and commit.
    const realBatch = db.batch.bind(db);
    db.batch = async (list) => {
      await db.prepare(`UPDATE drafts SET rev = rev + 1 WHERE site_id = ?`).bind(site.id).run();
      return realBatch(list);
    };
    await expect(core.publish(site.id, { message: 'race' })).rejects.toMatchObject({
      code: 'conflict',
    });
    expect((await core.getSite(site.id)).liveCommitId).toBeNull();
    expect((await core.history(site.id)).commits).toEqual([]);
  });

  it('discards a draft without touching live', async () => {
    const { core, site } = await siteWithHome();
    await core.publish(site.id, { message: 'v1' });
    await core.writeDraft(site.id, [{ path: 'about.html', content: enc(PAGE('Z')) }]);
    await core.discardDraft(site.id);
    expect((await core.draftStatus(site.id)).exists).toBe(false);
    expect(dec(await core.readFile(site.id, 'about.html'))).toContain('<title>About</title>');
  });
});

describe('history and rollback', () => {
  it('records versions, restores an old one as a new commit, and can undo it', async () => {
    const { core, site } = await siteWithHome();
    const v1 = (await core.publish(site.id, { message: 'v1' })).commit;
    await core.writeDraft(site.id, [{ path: 'about.html', content: enc(PAGE('About v2')) }]);
    const v2 = (await core.publish(site.id, { message: 'v2' })).commit;
    expect(v2.parentId).toBe(v1.id);

    const r = await core.rollback(site.id, { toCommitId: v1.id });
    expect(r).toMatchObject({ seq: 3, kind: 'rollback', restoredFrom: v1.id, parentId: v2.id });
    expect(dec(await core.readFile(site.id, 'about.html'))).toContain('<title>About</title>');

    const h = await core.history(site.id);
    expect(h.commits.map((c) => [c.seq, c.isLive])).toEqual([
      [3, true],
      [2, false],
      [1, false],
    ]);

    await core.rollback(site.id, { toCommitId: v2.id }); // undo the rollback
    expect(dec(await core.readFile(site.id, 'about.html'))).toContain('About v2');
    expect((await core.history(site.id, { limit: 2 })).hasMore).toBe(true);
  });

  it('rejects rolling back to the live or a foreign version', async () => {
    const { core, site } = await siteWithHome();
    const v1 = (await core.publish(site.id, { message: 'v1' })).commit;
    await expect(core.rollback(site.id, { toCommitId: v1.id })).rejects.toMatchObject({
      code: 'invalid',
    });
    const other = await core.createSite({ name: 'Other', accountId: 'a' });
    await expect(core.rollback(other.id, { toCommitId: v1.id })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('storage', () => {
  it('stores identical content once per site and never shares across sites', async () => {
    const { core, blobs, site } = await siteWithHome();
    const other = await core.createSite({ name: 'Other', accountId: 'a' });
    await core.writeDraft(site.id, [{ path: 'copy.html', content: enc(PAGE('About')) }]); // same as about.html
    const keys = [...blobs.map.keys()];
    expect(keys.filter((k) => k.startsWith(`sites/${site.id}/`)).length).toBe(5); // 5 distinct contents
    await core.writeDraft(other.id, [{ path: 'index.html', content: enc(PAGE('About')) }]);
    expect([...blobs.map.keys()].filter((k) => k.startsWith(`sites/${other.id}/`)).length).toBe(1);
  });

  it('validates paths and sizes on write', async () => {
    const { core, site } = await siteWithHome();
    for (const path of ['../x.html', '/abs.html', 'a//b.html', '.env', 'dir/', 'a\\b.html', '']) {
      await expect(core.writeDraft(site.id, [{ path, content: enc('x') }])).rejects.toMatchObject({
        code: 'invalid',
      });
    }
    await expect(
      core.writeDraft(site.id, [{ path: '.well-known/security.txt', content: enc('x') }]),
    ).resolves.toBeDefined();
    await expect(
      core.writeDraft(site.id, [{ path: 'big.bin', content: new Uint8Array(5 * 1024 * 1024 + 1) }]),
    ).rejects.toMatchObject({ code: 'limit' });
    await expect(
      core.writeDraft(site.id, [
        { path: 'a.html', content: enc('x') },
        { path: 'a.html', content: enc('y') },
      ]),
    ).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('serve', () => {
  it('resolves clean URLs, 404 page, etags and preview headers', async () => {
    const { core, site } = await siteWithHome();
    await core.writeDraft(site.id, [
      { path: '404.html', content: enc(PAGE('Nope')) },
      { path: 'blog/index.html', content: enc(PAGE('Blog')) },
    ]);
    await core.publish(site.id, { message: 'v1' });
    const t = async (p: string) => dec((await core.serve(site.id, p)).body!);
    expect(await t('/about')).toContain('<title>About</title>');
    expect(await t('/about.html')).toContain('<title>About</title>');
    expect(await t('/blog/')).toContain('<title>Blog</title>');
    expect(await t('/blog')).toContain('<title>Blog</title>');
    const css = await core.serve(site.id, '/style.css');
    expect(css.headers['content-type']).toBe('text/css; charset=utf-8');
    expect(css.headers['x-content-type-options']).toBe('nosniff');
    const again = await core.serve(site.id, '/style.css', { ifNoneMatch: css.headers.etag });
    expect(again).toMatchObject({ status: 304, body: null });
    const miss = await core.serve(site.id, '/nope');
    expect(miss.status).toBe(404);
    expect(dec(miss.body!)).toContain('<title>Nope</title>');
    expect((await core.serve(site.id, '/%2e%2e/secret')).status).toBe(404);
    await core.writeDraft(site.id, [{ path: 'about.html', content: enc(PAGE('Draft')) }]);
    const pv = await core.serve(site.id, '/about', { ref: 'draft' });
    expect(pv.headers['x-robots-tag']).toBe('noindex');
    expect(dec(pv.body!)).toContain('Draft');
  });
});

describe('site tokens', () => {
  it('authorises exactly one site, stores only a hash, and honours revoke/expiry/suspension', async () => {
    const { core, db } = await setup();
    const a = await core.createSite({ name: 'A' });
    const b = await core.createSite({ name: 'B' });
    const ta = await core.issueSiteToken(a.id);
    expect(ta).toMatch(/^eol_[A-Za-z0-9_-]{43}$/);
    expect((await core.siteForToken(ta))?.id).toBe(a.id);
    expect(await core.siteForToken('eol_nope')).toBeNull();
    expect(await core.siteForToken('x'.repeat(10))).toBeNull();
    expect(JSON.stringify(await db.prepare('SELECT * FROM site_tokens').all())).not.toContain(ta);
    expect((await core.siteForToken(await core.issueSiteToken(b.id)))?.id).toBe(b.id);
    await core.revokeSiteTokens(a.id);
    expect(await core.siteForToken(ta)).toBeNull();
    // anonymous sites expire
    const old = await core.issueSiteToken(b.id);
    await db.prepare('UPDATE sites SET expires_at = 1 WHERE id = ?').bind(b.id).run();
    expect(await core.siteForToken(old)).toBeNull();
  });
});

describe('accounts, sessions and claiming', () => {
  it('upserts accounts by Google id and keeps sessions as hashes with expiry', async () => {
    const { core, db } = await setup();
    const a = await core.upsertAccount({ googleSub: 'g1', email: 'Me@Example.com', name: 'Me' });
    expect(a.email).toBe('me@example.com');
    const again = await core.upsertAccount({ googleSub: 'g1', email: 'new@example.com' });
    expect(again.id).toBe(a.id);
    expect(again.email).toBe('new@example.com');
    await expect(core.upsertAccount({ googleSub: '', email: 'x@y.z' })).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(core.upsertAccount({ googleSub: 'g', email: 'nope' })).rejects.toMatchObject({
      code: 'invalid',
    });

    const { token } = await core.createSession(a.id);
    expect((await core.accountForSession(token))?.id).toBe(a.id);
    expect(await core.accountForSession('ses_wrong')).toBeNull();
    expect(await core.accountForSession(undefined)).toBeNull();
    expect(JSON.stringify(await db.prepare('SELECT * FROM sessions').all())).not.toContain(token);
    await core.deleteSession(token);
    expect(await core.accountForSession(token)).toBeNull();
    const old = await core.createSession(a.id);
    await db.prepare('UPDATE sessions SET expires_at = 1').run();
    expect(await core.accountForSession(old.token)).toBeNull();
  });

  it('claims an anonymous site once, keeps agent tokens working and ends the expiry', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Anon' });
    const agentToken = await core.issueSiteToken(site.id);
    const me = await core.upsertAccount({ googleSub: 'g1', email: 'me@x.io' });
    const other = await core.upsertAccount({ googleSub: 'g2', email: 'o@x.io' });

    const code = await core.createClaimCode(site.id);
    expect((await core.peekClaimCode(code))?.id).toBe(site.id);
    expect(await core.peekClaimCode('clm_nope')).toBeNull();
    const claimed = await core.claimSite(code, me.id);
    expect(claimed).toMatchObject({ accountId: me.id, status: 'claimed', expiresAt: null });
    expect((await core.siteForToken(agentToken))?.id).toBe(site.id);
    expect(await core.peekClaimCode(code)).toBeNull();
    await expect(core.claimSite(code, other.id)).rejects.toMatchObject({ code: 'conflict' });
    await expect(core.createClaimCode(site.id)).rejects.toMatchObject({ code: 'invalid' });
    expect((await core.getSite(site.id)).accountId).toBe(me.id);
  });

  it('rejects expired and unknown claim codes', async () => {
    const { core, db } = await setup();
    const site = await core.createSite({ name: 'Anon' });
    const me = await core.upsertAccount({ googleSub: 'g1', email: 'me@x.io' });
    const code = await core.createClaimCode(site.id);
    await db.prepare('UPDATE claim_codes SET expires_at = 1').run();
    expect(await core.peekClaimCode(code)).toBeNull();
    await expect(core.claimSite(code, me.id)).rejects.toMatchObject({ code: 'conflict' });
    await expect(core.claimSite('clm_unknown', me.id)).rejects.toMatchObject({ code: 'conflict' });
    expect((await core.getSite(site.id)).status).toBe('anonymous');
  });

  it('lists only the account sites and enforces ownership; manages tokens', async () => {
    const { core } = await setup();
    const me = await core.upsertAccount({ googleSub: 'g1', email: 'me@x.io' });
    const other = await core.upsertAccount({ googleSub: 'g2', email: 'o@x.io' });
    const mine = await core.createSite({ name: 'Mine', accountId: me.id });
    const theirs = await core.createSite({ name: 'Theirs', accountId: other.id });
    expect((await core.listSitesForAccount(me.id)).map((s) => s.id)).toEqual([mine.id]);
    expect((await core.siteOfAccount(me.id, mine.id))?.id).toBe(mine.id);
    expect(await core.siteOfAccount(me.id, theirs.id)).toBeNull();

    const t1 = await core.issueSiteToken(mine.id, 'Claude');
    await core.siteForToken(t1);
    const list = await core.listSiteTokens(mine.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ label: 'Claude', revokedAt: null });
    expect(list[0]!.lastUsedAt).not.toBeNull();
    expect(await core.revokeSiteToken(theirs.id, list[0]!.id)).toBe(false);
    expect(await core.revokeSiteToken(mine.id, list[0]!.id)).toBe(true);
    expect(await core.siteForToken(t1)).toBeNull();
  });
});

describe('oauth', () => {
  const verifier = 'v'.repeat(50);
  const challengeOf = async (v: string) =>
    btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', enc(v)))))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

  async function approved() {
    const { core, db } = await setup();
    const me = await core.upsertAccount({ googleSub: 'g1', email: 'me@x.io' });
    const client = await core.registerClient({
      name: 'Claude',
      redirectUris: ['https://claude.ai/cb'],
    });
    const code = await core.createAuthCode({
      clientId: client.id,
      accountId: me.id,
      siteId: null,
      redirectUri: 'https://claude.ai/cb',
      codeChallenge: await challengeOf(verifier),
    });
    return { core, db, me, client, code };
  }

  it('validates redirect URIs on registration', async () => {
    const { core } = await setup();
    for (const bad of [
      [],
      ['javascript:alert(1)'],
      ['http://evil.test/cb'],
      ['https://a/#x'],
      'x',
      ['https://a', 'https://b', 'https://c', 'https://d', 'https://e', 'https://f'],
    ]) {
      await expect(core.registerClient({ redirectUris: bad })).rejects.toMatchObject({
        code: 'invalid',
      });
    }
    for (const good of [
      'https://claude.ai/cb',
      'http://localhost:8080/cb',
      'cursor://anysphere.cursor-deeplink/oauth',
    ]) {
      await expect(core.registerClient({ redirectUris: [good] })).resolves.toBeDefined();
    }
  });

  it('runs code -> tokens -> refresh with rotation, and verifies access tokens', async () => {
    const { core, me, client, code } = await approved();
    const t = await core.exchangeCode({
      code,
      clientId: client.id,
      redirectUri: 'https://claude.ai/cb',
      codeVerifier: verifier,
    });
    expect(t.accessToken).toMatch(/^eoa_/);
    expect(t.refreshToken).toMatch(/^eor_/);
    expect(await core.verifyAccess(t.accessToken)).toMatchObject({
      accountId: me.id,
      siteId: null,
      clientId: client.id,
    });
    expect(await core.verifyAccess('eoa_nope')).toBeNull();

    const t2 = await core.refresh({ refreshToken: t.refreshToken, clientId: client.id });
    expect(await core.verifyAccess(t.accessToken)).toBeNull(); // rotated out
    expect((await core.verifyAccess(t2.accessToken))?.accountId).toBe(me.id);
    await expect(
      core.refresh({ refreshToken: t.refreshToken, clientId: client.id }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      core.refresh({ refreshToken: t2.refreshToken, clientId: 'other' }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });

  it('rejects wrong verifier, client, redirect, expiry, and kills the grant on code replay', async () => {
    const { core, db, client, code } = await approved();
    const base = {
      code,
      clientId: client.id,
      redirectUri: 'https://claude.ai/cb',
      codeVerifier: verifier,
    };
    await expect(core.exchangeCode({ ...base, codeVerifier: 'w'.repeat(50) })).rejects.toThrow();
    await expect(core.exchangeCode({ ...base, clientId: 'cli_x' })).rejects.toThrow();
    await expect(
      core.exchangeCode({ ...base, redirectUri: 'https://evil.test/cb' }),
    ).rejects.toThrow();
    await expect(core.exchangeCode({ ...base, codeVerifier: 'short' })).rejects.toThrow();
    const t = await core.exchangeCode(base);
    await expect(core.exchangeCode(base)).rejects.toThrow(); // replay
    expect(await core.verifyAccess(t.accessToken)).toBeNull(); // replay revoked the grant

    const again = await approved();
    await again.db.prepare('UPDATE oauth_codes SET expires_at = 1').run();
    await expect(
      again.core.exchangeCode({
        code: again.code,
        clientId: again.client.id,
        redirectUri: 'https://claude.ai/cb',
        codeVerifier: verifier,
      }),
    ).rejects.toThrow();
    void db;
  });

  it('lists and revokes grants per account', async () => {
    const { core, me, client, code } = await approved();
    const t = await core.exchangeCode({
      code,
      clientId: client.id,
      redirectUri: 'https://claude.ai/cb',
      codeVerifier: verifier,
    });
    const g = await core.listGrants(me.id);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ clientName: 'Claude', siteId: null });
    const other = await core.upsertAccount({ googleSub: 'g2', email: 'o@x.io' });
    expect(await core.revokeGrant(other.id, g[0]!.id)).toBe(false);
    expect(await core.revokeGrant(me.id, g[0]!.id)).toBe(true);
    expect(await core.verifyAccess(t.accessToken)).toBeNull();
    expect(await core.listGrants(me.id)).toHaveLength(0);
  });
});

describe('site addresses', () => {
  it('transliterates Cyrillic names and keeps accents readable', () => {
    expect(slugify('Кафе Ромашка')).toBe('kafe-romashka');
    expect(slugify('Kavárna Růže')).toBe('kavarna-ruze');
    expect(slugify('Йога')).toBe('yoga');
    expect(slugify('東京')).toBe('site');
  });
});
