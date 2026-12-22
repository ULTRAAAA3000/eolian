import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { savePage } from '../src/lib/cms/editor-save';
import { sqliteD1 } from './support';
import { PNG } from '../../../packages/core/test/fixtures';

async function site() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const s = await core.createSite({ name: 'Cafe' });
  await core.writeDraft(s.id, [
    {
      path: 'index.html',
      content: new TextEncoder().encode('<h1>Old</h1><img src="a.png" alt="">'),
    },
  ]);
  const hash = (await core.listFiles(s.id, 'draft'))[0]!.hash;
  const form = (edits: unknown, h = hash) => {
    const f = new FormData();
    f.set('path', 'index.html');
    f.set('hash', h);
    f.set('edits', JSON.stringify(edits));
    return f;
  };
  const read = async () =>
    new TextDecoder().decode(await core.readFile(s.id, 'index.html', 'draft'));
  return { core, id: s.id, form, read };
}

describe('saving from the page editor', () => {
  it('writes text and an uploaded picture into the draft, not to visitors', async () => {
    const t = await site();
    const f = t.form([{ id: 0, html: 'New <script>x</script>' }]);
    f.set('picture-1', new File([PNG], 'p.png', { type: 'image/png' }));
    const res = await savePage(t.core, t.id, f);
    expect(res.status).toBe(200);
    const html = await t.read();
    expect(html).toContain('<h1>New </h1>');
    expect(html).toMatch(/src="\/images\/p-[0-9a-f]{8}\.png"/);
    expect((await t.core.history(t.id)).commits).toHaveLength(0);
  });

  it('refuses when the page changed elsewhere, or for other file types', async () => {
    const t = await site();
    expect((await savePage(t.core, t.id, t.form([], 'stale'))).status).toBe(409);
    const f = t.form([]);
    f.set('picture-1', new File(['<svg/>'], 'p.svg', { type: 'image/svg+xml' }));
    expect((await savePage(t.core, t.id, f)).status).toBe(400);
  });
});
