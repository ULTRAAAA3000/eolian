import { describe, expect, it } from 'vitest';
import { MemoryBlobStore } from '../src/adapters';
import { copyBlobs, dumpDatabase, dumpIsLate, expireBackups, KEEP_GONE_DAYS } from '../src/backup';
import { createCore } from '../src/core';
import { blobKey } from '../src/hash';
import { collectOrphanBlobs, deleteSiteData, verifyLive } from '../src/maintenance';
import { scanLive } from '../src/moderation';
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

  it('can be loaded when a site was made while the dump was being written', async () => {
    const { db, blobs, core } = await setup();
    const site = await published(core, 'Before');
    const backup = new MemoryBlobStore();
    let late: { id: string } | undefined;
    // The sites are read before the versions: here a whole new site appears in between.
    const busy: typeof db = {
      ...db,
      prepare(sql) {
        const statement = db.prepare(sql);
        if (!/FROM "commits"/.test(sql)) return statement;
        return {
          ...statement,
          bind: (...values) => {
            const bound = statement.bind(...values);
            return {
              ...bound,
              all: async <T>() => {
                late ??= await published(core, 'During');
                return bound.all<T>();
              },
            };
          },
        };
      },
    };
    const runtime = { now: () => 1_800_000_000_000, id: () => 'x' };
    const dump = await dumpDatabase({ db: busy, blobs, backup, runtime });
    const fresh = sqliteD1();
    await applyMigrations(fresh);
    for (let n = 0; n < dump!.parts; n++) {
      const key = `db/${dump!.day}/${String(n).padStart(3, '0')}.sql.gz`;
      await execFile(fresh, await ungzip((await backup.get(key))!));
    }
    const restored = createCore({ db: fresh, blobs });
    expect((await restored.serve(site.id, '/')).status).toBe(200);
    expect(late).toBeDefined();
    await expect(restored.getSite(late!.id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('removes the parts of a dump that never finished', async () => {
    const { db, blobs, core } = await setup();
    await published(core, 'Half');
    const backup = new MemoryBlobStore();
    const put = backup.put.bind(backup);
    backup.put = async (key, bytes) => {
      if (key.endsWith('manifest.json')) throw new Error('cut off');
      await put(key, bytes);
    };
    let now = 1_800_000_000_000;
    const deps = { db, blobs, backup, runtime: { now: () => now, id: () => 'x' } };
    await expect(dumpDatabase(deps)).rejects.toThrow('cut off');
    const day = [...backup.map.keys()][0]!.split('/')[1]!;
    expect(await dumpIsLate(db, now + 3600_000)).toBe(false);
    expect(await dumpIsLate(db, now + 2 * DAY)).toBe(true);
    backup.put = put;
    now += 15 * DAY;
    await dumpDatabase(deps);
    expect([...backup.map.keys()].some((k) => k.startsWith(`db/${day}/`))).toBe(false);
    expect(await dumpIsLate(db, now + 3600_000)).toBe(false);
  });

  it('expires in small steps and keeps a file that came back', async () => {
    const { db, blobs, core } = await setup();
    const gone = [
      await published(core, 'A'),
      await published(core, 'B'),
      await published(core, 'C'),
    ];
    const kept = await published(core, 'D');
    const backup = new MemoryBlobStore();
    let now = 1_800_000_000_000 + DAY;
    const deps = { db, blobs, backup, runtime: { now: () => now, id: () => 'x' } };
    await copyBlobs(deps);
    for (const s of gone) await deleteSiteData({ db, blobs }, s.id);
    const sweep = async () => {
      let removed = 0;
      for (let run = 0; run < 10; run++) removed += (await expireBackups(deps, 2, 1)).removed;
      return removed;
    };
    expect(await sweep()).toBe(0);
    await db.prepare(`UPDATE backup_blobs SET gone_at = 1 WHERE site_id = ?`).bind(kept.id).run();
    now += (KEEP_GONE_DAYS + 1) * DAY;
    expect(await sweep()).toBe(3);
    expect([...backup.map.keys()].every((k) => k.includes(kept.id))).toBe(true);
    expect(backup.map.size).toBe(1);
  });
});

describe('versions replaced before their turn', () => {
  it('do not stay in the queues of the cron', async () => {
    const { db, blobs, core } = await setup();
    const site = await published(core, 'Quick');
    for (let n = 0; n < 3; n++) {
      await core.writeDraft(site.id, [{ path: 'a.txt', content: enc(`v${n}`) }]);
      await core.publish(site.id, { message: `v${n}`, author: 'user' });
    }
    expect((await scanLive({ db, blobs })).scanned).toBe(1);
    const pending = await db
      .prepare(`SELECT COUNT(*) AS n FROM commits WHERE abuse_scanned_at IS NULL`)
      .first<{ n: number }>();
    expect(pending!.n).toBe(0);
    const fetchLive = async (s: { id: string }, path: string) => {
      const r = await core.serve(s.id, path);
      return { status: r.status, contentType: r.headers['content-type'], body: dec(r.body!) };
    };
    const now = (await core.history(site.id)).commits[0]!.createdAt;
    const at = (ms: number) => ({ now: () => now + ms, id: () => 'x' });
    expect((await verifyLive({ db, core, fetchLive, runtime: at(8 * DAY) })).checked).toBe(0);
    expect((await verifyLive({ db, core, fetchLive, runtime: at(120_000) })).ok).toBe(1);
  });

  it('are found through an index', async () => {
    const { db } = await setup();
    const { results } = await db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT c.id FROM commits c
         WHERE (c.abuse_scanned_at IS NULL OR c.abuse_scanned_at BETWEEN -4 AND -1)
         ORDER BY c.created_at LIMIT 500`,
      )
      .all<{ detail: string }>();
    expect(results[0]!.detail).toContain('commits_abuse_pending');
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

describe('orphan files and uploads', () => {
  it('keeps a file that is added again while the cleanup runs', async () => {
    const { db, blobs, core } = await setup();
    const site = await published(core, 'Again');
    const files = ['one', 'two'].map((n) => ({ path: `${n}.txt`, content: enc(n) }));
    await core.writeDraft(site.id, files);
    await core.discardDraft(site.id);
    const remove = blobs.delete.bind(blobs);
    let first = true;
    blobs.delete = async (key) => {
      if (first) {
        first = false;
        await core.writeDraft(site.id, files);
      }
      await remove(key);
    };
    const runtime = { now: () => 1_900_000_000_000, id: () => 'x' };
    // Only the file whose turn had already come is in question; the other one must stay.
    expect((await collectOrphanBlobs({ db, blobs, runtime })).removed).toBe(1);
    expect(blobs.map.size).toBe(2);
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

describe('a database with triggers', () => {
  it('still publishes and restores', async () => {
    const { db, core } = await setup();
    await db.prepare(`CREATE TABLE seen (id TEXT)`).run();
    await db
      .prepare(
        `CREATE TRIGGER seen_commit AFTER INSERT ON commits BEGIN INSERT INTO seen VALUES (NEW.id); END`,
      )
      .run();
    const site = await published(core, 'One');
    await core.writeDraft(site.id, [{ path: 'a.txt', content: enc('two') }]);
    await core.publish(site.id, { message: 'two', author: 'user' });
    const first = (await core.history(site.id)).commits.at(-1)!;
    await core.rollback(site.id, { toCommitId: first.id, author: 'user' });
    expect((await core.history(site.id)).commits.length).toBe(3);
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
