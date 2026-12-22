import { describe, expect, it } from 'vitest';
import { setupBlog, upsertItems } from '@eolian/core';
import { enc, setup } from '../../../packages/core/test/helpers';
import {
  announcementImage,
  announcementText,
  announcePublished,
  retryAnnouncement,
} from '../src/lib/extensions/vane/announce';
import { createVault } from '../src/lib/extensions/vault';
import { vane } from '../src/lib/extensions/defs/vane';

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function world() {
  const { core, db, blobs } = await setup();
  const account = await core.upsertAccount({ googleSub: 'g1', email: 'owner@example.com' });
  const site = await core.createSite({ name: 'Cafe', accountId: account.id });
  const vault = (await createVault('x'.repeat(32)))!;
  await core.setExtensionConnection(account.id, 'vane', {
    sealed: await vault.seal(account.id, 'vane', 'cpost_live_' + 'a'.repeat(24)),
  });
  const sent: { content: string; channelIds: string[]; scheduledAt: number }[] = [];
  let answer = () => reply({ ok: true, groupId: 'g' });
  const f = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string));
    return answer();
  }) as unknown as typeof fetch;
  const deps = {
    core,
    vault,
    origin: 'https://eolian.app',
    sitesDomain: 'eolian.fyi',
    fetch: f,
    now: () => 1_800_000_000_000,
  };
  const post = async (...titles: string[]) => {
    await upsertItems(
      core,
      site.id,
      'posts',
      titles.map((title) => ({ title, date: '2026-12-21', body: 'Hello there.' })),
    );
    await core.publish(site.id, { message: 'post', author: 'user' });
  };
  await core.writeDraft(site.id, [
    { path: 'index.html', content: enc('<!doctype html><title>Cafe</title><h1>Cafe</h1>') },
  ]);
  await setupBlog(core, site.id);
  return {
    core,
    db,
    blobs,
    account,
    site,
    deps,
    sent,
    post,
    fail: () => (answer = () => reply({ ok: false, error: 'Channel is gone.' }, 400)),
    heal: () => (answer = () => reply({ ok: true, groupId: 'g' })),
  };
}

const on = { enabled: true, channelIds: ['c1'], delayMinutes: 10 };

describe('announcing new blog posts', () => {
  it('does nothing until the owner switches it on, and never announces old posts', async () => {
    const w = await world();
    await w.post('Old news');
    await announcePublished(w.deps, w.site.id);
    expect(w.sent).toEqual([]);
    await w.core.saveAnnounceSettings(w.site.id, on);
    await announcePublished(w.deps, w.site.id);
    expect(w.sent).toEqual([]);
  });

  it('schedules each new post once, with its address', async () => {
    const w = await world();
    await w.post('Old news');
    await w.core.saveAnnounceSettings(w.site.id, on);
    await w.post('Summer menu');
    await Promise.all([announcePublished(w.deps, w.site.id), announcePublished(w.deps, w.site.id)]);
    await announcePublished(w.deps, w.site.id);
    expect(w.sent).toEqual([
      {
        content: `Summer menu\n\nHello there.\n\nhttps://${w.site.slug}.eolian.fyi/blog/summer-menu`,
        channelIds: ['c1'],
        scheduledAt: 1_800_000_600,
      },
    ]);
    expect((await w.core.listAnnouncements(w.site.id))[0]).toMatchObject({
      title: 'Summer menu',
      status: 'scheduled',
    });
  });

  it('skips drafts and opted-out posts, and holds back a bulk publish', async () => {
    const w = await world();
    await w.post('First');
    await w.core.saveAnnounceSettings(w.site.id, on);
    await upsertItems(w.core, w.site.id, 'posts', [
      { title: 'Hidden', date: '2026-12-21', body: 'x', draft: true },
    ]);
    await w.core.publish(w.site.id, { message: 'draft', author: 'user' });
    await announcePublished(w.deps, w.site.id);
    expect(w.sent).toEqual([]);
    await w.post('a', 'b', 'c', 'd');
    await announcePublished(w.deps, w.site.id);
    expect(w.sent).toEqual([]);
    expect((await w.core.listAnnouncements(w.site.id)).map((a) => a.status)).toEqual(
      Array(4).fill('skipped'),
    );
    expect(await retryAnnouncement(w.deps, w.site.id, 'posts', 'a')).toBe(true);
    expect(w.sent).toHaveLength(1);
  });

  it('keeps a failure for the owner to retry, without repeating it by itself', async () => {
    const w = await world();
    await w.post('First');
    await w.core.saveAnnounceSettings(w.site.id, on);
    await w.post('Second');
    w.fail();
    await announcePublished(w.deps, w.site.id);
    await announcePublished(w.deps, w.site.id);
    expect(w.sent).toHaveLength(1);
    expect((await w.core.listAnnouncements(w.site.id))[0]).toMatchObject({
      status: 'failed',
      error: 'Channel is gone.',
    });
    w.heal();
    expect(await retryAnnouncement(w.deps, w.site.id, 'posts', 'second')).toBe(true);
    expect(await retryAnnouncement(w.deps, w.site.id, 'posts', 'second')).toBe(false);
    expect((await w.core.listAnnouncements(w.site.id))[0]!.status).toBe('scheduled');
  });

  it('switches off when Vane is disconnected', async () => {
    const w = await world();
    await w.core.saveAnnounceSettings(w.site.id, on);
    await vane.onDisconnect!({ core: w.core, accountId: w.account.id, secret: 's', fetch });
    expect((await w.core.announceSettings(w.site.id)).enabled).toBe(false);
  });

  it('asks for a channel before switching on', async () => {
    const w = await world();
    await expect(w.core.saveAnnounceSettings(w.site.id, { ...on, channelIds: [] })).rejects.toThrow(
      'channel',
    );
  });
});

describe('announcement text and picture', () => {
  const post = (item: Record<string, unknown>) => ({
    collection: 'posts',
    path: 'blog/x',
    item: { id: 'x', ...item },
  });

  it('fits the shortest network and keeps the link whole', () => {
    const url = 'https://cafe.eolian.fyi/blog/x';
    const text = announcementText(
      post({ title: '🍋 lemon '.repeat(60), summary: 'word '.repeat(100) }),
      url,
    );
    expect([...text].length).toBeLessThanOrEqual(300);
    expect(text.endsWith(url)).toBe(true);
  });

  it('takes only https pictures of common kinds', () => {
    const base = 'https://cafe.eolian.fyi/';
    expect(announcementImage(post({ image: 'img/a.jpg' }), base)).toBe(`${base}img/a.jpg`);
    expect(announcementImage(post({ image: 'img/a.svg' }), base)).toBeUndefined();
    expect(announcementImage(post({ image: 'http://x.test/a.png' }), base)).toBeUndefined();
  });
});
