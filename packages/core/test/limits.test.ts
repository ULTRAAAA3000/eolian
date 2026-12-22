import { describe, expect, it } from 'vitest';
import { enc, PAGE, setup } from './helpers';

/** A tiny but real PNG of about `size` bytes: header, one data chunk, end. */
function png(size: number, fill = 0): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(enc(type), 4);
    out.set(data, 8);
    return out;
  };
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', new Uint8Array(13)),
    chunk('IDAT', new Uint8Array(size).fill(fill)),
    chunk('IEND', new Uint8Array(0)),
  ];
  return Uint8Array.from(parts.flatMap((p) => [...p]));
}

async function world(limits: Parameters<typeof setup>[0] = {}) {
  const { core, db } = await setup(limits);
  const account = await core.upsertAccount({ googleSub: 'g', email: 'a@example.com' });
  const site = await core.createSite({ name: 'A', accountId: account.id });
  const put = (path: string, content: Uint8Array, siteId = site.id) =>
    core.writeDraft(siteId, [{ path, content }]);
  return { core, db, account, site, put };
}

const limited = { code: 'limit' };

describe('upload limits', () => {
  it('caps the size of a picture, and lets the owner change the cap', async () => {
    const { core, site, put } = await world({ pictureBytes: 1000 });
    await expect(put('images/a.png', png(2000))).rejects.toMatchObject(limited);
    await put('notes.txt', enc('x'.repeat(2000))); // other files have their own limit
    const form = {
      pictureBytes: '6',
      picturesPerSite: '300',
      siteBytes: '50',
      storageBytes: '1',
      unclaimedSiteBytes: '100',
      uploadBytesPerDay: '300',
      platformStorageBytes: '50',
      sites: '5',
      formMessagesPerMonth: '500',
      publishesPerSitePerDay: '100',
      unclaimedSitesPerHour: '200',
    };
    await core.limits.save(form);
    expect((await core.limits.current()).pictureBytes).toBe(6 * 1024 * 1024);
    await put('images/a.png', png(5.5 * 1024 * 1024));
    // A bigger picture than the file limit still publishes once the owner allows it.
    await put('index.html', enc(PAGE()));
    await core.publish(site.id, { message: 'v1', author: 'user' });
    await expect(core.limits.save({ ...form, pictureBytes: '99' })).rejects.toMatchObject({
      code: 'invalid',
    });
  });

  it('caps the number of pictures, but not replacing one', async () => {
    const { core, site, put } = await world({ picturesPerSite: 2 });
    await put('images/a.png', png(10, 1));
    await put('images/b.png', png(10, 2));
    await expect(put('images/c.png', png(10, 3))).rejects.toMatchObject(limited);
    await put('images/a.png', png(10, 4));
    await core.writeDraft(site.id, [
      { path: 'images/a.png', delete: true },
      { path: 'images/c.png', content: png(10, 3) },
    ]);
  });

  it('keeps a picture that was there before the limit was lowered', async () => {
    const { db, put } = await world();
    await put('images/a.png', png(3000));
    await db
      .prepare(`INSERT INTO platform_limits (key, value, updated_at) VALUES (?, ?, 0)`)
      .bind('pictureBytes', 1000)
      .run();
    await put('images/a.png', png(3000));
    await expect(put('images/b.png', png(3000, 1))).rejects.toMatchObject(limited);
  });

  it('counts uploads per day even when they are deleted again', async () => {
    const { core, site, put } = await world({ uploadBytesPerDay: 2500 });
    for (const fill of [1, 2]) {
      await put('images/a.png', png(1000, fill));
      await core.discardDraft(site.id);
    }
    await expect(put('images/a.png', png(1000, 3))).rejects.toMatchObject(limited);
    // What the site already holds is not a new upload.
    await put('images/a.png', png(1000, 1));
  });

  it('caps what an unclaimed site stores and what all sites store', async () => {
    const { core, put } = await world({ unclaimedSiteBytes: 1500 });
    const free = await core.createSite({ name: 'Free' });
    await put('images/a.png', png(1000, 1), free.id);
    await expect(put('images/b.png', png(1000, 2), free.id)).rejects.toMatchObject(limited);
    const full = await world({ platformStorageBytes: 500 });
    await expect(full.put('images/a.png', png(1000))).rejects.toMatchObject(limited);
  });
});
