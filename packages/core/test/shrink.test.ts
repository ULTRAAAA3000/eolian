import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore, type ImagesBinding } from '../src';
import { isShrinkable, shrinkPicture } from '../src/shrink';
import { sqliteD1 } from './helpers';

const KB = 1024;

/** A file that passes files.ts as a PNG or a JPEG of the given weight. */
function jpeg(size: number, fill = 7): Uint8Array {
  const b = new Uint8Array(size).fill(fill);
  b.set([0xff, 0xd8, 0xff, 0xda, 0, 2]);
  b.set([0xff, 0xd9], size - 2);
  return b;
}

function fakeImages(out: Uint8Array | 'fail', width = 4032, height = 3024) {
  const calls: unknown[] = [];
  const images: ImagesBinding = {
    info: async () => ({ width, height }),
    input: () => ({
      transform: (t) => ({
        output: async (o) => {
          calls.push({ ...t, ...o });
          if (out === 'fail') throw new Error('9422');
          return { response: () => new Response(out as BodyInit) };
        },
      }),
    }),
  };
  return { images, calls };
}

async function site(images?: ImagesBinding) {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore(), images });
  const { id } = await core.createSite({ name: 'Cafe' });
  const size = async (path: string) => (await core.readFile(id, path, 'draft')).length;
  return { core, id, size };
}

describe('shrinking pictures', () => {
  it('stores a heavy photo lighter, under the same name', async () => {
    const { images, calls } = fakeImages(jpeg(100 * KB));
    const { core, id, size } = await site(images);
    await core.writeDraft(id, [{ path: 'a.jpg', content: jpeg(900 * KB) }]);
    expect(await size('a.jpg')).toBeLessThan(101 * KB);
    expect(calls).toEqual([
      { width: 2560, height: 2560, fit: 'scale-down', format: 'image/jpeg', quality: 85 },
    ]);
  });

  it('encodes the same photo once, and its result never again', async () => {
    const { images, calls } = fakeImages(jpeg(300 * KB));
    const { core, id, size } = await site(images);
    await core.writeDraft(id, [{ path: 'a.jpg', content: jpeg(900 * KB) }]);
    await core.writeDraft(id, [{ path: 'b.jpg', content: jpeg(900 * KB) }]);
    const stored = await core.readFile(id, 'a.jpg', 'draft');
    await core.writeDraft(id, [{ path: 'c.jpg', content: stored }]);
    expect(calls).toHaveLength(1);
    expect(await size('b.jpg')).toBe(stored.length);
    expect(await size('c.jpg')).toBe(stored.length);
  });

  it('accepts a photo over the file limit when it fits once lighter', async () => {
    const big = jpeg(8 * KB * KB);
    const { images } = fakeImages(jpeg(400 * KB));
    const { core, id } = await site(images);
    await core.writeDraft(id, [{ path: 'a.jpg', content: big }]);
    const without = await site();
    await expect(
      without.core.writeDraft(without.id, [{ path: 'a.jpg', content: big }]),
    ).rejects.toThrow(/up to 5 MB/);
    const down = await site(fakeImages('fail').images);
    await expect(down.core.writeDraft(down.id, [{ path: 'a.jpg', content: big }])).rejects.toThrow(
      /up to 5 MB/,
    );
  });

  it('keeps the original when the service fails or saves too little', async () => {
    for (const out of ['fail', jpeg(890 * KB)] as const) {
      const { core, id, size } = await site(fakeImages(out).images);
      await core.writeDraft(id, [{ path: 'a.jpg', content: jpeg(900 * KB) }]);
      expect(await size('a.jpg')).toBeGreaterThan(890 * KB);
    }
  });

  it('leaves small, compact, mislabelled and other files alone', async () => {
    const { images, calls } = fakeImages(jpeg(10 * KB), 2000, 1500);
    expect(await shrinkPicture(images, 'a.jpg', jpeg(100 * KB))).toBeNull();
    // 2000 x 1500 at 0.3 bytes a pixel is 900,000 bytes.
    expect(await shrinkPicture(images, 'a.jpg', jpeg(800 * KB))).toBeNull();
    expect(await shrinkPicture(images, 'a.png', jpeg(2000 * KB))).toBeNull();
    expect(await shrinkPicture(images, 'a.gif', jpeg(2000 * KB))).toBeNull();
    expect(calls).toHaveLength(0);
    expect(isShrinkable('photos/A.JPG')).toBe(true);
    expect(isShrinkable('page.html')).toBe(false);
    // Over-encoded at a fitting size is still worth another pass.
    expect(await shrinkPicture(images, 'a.jpg', jpeg(2000 * KB))).not.toBeNull();
  });
});
