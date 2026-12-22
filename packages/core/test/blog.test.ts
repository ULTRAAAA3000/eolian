import { describe, expect, it } from 'vitest';
import { callTool, readTar, DEFAULT_LIMITS } from '../src';
import { markdownToHtml } from '../src/markdown-html';
import { renderTemplate } from '../src/template';
import { dec, enc, PAGE, setup, toolCtx } from './helpers';

const BASE = 'https://cafe.example.site/';

async function blog() {
  const s = await setup();
  const ctx = toolCtx(s.core);
  const site = await s.core.createSite({ name: 'Blue Door' });
  const c = { site: site.id };
  await s.core.writeDraft(site.id, [
    {
      path: 'index.html',
      content: enc(
        '<!doctype html><html><head><title>Home</title><meta name="description" content="d"><link rel="stylesheet" href="styles.css"></head><body><a href="blog">Blog</a></body></html>',
      ),
    },
    { path: 'styles.css', content: enc('body{color:#111}') },
  ]);
  const made = await callTool(ctx, 'blog_setup', c);
  expect(made.isError, made.content[0]!.text).toBeFalsy();
  const get = async (path: string, opts: { accept?: string; ref?: 'draft' } = {}) => {
    const r = await s.core.serve(site.id, path, { baseUrl: BASE, ...opts });
    return { ...r, text: r.body ? dec(r.body) : '' };
  };
  const post = (items: unknown[]) =>
    callTool(ctx, 'collection_upsert', { ...c, name: 'posts', items });
  const publish = () => callTool(ctx, 'publish', { ...c, message: 'Posts' });
  return { ...s, ctx, site, c, get, post, publish };
}

const HELLO = {
  title: 'Hello <world>',
  date: '2026-03-14',
  body: '## News\n\nWe are **open**. See [the menu](menu) <script>alert(1)</script>',
  tags: ['Coffee'],
};

