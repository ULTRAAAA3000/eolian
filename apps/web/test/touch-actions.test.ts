import { describe, expect, it } from 'vitest';
import { applyMigrations, createCore, MemoryBlobStore } from '@eolian/core';
import { ASKS_PER_ACCOUNT, touchAsk, touchSave } from '../src/lib/touch/actions';
import { touchDocument } from '../src/lib/touch/frame';
import { sqliteD1 } from './support';

const form = () => {
  const f = new FormData();
  f.set('wish', 'bigger');
  f.set(
    'context',
    JSON.stringify({ target: '#a', elements: [{ target: '#a', tag: 'a', styles: {} }] }),
  );
  return f;
};
const model = {
  id: 'm',
  complete: async () => '{"rules":[{"target":"#a","set":{"font-size":"20px"}}],"summary":"ok"}',
};

describe('Ask action', () => {
  it('answers with rules until the daily cap, then says so', async () => {
    const data = new Map<string, string>();
    const counter = {
      get: async (k: string) => data.get(k) ?? null,
      put: async (k: string, v: string) => void data.set(k, v),
    };
    const first = await (await touchAsk([model], counter, 'acc', form())).json();
    expect(first).toMatchObject({ ok: true, summary: 'ok' });
    for (let i = 1; i < ASKS_PER_ACCOUNT; i++) await touchAsk([model], counter, 'acc', form());
    const over = await (await touchAsk([model], counter, 'acc', form())).json();
    expect(over).toMatchObject({ ok: false });
  });
});

describe('Save action', () => {
  it('keeps a style on its block when blocks change places, and renumbers the open page', async () => {
    const db = sqliteD1();
    await applyMigrations(db);
    const core = createCore({ db, blobs: new MemoryBlobStore() });
    const { id } = await core.createSite({ name: 'Cafe' });
    const html = '<body><section>A</section><section>B <b>b</b></section></body>';
    await core.writeDraft(id, [{ path: 'index.html', content: new TextEncoder().encode(html) }]);
    let hash = (await core.listFiles(id, 'draft'))[0]!.hash;
    const save = async (fields: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ path: 'index.html', hash, ...fields })) f.set(k, v);
      const res = await touchSave(core, id, f);
      const body = (await res.json()) as Record<string, unknown>;
      if (body.ok) hash = String(body.hash);
      return { status: res.status, body };
    };
    const a = '[data-eol-at="1"]';
    const b = '[data-eol-at="2"]';
    const styled = await save({ rules: JSON.stringify([{ target: b, set: { color: 'red' } }]) });
    expect(styled.body.anchors).toEqual({ [b]: '[data-eolian="1"]' });
    const moved = await save({ move: '[data-eolian="1"]', with: a });
    expect(moved.body).toMatchObject({ order: [0, 2, 3, 1], regions: [1, 0] });
    const after = new TextDecoder().decode(await core.readFile(id, 'index.html', 'draft'));
    expect(after).toContain('<section data-eolian="1">B <b>b</b></section><section>A</section>');
    expect(after).toContain('[data-eolian="1"] { color: red !important; }');
    expect(after).not.toContain('data-eol-at');
    // An old copy of the page may not save.
    expect((await save({ hash: 'old', move: a, with: b })).status).toBe(409);
  });
});

describe('Design mode script', () => {
  it('goes first in the head, ahead of the text editor', () => {
    const page = touchDocument('<!doctype html><html><head><title>t</title></head></html>');
    expect(page.indexOf('<script>')).toBeLessThan(page.indexOf('<title>'));
    // The script must not be able to end its own tag early.
    expect(page.split('</script>')).toHaveLength(2);
  });
});
