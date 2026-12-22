import { describe, expect, it } from 'vitest';
import { applyRegionEdits, markRegions, pageMeta, regionsOf } from '../src';
import {
  cleanFragment,
  pathForAddress,
  selfContained,
  setDescription,
  setTitle,
} from '../src/pages';
import { setup } from './helpers';

const HOME = `<!doctype html>
<html><head><title>Cafe &amp; Co</title><meta name="description" content="Warm coffee"><style>p{color:red}</style></head>
<body>
  <nav><a href="index.html">Home</a> <a href="/about">About</a></nav>
  <!-- <p>not me</p> -->
  <h1><span>Coffee</span></h1>
  <p>Open <strong>daily</strong> from 8.</p>
  <div class="hero">  <img src="img/a.jpg" alt="Cup" srcset="img/a2.jpg 2x">  </div>
  <ul><li>One<li>Two</li></ul>
  <script>const x = "<p>no</p>";</script>
</body></html>`;

describe('editable regions', () => {
  it('finds text, links and images, and skips code and comments', () => {
    expect(regionsOf(HOME).map((r) => [r.tag, r.text])).toEqual([
      ['a', 'Home'],
      ['a', 'About'],
      ['span', 'Coffee'],
      ['p', 'Open daily from 8.'],
      ['img', 'Cup'],
      ['li', 'Two'],
    ]);
  });

  it('changes only what was edited and leaves the rest byte for byte', () => {
    const out = applyRegionEdits(HOME, [
      { id: 3, html: 'Open <strong>always</strong>' },
      { id: 1, href: '/team', text: 'Team <3' },
      { id: 4, src: '/img/b.jpg', alt: 'A "new" cup' },
    ]);
    expect(out).toBe(
      HOME.replace('Open <strong>daily</strong> from 8.', 'Open <strong>always</strong>')
        .replace('<a href="/about">About</a>', '<a href="/team">Team &lt;3</a>')
        .replace(
          'src="img/a.jpg" alt="Cup" srcset="img/a2.jpg 2x"',
          'src="/img/b.jpg" alt="A &quot;new&quot; cup" ',
        ),
    );
  });

  it('marks every region without changing what it found', () => {
    const marked = markRegions(HOME);
    expect(marked.match(/data-eol="/g)).toHaveLength(6);
    expect(regionsOf(marked).map((r) => r.text)).toEqual(regionsOf(HOME).map((r) => r.text));
  });

  it('refuses unknown regions and script links', () => {
    expect(() => applyRegionEdits(HOME, [{ id: 99, text: 'x' }])).toThrow('page changed');
    expect(() => applyRegionEdits(HOME, [{ id: 0, href: ' JavaScript:alert(1)' }])).toThrow();
  });

  it('cleans typed HTML', () => {
    expect(
      cleanFragment(
        'a<div>b</div><script>x()</script><a href="javascript:x" onclick="y" data-eol="3">c</a>',
      ),
    ).toBe('a<br>b<a>c</a>');
  });

  it('reads and sets the title', () => {
    expect(pageMeta(HOME)).toEqual({ title: 'Cafe & Co', description: 'Warm coffee' });
    expect(pageMeta(setTitle(HOME, 'A < B')).title).toBe('A < B');
    expect(pathForAddress('/Our Menu/')).toBe('our-menu.html');
    expect(pathForAddress('Меню')).toBe('меню.html');
    expect(() => pathForAddress('..')).toThrow();
  });
});

describe('preview document', () => {
  it('folds the site files into the page and remembers picture addresses', async () => {
    const files: Record<string, string> = {
      'css/s.css': 'body{background:url(../img/b.png)}',
      'img/b.png': 'B',
      'img/a.png': 'A',
    };
    const out = await selfContained(
      '<link rel="stylesheet" href="css/s.css"><img src="img/a.png" srcset="x 2x"><img src="https://e.test/c.png">',
      'index.html',
      async (p) => (files[p] ? new TextEncoder().encode(files[p]) : null),
    );
    expect(out).toContain('<style>body{background:url("data:image/png;base64,Qg==")}</style>');
    expect(out).toContain('src="data:image/png;base64,QQ==" data-eol-src="img/a.png"');
    expect(out).not.toContain('srcset');
    expect(out).toContain('src="https://e.test/c.png"');
  });

  it('adds or replaces the description', () => {
    expect(pageMeta(setDescription(HOME, 'New')).description).toBe('New');
    expect(pageMeta(setDescription('<head></head>', 'A "b"')).description).toBe('A "b"');
  });
});

describe('pages in the draft', () => {
  it('creates, moves and deletes pages in the shared draft, then publishes them', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Cafe' });
    const enc = (s: string) => new TextEncoder().encode(s);
    await core.writeDraft(site.id, [
      {
        path: 'index.html',
        content: enc('<title>Home</title><a href="about.html#x">About</a>'),
      },
      { path: 'about.html', content: enc('<title>About</title><a href="index.html">Home</a>') },
    ]);
    await core.publish(site.id, { message: 'first' });

    await core.createPage(site.id, { address: 'team/anna', title: 'Anna', copyFrom: 'about.html' });
    await core.movePage(site.id, 'about.html', 'story');
    const pages = await core.listPages(site.id);
    expect(pages.map((p) => [p.url, p.title, p.change])).toEqual([
      ['/', 'Home', 'modified'],
      ['/story', 'About', 'added'],
      ['/team/anna', 'Anna', 'added'],
    ]);
    const read = async (p: string) =>
      new TextDecoder().decode(await core.readFile(site.id, p, 'draft'));
    expect(await read('index.html')).toContain('href="/story#x"');
    expect(await read('team/anna.html')).toContain('href="/index.html"');
    await expect(core.deletePage(site.id, 'index.html')).rejects.toThrow('home page');
    await expect(
      core.createPage(site.id, { address: 'story', title: 'x', copyFrom: 'index.html' }),
    ).rejects.toThrow('already');
    await core.deletePage(site.id, 'team/anna.html');
    await core.publish(site.id, { message: 'second', author: 'user' });
    expect((await core.listPages(site.id)).every((p) => !p.change)).toBe(true);
  });
});
