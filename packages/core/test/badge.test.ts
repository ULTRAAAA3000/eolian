import { describe, expect, it } from 'vitest';
import { injectBadge } from '../src/badge';
import { setup } from './helpers';

const enc = (t: string) => new TextEncoder().encode(t);
const PAGE = '<!doctype html><html><head><title>t</title></head><body>hi</body></html>';
const badgeUrl = 'https://eolian.app/?ref=badge';

describe('injectBadge', () => {
  it('goes last inside <body>, or at the end of a fragment', () => {
    const out = injectBadge(PAGE, badgeUrl);
    expect(out).toMatch(/<body>hi<div data-eolian-badge[\s\S]*<\/script><\/body><\/html>$/);
    expect(injectBadge('<p>hi</p>', badgeUrl)).toMatch(/^<p>hi<\/p><div data-eolian-badge/);
  });
  it('escapes the address', () => {
    expect(injectBadge(PAGE, 'https://x.test/?a="<&')).toContain(
      'href="https://x.test/?a=&quot;&lt;&amp;"',
    );
  });
});

describe('the line on a site', () => {
  it('is in pages only when asked for, changes the etag and leaves files alone', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Cafe' });
    await core.writeDraft(site.id, [
      { path: 'index.html', content: enc(PAGE) },
      { path: 'style.css', content: enc('body{}') },
      { path: '404.html', content: enc('<body>gone</body>') },
    ]);
    await core.publish(site.id, { author: 'user', message: 'first' });
    const body = async (path: string, opts = {}) =>
      new TextDecoder().decode((await core.serve(site.id, path, opts)).body!);

    const plain = await core.serve(site.id, '/');
    const lined = await core.serve(site.id, '/', { badgeUrl });
    expect(await body('/')).not.toContain('data-eolian-badge');
    expect(await body('/', { badgeUrl })).toContain('data-eolian-badge');
    expect(await body('/nothing-here', { badgeUrl })).toContain('data-eolian-badge');
    expect(await body('/style.css', { badgeUrl })).toBe('body{}');
    expect(lined.headers.etag).not.toBe(plain.headers.etag);
    const stale = await core.serve(site.id, '/', { badgeUrl, ifNoneMatch: plain.headers.etag });
    expect(stale.status).toBe(200);
    expect(new TextDecoder().decode(await core.readFile(site.id, 'index.html'))).toBe(PAGE);
  });

  it('is on by default and the switch reaches what serving reads', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Cafe' });
    expect(site.badge).toBe(true);
    await core.setBadge(site.id, false);
    expect((await core.getSite(site.id)).badge).toBe(false);
    expect((await core.servingState({ id: site.id }))?.badge).toBe(false);
  });

  it('serving still answers before the column exists', async () => {
    const { core, db } = await setup();
    const site = await core.createSite({ name: 'Cafe' });
    await db.prepare('ALTER TABLE sites DROP COLUMN badge').run();
    expect((await core.servingState({ id: site.id }))?.badge).toBe(true);
  });
});
