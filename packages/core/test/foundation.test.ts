import { describe, expect, it } from 'vitest';
import { MemoryBlobStore } from '../src/adapters';
import { copyBlobs, dumpDatabase, expireBackups, KEEP_GONE_DAYS } from '../src/backup';
import { createCore } from '../src/core';
import { blobKey } from '../src/hash';
import { collectOrphanBlobs, deleteSiteData } from '../src/maintenance';
import { applyMigrations } from '../src/schema';
import { etagMatches } from '../src/serving';
import { dec, enc, PAGE, setup, sqliteD1 } from './helpers';

const DAY = 24 * 3600_000;

async function published(core: Awaited<ReturnType<typeof setup>>['core'], name: string, body = '') {
  const site = await core.createSite({ name, accountId: 'acc' });
  await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE(name, body)) }]);
  await core.publish(site.id, { message: 'v1', author: 'user' });
  return site;
}

const ungzip = async (b: Uint8Array) =>
  new Response(new Blob([b.slice()]).stream().pipeThrough(new DecompressionStream('gzip'))).text();

describe('backup and restore', () => {
  it('rebuilds a lost site from the copy', async () => {
    const { db, blobs, core } = await setup();
    const site = await published(
      core,
      "O'Brien \u2014 кафе",
      "it's; DROP TABLE sites; --\n'quoted'",
    );
    await core.recordSubmission(site.id, 'contact', { note: 'a\u0000b', name: "d'Artagnan" });
    // Longer than one SQL statement may be on D1.
    const long = `${'я'.repeat(7999)}\u{1F600}${"'; ".repeat(5000)}`.slice(0, 19_000);
    await core.setBrief(site.id, long);
    const backup = new MemoryBlobStore();
    const runtime = { now: () => 1_800_000_000_000 + DAY, id: () => 'x' };
    const deps = { db, blobs, backup, runtime };
    expect((await copyBlobs(deps)).copied).toBe(1);
    expect((await copyBlobs(deps)).copied).toBe(0);
    const dump = await dumpDatabase(deps);
    expect(dump!.rows).toBeGreaterThan(5);
    expect(await dumpDatabase(deps)).toBeNull(); // once a day

    // Everything is lost. A fresh database gets the schema, then the dump; the copy is the bucket.
    const fresh = sqliteD1();
    await applyMigrations(fresh);
    const manifest = JSON.parse(dec((await backup.get(`db/${dump!.day}/manifest.json`))!)) as {
      parts: string[];
    };
    for (const key of manifest.parts) {
      const sql = await ungzip((await backup.get(key))!);
      for (const line of sql.split('\n')) expect(Buffer.byteLength(line)).toBeLessThan(100_000);
      // `wrangler d1 execute --file` runs a file as one transaction.
      await execFile(fresh, sql);
    }
    const restored = createCore({ db: fresh, blobs: backup });
    const back = await restored.getSiteBySlug(site.slug);
    expect(back).toEqual(await core.getSite(site.id));
    expect((await restored.getSite(back!.id)).brief).toBe(long);
    const before = await core.serve(site.id, '/');
    const after = await restored.serve(back!.id, '/');
    expect(after.status).toBe(200);
    expect(dec(after.body!)).toBe(dec(before.body!));
    const mail = await restored.listSubmissions(site.id);
    expect(mail.submissions[0]!.fields).toEqual({ note: 'a\u0000b', name: "d'Artagnan" });
  });

  it('forgets a deleted site, but not at once', async () => {
    const { db, blobs, core } = await setup();
    const site = await published(core, 'Gone');
    const kept = await published(core, 'Kept');
    const backup = new MemoryBlobStore();
    let now = 1_800_000_000_000 + DAY;
    const deps = { db, blobs, backup, runtime: { now: () => now, id: () => 'x' } };
    await copyBlobs(deps);
    expect(backup.map.size).toBe(2);
    await deleteSiteData({ db, blobs }, site.id);
    expect((await expireBackups(deps)).removed).toBe(0);
    now += (KEEP_GONE_DAYS - 1) * DAY;
    expect((await expireBackups(deps)).removed).toBe(0);
    now += 2 * DAY;
    expect((await expireBackups(deps)).removed).toBe(1);
    expect([...backup.map.keys()].every((k) => k.includes(kept.id))).toBe(true);
  });

  it('drops dumps older than two weeks', async () => {
    const { db, blobs } = await setup();
    const backup = new MemoryBlobStore();
    let now = 1_800_000_000_000;
    const deps = { db, blobs, backup, runtime: { now: () => now, id: () => 'x' } };
    for (let day = 0; day < 20; day++, now += DAY) await dumpDatabase(deps);
    const days = [...backup.map.keys()].filter((k) => k.endsWith('manifest.json'));
    expect(days.length).toBe(14);
  });
});

