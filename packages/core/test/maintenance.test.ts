import { describe, expect, it } from 'vitest';
import { purgeExpiredSites, verifyLive, type LiveResponse } from '../src';
import { PAGE, enc, setup } from './helpers';

async function published(links = '<a href="about.html">a</a>') {
  const s = await setup();
  const site = await s.core.createSite({ name: 'S' });
  const files = [
    { path: 'index.html', content: enc(PAGE('Home', links)) },
    { path: 'about.html', content: enc(PAGE('About')) },
  ];
  await s.core.writeDraft(site.id, files);
  const v1 = (await s.core.publish(site.id, { message: 'v1' })).commit;
  return { ...s, site, v1 };
}

// A little after the clock of setup().
const runtime = { now: () => 1_800_003_600_000, id: (p: string) => p };

/** Serve straight from the core, optionally breaking some paths. */
const liveVia =
  (core: Awaited<ReturnType<typeof setup>>['core'], broken: string[] = []) =>
  async (site: { id: string }, path: string): Promise<LiveResponse> => {
    if (broken.includes(path)) return { status: 502 };
    const r = await core.serve(site.id, path);
    return {
      status: r.status,
      contentType: r.headers['content-type'],
      body: r.body ? new TextDecoder().decode(r.body) : undefined,
    };
  };

describe('live check', () => {
  it('waits for the minimum age, then marks a healthy version ok', async () => {
    const { db, core } = await published();
    const deps = { db, core, fetchLive: liveVia(core), minAgeMs: 10 ** 13, runtime };
    expect((await verifyLive(deps)).checked).toBe(0);
    const r = await verifyLive({ ...deps, minAgeMs: 0 });
    expect(r).toMatchObject({ checked: 1, ok: 1 });
    expect((await verifyLive({ ...deps, minAgeMs: 0 })).checked).toBe(0);
  });

  it('retries, and rolls back to the last good version only after three failures', async () => {
    const { db, core, site, v1 } = await published();
    await verifyLive({ db, core, fetchLive: liveVia(core), minAgeMs: 0, runtime }); // v1 ok
    await core.writeDraft(site.id, [{ path: 'about.html', content: enc(PAGE('About v2')) }]);
    const v2 = (await core.publish(site.id, { message: 'v2' })).commit;
    const deps = { db, core, fetchLive: liveVia(core, ['/about.html']), minAgeMs: 0, runtime };
    expect(await verifyLive(deps)).toMatchObject({ retrying: 1, rolledBack: 0 });
    expect(await verifyLive(deps)).toMatchObject({ retrying: 1, rolledBack: 0 });
    expect((await core.getSite(site.id)).liveCommitId).toBe(v2.id);
    expect(await verifyLive(deps)).toMatchObject({ rolledBack: 1 });
    const h = (await core.history(site.id)).commits;
    expect(h[0]).toMatchObject({
      kind: 'rollback',
      restoredFrom: v1.id,
      author: 'system',
      isLive: true,
    });
    expect(h[0]!.message).toContain('failed the live check');
    // the rollback commit is not re-checked and v2 is never retried
    expect((await verifyLive(deps)).checked).toBe(0);
  });

  it('treats a throwing fetch as a failure and keeps a first version live when nothing earlier exists', async () => {
    const { db, core, site } = await published();
    const deps = {
      db,
      core,
      minAgeMs: 0,
      runtime,
      fetchLive: async () => {
        throw new Error('timeout');
      },
    };
    await verifyLive(deps);
    await verifyLive(deps);
    expect(await verifyLive(deps)).toMatchObject({ failedWithoutFallback: 1, rolledBack: 0 });
    expect((await core.getSite(site.id)).liveCommitId).not.toBeNull();
    const row = await db
      .prepare(`SELECT verify_state, verify_error FROM commits`)
      .first<{ verify_state: string; verify_error: string }>();
    expect(row).toMatchObject({ verify_state: 'failed' });
    expect(row!.verify_error).toContain('timeout');
  });
});

describe('purge', () => {
  it('removes expired anonymous sites with all their data and files, and nothing else', async () => {
    const { db, core, blobs, site } = await published();
    const keep = await core.createSite({ name: 'Keep', accountId: 'acc' });
    const fresh = await core.createSite({ name: 'Fresh' });
    await core.writeDraft(keep.id, [{ path: 'index.html', content: enc(PAGE('K')) }]);
    await core.issueSiteToken(site.id);
    await core.writeDraft(site.id, [{ path: 'draft.html', content: enc(PAGE('D')) }]);
    await db.prepare(`UPDATE sites SET expires_at = 1 WHERE id = ?`).bind(site.id).run();

    expect(await purgeExpiredSites({ db, blobs })).toEqual({ purged: 1 });
    for (const t of [
      'sites',
      'commits',
      'commit_files',
      'blobs',
      'drafts',
      'draft_files',
      'site_tokens',
    ]) {
      const n = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM ${t} WHERE ${t === 'commit_files' ? 'commit_id' : t === 'sites' ? 'id' : 'site_id'} ${t === 'commit_files' ? 'IN (SELECT id FROM commits)' : '= ?'}`,
        )
        .bind(...(t === 'commit_files' ? [] : [site.id]))
        .first<{ n: number }>();
      expect(n!.n, t).toBe(0);
    }
    expect([...blobs.map.keys()].some((k) => k.startsWith(`sites/${site.id}/`))).toBe(false);
    expect([...blobs.map.keys()].some((k) => k.startsWith(`sites/${keep.id}/`))).toBe(true);
    expect((await core.getSite(keep.id)).id).toBe(keep.id);
    expect((await core.getSite(fresh.id)).id).toBe(fresh.id);
  });
});
