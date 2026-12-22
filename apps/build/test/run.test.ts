import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  BUILD_LIMITS,
  MemoryBlobStore,
  applyMigrations,
  buildSourceKey,
  createBuilds,
  createCore,
  writeTar,
} from '@eolian/core';
import { sqliteD1 } from '../../../packages/core/test/helpers';
import { runBuild } from '../src/run';

const enc = new TextEncoder();
const output = gzipSync(
  writeTar([
    {
      path: 'index.html',
      content: enc.encode(
        '<!doctype html><title>Built</title><meta name="description" content="x"><body>ok',
      ),
    },
  ]),
);

async function setup() {
  const db = sqliteD1();
  await applyMigrations(db);
  const blobs = new MemoryBlobStore();
  let time = Date.parse('2026-12-01T00:00:00Z');
  let n = 0;
  const runtime = { now: () => (time += 1000), id: (p: string) => `${p}_${++n}abcdef` };
  const core = createCore({ db, blobs, runtime });
  const builds = createBuilds({ db, blobs, runtime });
  const account = await core.upsertAccount({ googleSub: 'g1', email: 'a@example.com' });
  const site = await core.createSite({ name: 'Shop', accountId: account.id });
  const enqueue = (author: 'user' | 'agent' = 'user') =>
    builds.enqueue({
      accountId: account.id,
      siteId: site.id,
      archive: enc.encode('source'),
      message: 'Imported shop.zip',
      author,
    });
  return { core, builds, blobs, site, enqueue, wait: (ms: number) => (time += ms) };
}

const ok = () =>
  Promise.resolve(new Response(output, { headers: { 'x-build-log': btoa('done') } }));

describe('cloud builds', () => {
  it('publishes the output and deletes the upload', async () => {
    const t = await setup();
    await t.enqueue();
    const job = (await t.builds.claim(2))!;
    await runBuild(job, { core: t.core, builds: t.builds, blobs: t.blobs, build: ok });
    expect(await t.builds.get(job.id)).toMatchObject({ status: 'done', version: 1, log: 'done' });
    expect(await t.blobs.get(buildSourceKey(job.id))).toBeNull();
    expect((await t.core.getSite(t.site.id)).liveCommitId).toBeTruthy();
  });

  it("stops at the owner's approval for an agent upload", async () => {
    const t = await setup();
    await t.enqueue('agent');
    const job = (await t.builds.claim(2))!;
    await runBuild(job, { core: t.core, builds: t.builds, blobs: t.blobs, build: ok });
    expect(await t.builds.get(job.id)).toMatchObject({ status: 'awaiting_approval' });
    expect((await t.core.getSite(t.site.id)).liveCommitId).toBeNull();
  });

  it('keeps the reason and the log of a failed build', async () => {
    const t = await setup();
    await t.enqueue();
    const job = (await t.builds.claim(2))!;
    const build = () =>
      Promise.resolve(Response.json({ error: 'npm failed.', log: 'E404' }, { status: 422 }));
    await runBuild(job, { core: t.core, builds: t.builds, blobs: t.blobs, build });
    expect(await t.builds.get(job.id)).toMatchObject({
      status: 'failed',
      error: 'npm failed.',
      log: 'E404',
    });
  });

  it('runs one build per account, a limited number a month, and gives up on lost ones', async () => {
    const t = await setup();
    const first = await t.enqueue();
    await expect(t.enqueue()).rejects.toThrow('still running');
    await t.builds.claim(2);
    expect(await t.builds.claim(2)).toBeNull();
    t.wait(30 * 60 * 1000);
    await t.builds.claim(2);
    expect((await t.builds.get(first.id))!.status).toBe('failed');
    for (let i = 1; i < BUILD_LIMITS.perAccountMonth; i++) {
      const job = await t.enqueue();
      await t.builds.finish(job.id, { status: 'done' });
    }
    await expect(t.enqueue()).rejects.toThrow('cloud builds a month');
  });

  it('is offered only while a build Worker reports', async () => {
    const t = await setup();
    expect(await t.builds.available()).toBe(false);
    await t.builds.heartbeat();
    expect(await t.builds.available()).toBe(true);
    t.wait(10 * 60 * 1000);
    expect(await t.builds.available()).toBe(false);
  });
});
