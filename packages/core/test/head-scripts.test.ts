import { describe, expect, it } from 'vitest';
import { injectHeadScripts } from '../src/head-scripts';
import { setup } from './helpers';

const enc = (t: string) => new TextEncoder().encode(t);
const S = [{ extensionId: 'gladnod', src: 'https://gladnod.cc/s/abc.js' }];
const TAG = '<script src="https://gladnod.cc/s/abc.js" data-eolian-ext="gladnod"></script>';

describe('injectHeadScripts', () => {
  it('goes first inside <head>, in any case and with attributes', () => {
    expect(injectHeadScripts('<html><head><title>x</title></head>', S)).toBe(
      `<html><head>${TAG}<title>x</title></head>`,
    );
    expect(injectHeadScripts('<HTML><HEAD lang="en"><meta></HEAD>', S)).toContain(
      `<HEAD lang="en">${TAG}<meta>`,
    );
  });
  it('does not mistake <header> for <head>', () => {
    const out = injectHeadScripts('<html><body><header>h</header></body></html>', S);
    expect(out).toBe(`<html>${TAG}<body><header>h</header></body></html>`);
  });
  it('handles fragments and leaves pages alone with no scripts', () => {
    expect(injectHeadScripts('<!doctype html><p>hi</p>', S)).toBe(`<!doctype html>${TAG}<p>hi</p>`);
    expect(injectHeadScripts('<p>hi</p>', [])).toBe('<p>hi</p>');
  });
});

describe('head scripts on a site', () => {
  it('are served inside html pages only, change the etag, and can be removed', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Cafe' });
    await core.writeDraft(site.id, [
      {
        path: 'index.html',
        content: enc('<!doctype html><html><head><title>t</title></head><body>hi</body></html>'),
      },
      { path: 'style.css', content: enc('body{}') },
    ]);
    await core.publish(site.id, { author: 'user', message: 'first' });

    const plain = await core.serve(site.id, '/');
    expect(new TextDecoder().decode(plain.body!)).not.toContain('<script');

    await core.setHeadScript(site.id, 'gladnod', S[0]!.src);
    const withBanner = await core.serve(site.id, '/');
    expect(new TextDecoder().decode(withBanner.body!)).toContain(`<head>${TAG}<title>`);
    expect(withBanner.headers.etag).not.toBe(plain.headers.etag);
    // A visitor's cached copy from before the banner must not answer 304.
    const stale = await core.serve(site.id, '/', { ifNoneMatch: plain.headers.etag });
    expect(stale.status).toBe(200);
    const same = await core.serve(site.id, '/', { ifNoneMatch: withBanner.headers.etag });
    expect(same.status).toBe(304);
    // Other file types are untouched.
    const css = await core.serve(site.id, '/style.css');
    expect(new TextDecoder().decode(css.body!)).toBe('body{}');

    expect(await core.removeHeadScript(site.id, 'gladnod')).toBe(true);
    const gone = await core.serve(site.id, '/');
    expect(new TextDecoder().decode(gone.body!)).not.toContain('<script');
    expect(gone.headers.etag).toBe(plain.headers.etag);
  });

  it('refuses addresses that are not plain https URLs, and too many scripts', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Cafe' });
    for (const bad of [
      'http://x.com/a.js',
      'https://x.com/a.js"><script>',
      'javascript:alert(1)',
      'https://x.com/a b.js',
    ])
      await expect(core.setHeadScript(site.id, 'gladnod', bad)).rejects.toThrow();
    for (const id of ['aa', 'bb', 'cc', 'dd', 'ee'])
      await core.setHeadScript(site.id, id, `https://x.com/${id}.js`);
    await expect(core.setHeadScript(site.id, 'ff', 'https://x.com/ff.js')).rejects.toThrow();
    await core.setHeadScript(site.id, 'aa', 'https://x.com/new.js'); // replacing is fine
    expect(await core.headScriptsOf(site.id)).toHaveLength(5);
  });
});