describe('blog', () => {
  it('serves list, post, tag pages and a feed from the collection, escaped', async () => {
    const b = await blog();
    await b.core.writeDraft(b.site.id, [{ path: 'menu.html', content: enc(PAGE('Menu')) }]);
    expect((await b.post([HELLO])).isError).toBeFalsy();
    const published = await b.publish();
    expect(published.isError, published.content[0]!.text).toBeFalsy();

    const list = await b.get('/blog');
    expect(list.status).toBe(200);
    expect(list.text).toContain('Hello &lt;world&gt;');
    expect(list.text).toContain('href="/blog/hello-world"');
    expect(list.text).toContain('type="application/rss+xml"');
    expect(list.text).toContain('href="/styles.css"');

    const page = await b.get('/blog/hello-world');
    expect(page.text).toContain('<h2>News</h2>');
    expect(page.text).toContain('<strong>open</strong>');
    expect(page.text).toContain('href="/menu"');
    expect(page.text).not.toContain('<script>alert');
    expect(page.text).toContain('"@type":"BlogPosting"');
    expect(page.text).toContain('14 March 2026');

    expect((await b.get('/blog/tags/coffee')).text).toContain('Hello &lt;world&gt;');
    const feed = await b.get('/blog/feed.xml');
    expect(feed.headers['content-type']).toContain('xml');
    expect(feed.text).toContain(`<link>${BASE}blog/hello-world</link>`);
    expect((await b.get('/sitemap.xml')).text).toContain(`${BASE}blog/hello-world.html`);
    expect((await b.get('/blog/hello-world.md')).text).toContain('We are **open**');
    expect((await b.get('/_templates/posts-item.html')).status).toBe(404);
    expect((await b.get('/blog/nope')).status).toBe(404);
  });

  it('keeps drafts private, paginates, and changes the etag when a post changes', async () => {
    const b = await blog();
    await b.post(
      Array.from({ length: 25 }, (_, i) => ({
        id: `p${i}`,
        title: `Post number ${i}`,
        date: `2026-01-${String(i + 1).padStart(2, '0')}`,
        body: 'Text',
      })),
    );
    await b.post([{ id: 'secret', title: 'Secret', date: '2026-02-01', body: 'x', draft: true }]);
    await b.publish();
    expect((await b.get('/blog')).text).toContain('href="/blog/page/2"');
    expect((await b.get('/blog')).text).toContain('Post number 24');
    expect((await b.get('/blog/page/2')).text).toContain('Post number 0');
    expect((await b.get('/blog/secret')).status).toBe(404);
    expect((await b.get('/collections/posts.json')).text).not.toContain('Secret');

    const before = (await b.get('/blog/p1')).headers.etag;
    await b.post([{ id: 'p1', title: 'Renamed', date: '2026-01-02', body: 'New text' }]);
    expect((await b.get('/blog/p1', { ref: 'draft' })).text).toContain('Renamed');
    expect((await b.get('/blog/p1')).headers.etag).toBe(before);
    await b.publish();
    expect((await b.get('/blog/p1')).headers.etag).not.toBe(before);
  });

  it('refuses wrong field values and blocks broken templates and links', async () => {
    const b = await blog();
    for (const bad of [
      { title: 'No date', body: 'x' },
      { ...HELLO, date: '2026-02-30' },
      { ...HELLO, color: 'red' },
      { ...HELLO, image: 'javascript:alert(1)' },
    ]) {
      expect((await b.post([bad])).isError, JSON.stringify(bad)).toBe(true);
    }
    await b.post([{ ...HELLO, body: 'A [broken](missing-page) link' }]);
    let r = await b.publish();
    expect(r.content[0]!.text).toContain('C-001');
    await b.post([{ ...HELLO, id: 'hello-world' }]);
    await b.core.writeDraft(b.site.id, [
      { path: 'menu.html', content: enc(PAGE('Menu')) },
      { path: '_templates/posts-item.html', content: enc('{{#title}}never closed') },
    ]);
    r = await b.publish();
    expect(r.content[0]!.text).toContain('C-012');
  });

  it('links collections and writes built pages into the export', async () => {
    const b = await blog();
    const define = (args: object) => callTool(b.ctx, 'collection_define', { ...b.c, ...args });
    await define({ name: 'people', schema: { fields: { name: { type: 'text' } } } });
    await define({
      name: 'talks',
      schema: { fields: { title: { type: 'text' }, speaker: { type: 'ref', to: 'people' } } },
    });
    const talk = { name: 'talks', items: [{ title: 'Beans', speaker: 'ann' }] };
    expect((await callTool(b.ctx, 'collection_upsert', { ...b.c, ...talk })).isError).toBe(true);
    await callTool(b.ctx, 'collection_upsert', {
      ...b.c,
      name: 'people',
      items: [{ id: 'ann', name: 'Ann' }],
    });
    expect((await callTool(b.ctx, 'collection_upsert', { ...b.c, ...talk })).isError).toBeFalsy();
    await b.post([HELLO]);
    await b.core.writeDraft(b.site.id, [{ path: 'menu.html', content: enc(PAGE('Menu')) }]);
    await callTool(b.ctx, 'collection_remove', { ...b.c, name: 'people', ids: ['ann'] });
    expect((await b.publish()).content[0]!.text).toContain('C-013');
    await callTool(b.ctx, 'collection_remove', { ...b.c, name: 'talks', ids: ['beans'] });
    expect((await b.publish()).isError).toBeFalsy();

    const { tar } = await b.core.exportSite(b.site.id, { baseUrl: BASE });
    const paths = readTar(tar, DEFAULT_LIMITS).files.map((f) => f.path);
    expect(paths).toContain('blog/index.html');
    expect(paths).toContain('blog/hello-world.html');
    expect(paths).toContain('blog/feed.xml');
  });
});

describe('templates', () => {
  it('never turns data into markup', () => {
    const out = renderTemplate('<a href="{{u}}">{{t}}</a>{{{m}}}{{^none}}ok{{/none}}', {
      u: ' JaVaScRiPt:alert(1)',
      t: '"><img onerror=x>',
      m: '[x](javascript:alert(1)) <iframe> `a*b*` ![i](" onerror="y)',
    });
    expect(out).not.toMatch(/javascript:alert|<img onerror|<iframe|onerror="y/i);
    expect(out).toContain('<code>a*b*</code>');
    expect(out).toContain('ok');
    expect(markdownToHtml('- one\n- two\n\n> quote')).toBe(
      '<ul><li>one</li><li>two</li></ul>\n<blockquote><p>quote</p></blockquote>',
    );
  });
});
