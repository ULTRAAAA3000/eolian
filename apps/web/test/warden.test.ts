import { CoreError, type Download } from '@eolian/core';
import { applyMigrations, createCore, MemoryBlobStore } from '@eolian/core';
import { describe, expect, it } from 'vitest';
import { checkAddress, normalizeAddress } from '../src/lib/warden/check-url';
import { sqliteD1 } from './support';

const pages: Record<string, string> = {
  '/': '<html lang="en"><head><title>Cakes</title></head><body><a href="/privacy">Privacy</a><a href="https://other.example/terms">Terms</a><img src="a.png"></body></html>',
  '/privacy': '<html lang="en"><head><title>Privacy</title></head><body>About data</body></html>',
};
const asked: string[] = [];
const download: Download = async (url) => {
  asked.push(url.href);
  const body = pages[url.pathname];
  return {
    url,
    status: body ? 200 : 404,
    contentType: 'text/html',
    bytes: new TextEncoder().encode(body ?? ''),
  };
};

describe('checking a site by its address', () => {
  it('reads the home page and its own legal pages only', async () => {
    const result = await checkAddress('cakes.example', null, download);
    expect(asked).toEqual(['https://cakes.example/', 'https://cakes.example/privacy']);
    expect(result.pages).toEqual(['index.html', 'privacy']);
    expect(result.report.items.find((i) => i.id === 'images-alt')?.state).toBe('violated');
  });

  it('refuses what is not a public web address', async () => {
    for (const bad of ['', 'localhost', 'ftp://x', 'user:pw@example.com'])
      expect(() => normalizeAddress(bad), bad).toThrow(CoreError);
    await expect(checkAddress('eolian.app', null, download)).rejects.toThrow(/dashboard/);
  });
});

describe('warden in the publish checks', () => {
  async function setup() {
    const db = sqliteD1();
    await applyMigrations(db);
    const core = createCore({ db, blobs: new MemoryBlobStore() });
    const account = await core.upsertAccount({
      googleSub: 'g1',
      email: 'a@b.cz',
    });
    const site = await core.createSite({ name: 'Cakes', accountId: account.id });
    const write = (html: string) =>
      core.writeDraft(site.id, [{ path: 'index.html', content: new TextEncoder().encode(html) }]);
    return { core, site, account, write };
  }
  const passport = {
    base: 'CZ',
    markets: ['EU' as const],
    sells: ['goods' as const],
    consumers: true,
    online: true,
    kids: false,
    small: true,
  };
  const bad = '<!doctype html><title>x</title><body><img src="https://cdn.example/a.png"></body>';
  const good = '<!doctype html><html lang="en"><head><title>x</title></head><body>ok</body></html>';

  it('says nothing until switched on, then warns, and blocks only what the owner chose', async () => {
    const { core, site, write } = await setup();
    await write(bad);
    const codes = async () => (await core.checkDraft(site.id)).filter((f) => f.code === 'C-026');
    expect(await codes()).toEqual([]);
    await core.setWardenPassport(site.id, passport);
    await core.setWardenEnabled(site.id, true);
    expect((await codes()).every((f) => f.level === 'warn')).toBe(true);
    await core.setWardenBlock(site.id, 'images-alt', true);
    expect((await codes()).filter((f) => f.level === 'block')).toHaveLength(1);
    await expect(core.publish(site.id, { message: 'x', author: 'user' })).rejects.toMatchObject({
      code: 'blocked',
    });
  });

  it('does not let an agent restore a version the owner blocked', async () => {
    const { core, site, write } = await setup();
    await write(bad);
    const { commit: first } = await core.publish(site.id, { message: 'one', author: 'user' });
    await write(good);
    await core.publish(site.id, { message: 'two', author: 'user' });
    await core.setWardenPassport(site.id, passport);
    await core.setWardenEnabled(site.id, true);
    await core.setWardenBlock(site.id, 'images-alt', true);
    await expect(
      core.rollback(site.id, { toCommitId: first.id, author: 'agent' }),
    ).rejects.toMatchObject({ code: 'blocked' });
  });

  it('writes the fixes into the draft and keeps a journal', async () => {
    const { core, site, write } = await setup();
    await write(
      '<html><head><title>x</title><meta name="viewport" content="user-scalable=no"></head><body>Shop<footer>f</footer></body></html>',
    );
    await core.wardenFix(site.id, 'lang', { lang: 'cs' });
    await core.wardenFix(site.id, 'zoom');
    await core.wardenFix(site.id, 'withdraw', { action: 'https://e.example/f/s/withdrawal' });
    const home = new TextDecoder().decode(await core.readFile(site.id, 'index.html', 'draft'));
    expect(home).toContain('lang="cs"');
    expect(home).not.toContain('user-scalable');
    expect(home).toContain('href="/withdraw.html"');
    await core.setWardenPassport(site.id, passport);
    const { report } = await core.wardenReport(site.id);
    expect(report.items.find((i) => i.id === 'withdrawal-button')?.state).toBe('ask');
    expect(report.items.find((i) => i.id === 'form-labels')?.state).toBe('ok');
    expect((await core.wardenJournal(site.id)).length).toBeGreaterThan(2);
  });

  it('fixes a translated, large site and refuses what it does not know', async () => {
    const { core, site, write } = await setup();
    const html = '<html><head><title>x</title></head><body>Shop</body></html>';
    const put = (paths: string[], text: string) =>
      core.writeDraft(
        site.id,
        paths.map((path) => ({ path, content: new TextEncoder().encode(text) })),
      );
    await write(html);
    await put(['site.json'], '{"lang":"cs","languages":["de"]}');
    await put(['de/index.html', ...Array.from({ length: 99 }, (_, i) => `a${i}.html`)], html);
    await put(
      Array.from({ length: 10 }, (_, i) => `b${i}.html`),
      html,
    );
    await expect(core.wardenFix(site.id, 'x' as 'lang')).rejects.toMatchObject({ code: 'invalid' });
    expect(await core.wardenFix(site.id, 'lang', { lang: 'cs' })).toHaveLength(111);
    const read = async (p: string) =>
      new TextDecoder().decode(await core.readFile(site.id, p, 'draft'));
    expect(await read('de/index.html')).toContain('lang="de"');
    expect(await read('b9.html')).toContain('lang="cs"');
    await core.wardenFix(site.id, 'withdraw', { action: 'https://e.example/f/s/withdrawal' });
    await expect(
      core.wardenFix(site.id, 'withdraw', { action: 'https://e.example/f/s/withdrawal' }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('an unreadable page is no way around a block, and does not stop a site without one', async () => {
    const { core, site, write } = await setup();
    await write(`<html lang="en"><title>x</title><body>${'<div>'.repeat(700)}</body></html>`);
    await core.setWardenPassport(site.id, passport);
    await core.setWardenEnabled(site.id, true);
    const level = async () =>
      (await core.checkDraft(site.id)).find((f) => f.code === 'C-026')?.level;
    expect(await level()).toBe('warn');
    await core.setWardenBlock(site.id, 'images-alt', true);
    expect(await level()).toBe('block');
  });

  it('goes away with the site', async () => {
    const { core, site, account } = await setup();
    await core.setWardenPassport(site.id, passport);
    await core.deleteSite(account.id, site.id);
    expect((await core.getWarden(site.id)).passport).toBeNull();
    expect(await core.wardenJournal(site.id)).toEqual([]);
  });
});
