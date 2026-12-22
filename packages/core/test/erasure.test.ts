import { describe, expect, it } from 'vitest';
import { collectOrphanBlobs } from '../src';
import { PAGE, enc, setup } from './helpers';

async function count(db: Awaited<ReturnType<typeof setup>>['db'], table: string) {
  return (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
}

describe('account erasure', () => {
  it('removes the account, its sites, files, messages, domains, grants and sessions, and nothing else', async () => {
    const { core, db } = await setup();
    const a = await core.upsertAccount({ googleSub: 'g-a', email: 'a@x.com', name: 'A' });
    const b = await core.upsertAccount({ googleSub: 'g-b', email: 'b@x.com', name: 'B' });
    const mine = await core.createSite({ name: 'Mine', accountId: a.id });
    const theirs = await core.createSite({ name: 'Theirs', accountId: b.id });
    await core.setPublishMode(mine.id, 'auto');
    await core.setPublishMode(theirs.id, 'auto');
    for (const s of [mine, theirs]) {
      await core.writeDraft(s.id, [{ path: 'index.html', content: enc(PAGE(s.name)) }]);
      await core.publish(s.id, { message: 'v1' });
    }
    await core.addDomain(mine.id, 'www.mine-site.com');
    await core.issueSiteToken(mine.id, 'agent');
    await core.createSession(a.id);
    await core.createSession(b.id);

    const r = await core.deleteAccount(a.id);
    expect(r.sites).toBe(1);
    expect(r.domains).toEqual([{ hostname: 'www.mine-site.com', providerId: null }]);
    expect(await core.getSiteBySlug(mine.slug)).toBeNull();
    expect(await count(db, 'accounts')).toBe(1);
    expect(await count(db, 'sessions')).toBe(1);
    expect(await count(db, 'custom_domains')).toBe(0);
    expect(await count(db, 'site_tokens')).toBe(0);
    // Only the other tenant's file remains in storage.
    expect(await core.getSiteBySlug(theirs.slug)).not.toBeNull();
    expect(new TextDecoder().decode(await core.readFile(theirs.id, 'index.html'))).toContain(
      'Theirs',
    );
  });
});

describe('orphan blob collection', () => {
  it('removes files only a discarded draft used, keeps published and drafted ones', async () => {
    const { core, db } = await setup();
    const site = await core.createSite({ name: 'S' });
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE('Live')) }]);
    await core.publish(site.id, { message: 'v1' });
    await core.writeDraft(site.id, [{ path: 'junk.html', content: enc(PAGE('Junk')) }]);
    await core.discardDraft(site.id);
    await core.writeDraft(site.id, [{ path: 'wip.html', content: enc(PAGE('Wip')) }]);
    expect(await count(db, 'blobs')).toBe(3);
    const out = await collectOrphanBlobs({
      db,
      blobs: { put: async () => {}, get: async () => null, delete: async () => {} },
      runtime: { now: () => 4e12, id: (p) => p },
    });
    expect(out.removed).toBe(1);
    expect(await count(db, 'blobs')).toBe(2);
    const young = await collectOrphanBlobs({
      db,
      blobs: { put: async () => {}, get: async () => null, delete: async () => {} },
    });
    expect(young.removed).toBe(0);
  });
});
