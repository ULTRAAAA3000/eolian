import { describe, expect, it } from 'vitest';
import { parseHtml, prefersMarkdown, toMarkdown } from '../src/geo';
import { setup } from './helpers';

const te = new TextEncoder();
const td = new TextDecoder();
const BASE = 'https://cafe.example/';

const page = (title: string, body: string, head = '') =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="${title} page">${head}</head><body>${body}</body></html>`;

async function publishSite(files: Record<string, string>) {
  const { core } = await setup();
  const site = await core.createSite({ name: 'Blue Door' });
  await core.writeDraft(
    site.id,
    Object.entries(files).map(([path, content]) => ({ path, content: te.encode(content) })),
  );
  await core.publish(site.id, { message: 'First version' });
  const get = async (path: string, extra: Record<string, string> = {}) => {
    const r = await core.serve(site.id, path, { baseUrl: BASE, ...extra });
    return { ...r, text: r.body ? td.decode(r.body) : '' };
  };
  return { core, site, get };
}

const jsonLd = (html: string) => {
  const m = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html);
  return m ? (JSON.parse(m[1]!)['@graph'] as Record<string, unknown>[]) : null;
};

const CAFE = {
  'site.json': JSON.stringify({
    name: 'Blue Door Cafe',
    description: 'Coffee in Brno.',
    currency: 'CZK',
    business: { type: 'CafeOrCoffeeShop', telephone: '+420 123', address: { city: 'Brno' } },
  }),
  'index.html': page(
    'Home',
    '<h1>Blue Door</h1><p>Good <b>coffee</b>. <a href="menu.html">Menu</a></p>',
  ),
  'menu.html': page('Menu', '<h1>Menu</h1><div id="list"></div>'),
  'secret.html': page('Hidden', 'x', '<meta name="robots" content="noindex">'),
  'collections/menu.json': JSON.stringify({
    items: [{ id: 'flat', title: 'Flat white', price: 85 }],
  }),
};

describe('files for AI', () => {
  it('generates llms.txt, sitemap.xml and robots.txt', async () => {
    const { get } = await publishSite(CAFE);
    const llms = (await get('/llms.txt')).text;
    expect(llms).toContain('# Blue Door Cafe\n\n> Coffee in Brno.');
    expect(llms).toContain('[Home](https://cafe.example/index.md): Home page');
    expect(llms).toContain('[menu](https://cafe.example/collections/menu.json): 1 item(s)');
    expect(llms).not.toContain('secret');
    const map = (await get('/sitemap.xml')).text;
    expect(map).toContain('<loc>https://cafe.example/</loc>');
    expect(map).toContain('<loc>https://cafe.example/menu.html</loc>');
    expect(map).not.toContain('secret');
    const robots = (await get('/robots.txt')).text;
    expect(robots).toContain('User-agent: GPTBot');
    expect(robots).not.toContain('Disallow');
    expect(robots).not.toContain('Content-Signal');
    expect(robots).toContain('Sitemap: https://cafe.example/sitemap.xml');
  });

  it("keeps the site's own files and follows the owner's AI choices", async () => {
    const own = await publishSite({ ...CAFE, 'llms.txt': 'mine', 'about.md': '# mine' });
    expect((await own.get('/llms.txt')).text).toBe('mine');
    expect((await own.get('/about.md')).text).toBe('# mine');
    const blocked = await publishSite({
      ...CAFE,
      'site.json': JSON.stringify({ name: 'B', ai: { training: false } }),
    });
    const robots = (await blocked.get('/robots.txt')).text;
    expect(robots).toContain('User-agent: Bytespider\nDisallow: /');
    expect(robots).toContain('Content-Signal: ai-train=no');
    expect((await blocked.get('/', { accept: 'text/markdown' })).headers['content-signal']).toBe(
      'ai-train=no',
    );
  });

  it('adds JSON-LD from site.json and collections', async () => {
    const { get } = await publishSite(CAFE);
    const home = jsonLd((await get('/')).text)!;
    expect(home[0]).toMatchObject({ '@type': 'CafeOrCoffeeShop', name: 'Blue Door Cafe' });
    expect(home[1]).toMatchObject({ '@type': 'WebSite' });
    const menu = jsonLd((await get('/menu')).text)!;
    expect(JSON.stringify(menu)).toContain('"priceCurrency":"CZK"');
    expect(JSON.stringify(menu)).toContain('MenuItem');
    expect(jsonLd((await get('/secret')).text)).toBeNull();
  });

  it('leaves a page with its own JSON-LD alone and cannot be broken out of', async () => {
    const mine = '<script type="application/ld+json">{"@type":"Thing"}</script>';
    const a = await publishSite({ 'index.html': page('A', 'a', mine) });
    expect((await a.get('/')).text).toBe(page('A', 'a', mine));
    const b = await publishSite({
      'index.html': page('B', 'b'),
      'site.json': JSON.stringify({ name: '</script><script>alert(1)</script>' }),
    });
    expect((await b.get('/')).text).not.toContain('<script>alert');
  });

  it('serves Markdown by Accept header and at .md addresses', async () => {
    const { get } = await publishSite(CAFE);
    const html = await get('/', { accept: 'text/html,*/*' });
    expect(html.headers['content-type']).toContain('text/html');
    expect(html.headers.vary).toBe('Accept');
    const md = await get('/', { accept: 'text/markdown, text/html;q=0.8' });
    expect(md.headers['content-type']).toBe('text/markdown; charset=utf-8');
    expect(md.headers.vary).toBe('Accept');
    expect(md.headers.etag).not.toBe(html.headers.etag);
    expect(md.text).toContain('title: "Home"');
    expect(md.text).toContain(
      '# Blue Door\n\nGood **coffee**. [Menu](https://cafe.example/menu.html)',
    );
    // Script-rendered lists are filled in from the collection.
    expect((await get('/menu.md')).text).toContain('- **Flat white** (price: 85)');
    expect((await get('/nothing.md')).status).toBe(404);
  });

  it('revalidates: 304 for the same version, a new etag when site.json changes', async () => {
    const { core, site, get } = await publishSite(CAFE);
    const etag = (await get('/')).headers.etag!;
    expect((await get('/', { ifNoneMatch: etag })).status).toBe(304);
    await core.writeDraft(site.id, [{ path: 'site.json', content: te.encode('{"name":"New"}') }]);
    await core.publish(site.id, { message: 'Renamed' });
    expect((await get('/', { ifNoneMatch: etag })).status).toBe(200);
  });
});

describe('markdown', () => {
  it('converts lists, tables, code and skips chrome', () => {
    const md = toMarkdown(
      parseHtml(
        '<nav><a href="/x">Nav</a></nav><ul><li>One<ul><li>Two</li></ul></li><li>3 &amp; 4</ul><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x|y</td></tr></table><pre>a\n  b</pre><script>bad()</script><p>x<p>y',
      ),
    );
    expect(md).toBe(
      '- One\n  - Two\n- 3 & 4\n\n| A | B |\n| --- | --- |\n| 1 | x\\|y |\n\n```\na\n  b\n```\n\nx\n\ny\n',
    );
  });

  it('survives hostile markup', () => {
    expect(() =>
      toMarkdown(parseHtml('<div>'.repeat(20_000) + '<a href="' + '<'.repeat(5000))),
    ).not.toThrow();
  });

  it('reads the Accept header', () => {
    expect(prefersMarkdown('text/markdown')).toBe(true);
    expect(prefersMarkdown('text/html, text/markdown;q=0.5')).toBe(false);
    expect(prefersMarkdown('*/*')).toBe(false);
  });
});