describe('orphan files', () => {
  it('walks through all files in small steps', async () => {
    const { db, blobs, core } = await setup();
    const site = await published(core, 'Steps');
    for (let i = 0; i < 12; i++) {
      await core.writeDraft(site.id, [{ path: `n${i}.txt`, content: enc(`draft ${i}`) }]);
    }
    await core.discardDraft(site.id);
    const runtime = { now: () => 1_900_000_000_000, id: () => 'x' };
    let removed = 0;
    for (let run = 0; run < 8; run++) {
      removed += (await collectOrphanBlobs({ db, blobs, runtime, scan: 3, limit: 2 })).removed;
    }
    expect(removed).toBe(12);
    expect((await core.serve(site.id, '/')).status).toBe(200);
    expect(blobs.map.size).toBe(1);
    const only = (await core.listFiles(site.id))[0]!;
    expect(blobs.map.has(blobKey(site.id, only.hash))).toBe(true);
  });
});

describe('limits that protect the shared database', () => {
  it('stops a publishing loop, but never the automatic rollback', async () => {
    const { db, core } = await setup();
    const site = await published(core, 'Loop');
    await db
      .prepare(`INSERT INTO platform_limits (key, value, updated_at) VALUES (?, ?, 0)`)
      .bind('publishesPerSitePerDay', 2)
      .run();
    const next = async (n: number) => {
      await core.writeDraft(site.id, [{ path: 'a.txt', content: enc(`v${n}`) }]);
      return core.publish(site.id, { message: `v${n}`, author: 'user' });
    };
    await next(2);
    await expect(next(3)).rejects.toMatchObject({ code: 'limit' });
    const first = (await core.history(site.id)).commits.at(-1)!;
    await expect(
      core.rollback(site.id, { toCommitId: first.id, author: 'user' }),
    ).rejects.toMatchObject({ code: 'limit' });
    await core.rollback(site.id, { toCommitId: first.id, author: 'system' });
  });

  it('caps unclaimed sites made in an hour, for everyone together', async () => {
    const { db, core } = await setup();
    await db
      .prepare(`INSERT INTO platform_limits (key, value, updated_at) VALUES (?, ?, 0)`)
      .bind('unclaimedSitesPerHour', 2)
      .run();
    await core.createSite({ name: 'a' });
    await core.createSite({ name: 'b' });
    await expect(core.createSite({ name: 'c' })).rejects.toMatchObject({ code: 'limit' });
    await core.createSite({ name: 'mine', accountId: 'acc' });
    // An hour later there is room again.
    await db.prepare(`UPDATE sites SET expires_at = expires_at - 3600000`).run();
    await core.createSite({ name: 'c' });
  });
});

describe('etags', () => {
  it('matches the weak form an edge sends back', () => {
    expect(etagMatches('W/"abc"', '"abc"')).toBe(true);
    expect(etagMatches('"x", W/"abc"', '"abc"')).toBe(true);
    expect(etagMatches('"abcd"', '"abc"')).toBe(false);
    expect(etagMatches(null, '"abc"')).toBe(false);
  });
});

/** Runs a dump file the way D1 does: statement by statement, inside one transaction. */
async function execFile(db: ReturnType<typeof sqliteD1>, sql: string) {
  const statements: string[] = [];
  let current = '';
  let quoted = false;
  for (const ch of sql) {
    current += ch;
    if (ch === "'") quoted = !quoted;
    else if (ch === ';' && !quoted) {
      statements.push(current);
      current = '';
    }
  }
  await db.batch(statements.map((s) => db.prepare(s)));
}
