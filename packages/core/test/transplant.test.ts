import { describe, expect, it } from 'vitest';
import {
  cancelCopy,
  MAX_PAGES,
  checkProof,
  pageText,
  RenderBusy,
  parseSiteUrl,
  placeFor,
  rewriteCss,
  startCopy,
  stepCopy,
  transformPage,
  type Download,
  type EngineDeps,
  type PageHooks,
} from '../src/transplant';
import { deleteAccountData } from '../src/maintenance';
import { dec, enc, setup } from './helpers';

const BASE = new URL('https://www.shop.example/about/');
const keep: PageHooks = {
  asset: (u) => `/a/${u.pathname.split('/').pop()}`,
  link: (u) => u.toString(),
  form: (f) => `https://eolian.test/f/s/${f.type}`,
};

describe('addresses', () => {
  it('takes public web addresses only', () => {
    expect(parseSiteUrl('shop.example').toString()).toBe('https://shop.example/');
    for (const bad of [
      'http://127.0.0.1/',
      'http://[::1]/',
      'http://localhost/',
      'https://user:pw@shop.example/',
      'https://shop.example:8080/',
      'file:///etc/passwd',
      'http://2130706433/',
      'https://printer.local/',
      'https://intranet/',
    ])
      expect(() => parseSiteUrl(bad), bad).toThrow();
  });

  it('keeps page addresses, and says when it cannot', () => {
    const at = (p: string) => placeFor(new URL(p, BASE));
    expect(at('/')).toMatchObject({ file: 'index.html', address: '/' });
    expect(at('/about')).toMatchObject({ file: 'about/index.html', address: '/about' });
    expect(at('/a/b/')).toMatchObject({ file: 'a/b/index.html', address: '/a/b' });
    expect(at('/x.html')).toMatchObject({ file: 'x.html', address: '/x.html' });
    expect(at('/x.php')).toMatchObject({ file: 'x/index.html', moved: true });
    expect(at('/?p=12')).toBeNull();
    expect(at('/.git/config')).toBeNull();
    expect(at('/collections/x')).toBeNull();
    expect(at('/%E0%A4%A')).toBeNull();
  });
});

describe('a hostile page', () => {
  const hostile = `<!doctype html><html><head>
    <base href="https://cdn.shop.example/">
    <meta http-equiv="refresh" content="0;url=https://evil.example">
    <script src="https://evil.example/x.js"></script>
    <link rel="preload" href="/x"><link rel="stylesheet" href="site.css">
    <style>a{background:url(bg.png)}</style></head><body onload="x()">
    <img src=x.png onerror="alert(1)"><a href="javascript:alert(1)">a</a>
    <a href=" JaVaScRiPt:alert(1)">b</a><a href="data:text/html,<script>alert(1)</script>">c</a>
    <iframe srcdoc="<script>x</script>"></iframe><iframe src="https://evil.example/f"></iframe>
    <iframe src="https://www.youtube.com/embed/abc" onload="x"></iframe>
    <svg><script>alert(1)</script><a xlink:href="javascript:alert(1)"><set attributeName="href" to="javascript:x"/></a><style><img src=x onerror=alert(1)></style></svg>
    <math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>
    <noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>
    <!--[if IE]><script>alert(1)</script><![endif]-->
    <object data="x.swf"></object><template><img src=x onerror=1></template>
    <script type="application/ld+json">{"name":"</scr"}</script>
    <div style="width:expression(alert(1));background:url(javascript:alert(1))">t</div>
    </body></html>`;
  const { html, facts } = transformPage(hostile, BASE, keep);

  it('leaves nothing that runs', () => {
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/javascript:|vbscript:|data:text\/html/i);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain('<script type="application/ld+json">{"name":"\\u003c/scr"}</script>');
    expect(html).not.toMatch(
      /http-equiv|<base|<object|<noscript|<!--|srcdoc|evil\.example|expression\(/,
    );
  });

  it('keeps the video, rewrites what is loaded, and reports what went', () => {
    expect(html).toContain('src="https://www.youtube.com/embed/abc"');
    expect(html).toContain('<img src="/a/x.png">');
    expect(html).toContain('<link rel="stylesheet" href="/a/site.css">');
    expect(html).toContain('url("/a/bg.png")');
    expect(facts.droppedFrames).toEqual(['evil.example']);
    expect(facts.scripts).toBe(2);
  });

  it('gives forms our address and throws away sign-in and card forms', () => {
    const out = transformPage(
      `<form action="https://old.example/send" onsubmit="x"><input type=hidden name=csrf value=1>
       <input placeholder="Your email"><textarea name="_msg"></textarea></form>
       <form action="/login"><input type=password name=p></form>
       <form><input autocomplete="cc-number"></form>
       <button formaction="https://evil.example">b</button>`,
      BASE,
      keep,
    );
    expect(out.html).toContain('action="https://eolian.test/f/s/message"');
    expect(out.html).toContain('name="Your email"');
    expect(out.html).toContain('name="msg"');
    expect(out.html).not.toMatch(/csrf|password|cc-number|old\.example|formaction/);
    expect(out.facts.forms.map((f) => f.type)).toEqual(['message', 'login', 'payment']);
  });

  it('refuses pages that are too large to take apart', () => {
    expect(() => transformPage('<div>'.repeat(30_000), BASE, keep)).toThrow(/too large/);
  });

  it('cannot close a style element from inside a stylesheet', () => {
    const css = rewriteCss(
      'a::after{content:"</style><script>x</script>"} @import "more.css"; /* url(no) */',
      BASE,
      (u) => `/m${u.pathname}`,
    );
    expect(css).not.toContain('</style');
    expect(css).not.toContain('<script');
    expect(css).toContain('@import "/m/about/more.css"');
    expect(css).toContain('/* url(no) */');
  });
});

describe('hidden ways to load or run something', () => {
  it('finds every address a stylesheet can load, however it is written', () => {
    for (const css of [
      'a{background:\\75rl(http://evil.example/a)}',
      'a{background:u\\72 l("http://evil.example/a")}',
      '@\\69mport "http://evil.example/a.css";',
      '@import"http://evil.example/a.css";',
      '@import/**/url( http://evil.example/a.css ) screen;',
      'a{background:image-set("http://evil.example/a.png" 1x)}',
      ':root{--x:"//evil.example/a.png"} a{background:image-set(var(--x) 1x)}',
      'a{background:url(http://evil.example/a b)}',
      'a{background:url("http://evil.example/a',
      'a{content:"\\\n";background:url(http:\\/\\/evil.example/a)}',
    ])
      expect(
        rewriteCss(css, BASE, () => null),
        css,
      ).not.toContain('evil.example');
  });

  it('leaves ordinary styles as they are', () => {
    const css =
      '@charset "utf-8";@namespace svg url(http://www.w3.org/2000/svg);html{scroll-behavior:smooth}a[href^="http://"]::after{content:"\\2197 a/b"}.a\\:b{fill:url(#g);width:calc(1px + 2%)}';
    expect(rewriteCss(css, BASE, () => null)).toBe(css.replace('url(#g)', 'url("#g")'));
    expect(rewriteCss('@import url(b.css) screen;', BASE, (u) => u.pathname)).toMatch(
      /^@import\s+"\/about\/b\.css"\s+screen;$/,
    );
  });

  it('keeps frames to the real video and map hosts, and SVG paint inside the page', () => {
    const { html } = transformPage(
      `<iframe src="https://google.xy.tk/maps/embed"></iframe><iframe src="https://www.google.cz/maps/embed?pb=1"></iframe>
       <svg><rect fill="url(http://evil.example/a)" stroke="url(#g)"/></svg>
       <svg><xmp>&lt;img src=x onerror=1&gt;</xmp></svg><a href="java&#10;script:alert(1)">x</a>`,
      BASE,
      { ...keep, asset: () => null },
    );
    expect(html).not.toMatch(/xy\.tk|evil\.example|onerror|script:/);
    expect(html).toContain('www.google.cz/maps/embed');
    expect(html).toContain('stroke="url(&quot;#g&quot;)"');
  });

  it('gives up on hostile input quickly', () => {
    const start = performance.now();
    rewriteCss('url('.repeat(200_000), BASE, () => null);
    rewriteCss(`a{b:"${'\\'.repeat(500_000)}`, BASE, () => null);
    transformPage(`<img srcset="a${' '.repeat(900_000)}b">`, BASE, keep);
    expect(() => transformPage('<div>'.repeat(20_000), BASE, keep)).toThrow(/nested/);
    expect(() =>
      transformPage('<p></p>'.repeat(24_000) + '</a>'.repeat(40_000), BASE, keep),
    ).toThrow(/too large/);
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it('keeps the sizes of a srcset', () => {
    const { html } = transformPage('<img srcset="a.png 1x, /b,c.png 2x,d.png">', BASE, {
      ...keep,
      asset: (u) => u.pathname,
    });
    expect(html).toContain('srcset="/about/a.png 1x, /b,c.png 2x, /about/d.png"');
  });
});

const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

const HOME = `<!doctype html><html><head><title>Shop</title><meta name="description" content="d">
<meta name="eolian-verify" content="TOKEN"><link rel="stylesheet" href="/s.css"></head><body>
<h1>Welcome to the shop, we sell many good things every day</h1><img src="https://cdn.example/logo.png">
<a href="/about">About</a> <a href="/menu.pdf">Menu</a> <a href="/?p=1">Old</a> <a href="https://elsewhere.example/">x</a>
<form><input name="email"><textarea name="message"></textarea></form><script>go()</script></body></html>`;
const ABOUT = `<html><head><title>About</title></head><body><p>About us and our long story here</p><a href="/">Home</a><a href="/gone">Gone</a></body></html>`;

async function site(home = HOME, about = ABOUT) {
  const { core, db, blobs } = await setup();
  const account = await core.upsertAccount({ googleSub: 'g1', email: 'a@x.com' });
  const token = await core.transplant.proofToken(account.id, 'shop.example');
  const files: Record<string, [string, Uint8Array]> = {
    '/': ['text/html', enc(home.replace('TOKEN', token))],
    '/about': ['text/html', enc(about)],
    '/s.css': ['text/css', enc('body{background:url(logo.png)} @font-face{src:url(/nope.woff)}')],
    '/logo.png': ['image/png', PNG],
    '/menu.pdf': ['application/pdf', enc('%PDF-1.4 1 0 obj <<>> endobj')],
  };
  const download: Download = async (url) => {
    const found = files[url.pathname];
    return {
      url,
      status: found ? 200 : 404,
      contentType: found?.[0] ?? 'text/html',
      bytes: found?.[1] ?? enc('<html>nope</html>'),
    };
  };
  const deps: EngineDeps = {
    core,
    download,
    lookupTxt: async () => [],
    render: async (url) => ({
      html: dec(files[url.pathname]![1]),
      finalUrl: url,
      status: 200,
    }),
    formUrl: (s, name) => `https://eolian.test/f/${s.slug}/${name}`,
  };
  return { core, db, blobs, account, deps, token, download };
}

async function run(deps: EngineDeps, accountId: string, jobId: string) {
  for (let i = 0; i < 30; i++) {
    const job = await stepCopy(accountId, jobId, deps);
    if (!['rendering', 'assets', 'building'].includes(job.status)) return job;
  }
  throw new Error('did not finish');
}

describe('proof of ownership', () => {
  it('accepts a DNS record, a file or a tag in the head, and nothing else', async () => {
    const { download, token } = await site();
    const origin = new URL('https://shop.example/');
    const none = async () => [] as string[];
    expect(await checkProof(origin, token, { lookupTxt: none, download })).toBe('meta');
    expect(await checkProof(origin, 'other', { lookupTxt: none, download })).toBeNull();
    expect(
      await checkProof(origin, 't1', { lookupTxt: async () => ['eolian-verify=t1'], download }),
    ).toBe('dns');
    const fake =
      (html: string): Download =>
      async (url) => ({
        url: url.pathname === '/' ? url : new URL('https://attacker.example/x'),
        status: 200,
        contentType: 'text/html',
        bytes: enc(url.pathname === '/' ? html : 't1'),
      });
    // A tag in a comment or in the body (a guest book) is not the owner's.
    for (const html of [
      '<head></head><body><meta name="eolian-verify" content="t1"></body>',
      '<head><!-- <meta name="eolian-verify" content="t1"> --></head><body></body>',
    ])
      expect(await checkProof(origin, 't1', { lookupTxt: none, download: fake(html) })).toBeNull();
  });

  it('reads the page in its own encoding', () => {
    const bytes = Uint8Array.from([0xcf, 0xf0, 0xe8]);
    expect(pageText({ contentType: 'text/html; charset=windows-1251', bytes })).toBe('При');
    expect(pageText({ contentType: 'text/html; charset=nonsense', bytes: enc('ž') })).toBe('ž');
  });

  it('will not copy without it', async () => {
    const { deps, account, core } = await site(HOME.replace('TOKEN', 'somebody-else'));
    await expect(startCopy('shop.example', account.id, deps)).rejects.toThrow(/proof/);
    expect(await core.listSitesForAccount(account.id)).toHaveLength(0);
  });
});

describe('copying', () => {
  it('builds a draft that passes the checks, with the same addresses', async () => {
    const { deps, account, core, blobs } = await site();
    const started = await startCopy('shop.example', account.id, deps);
    await expect(startCopy('shop.example', account.id, deps)).rejects.toThrow(/still running/);
    const job = await run(deps, account.id, started.id);
    expect(job.status).toBe('done');
    expect(job.data.problems).toEqual([]);
    const read = async (path: string) => dec(await core.readFile(job.siteId, path, 'draft'));
    const home = await read('index.html');
    expect(home).toContain('href="/about"');
    expect(home).toMatch(/href="\/moved-assets\/\d+-menu\.pdf"/);
    expect(home).toMatch(/src="\/moved-assets\/\d+-logo\.png"/);
    expect(home).toContain('href="https://shop.example/?p=1"');
    expect(home).toMatch(/action="https:\/\/eolian\.test\/f\/[a-z0-9-]+\/contact"/);
    expect(home).not.toContain('go()');
    expect(home).not.toContain('eolian-verify');
    expect(await read('about/index.html')).toContain('href="https://shop.example/gone"');
    const css = job.data.assets.find((a) => a.path?.endsWith('.css'))!;
    expect(await read(css.path!)).toContain('url("data:,")');
    expect(job.data.forms).toEqual([{ name: 'contact', page: '/', fields: ['email', 'message'] }]);
    expect((await core.getSite(job.siteId)).liveCommitId).toBeNull();
    expect(await blobs.get(`transplant/${job.id}/p0`)).toBeNull();
    // Another account sees nothing of it.
    await expect(stepCopy('somebody', job.id, deps)).rejects.toThrow(/No such/);
  });

  it('adds the pages that only a menu drawn by scripts links to, up to the limit', async () => {
    const { deps, account } = await site();
    const links = Array.from({ length: 25 }, (_, i) => `<a href="/p${i}">p</a>`).join('');
    deps.render = async (url) => ({
      html: `<title>T</title><p>Words enough on this page here</p><a href="/cart">c</a>${url.pathname === '/' ? links : ''}`,
      finalUrl: url,
      status: 200,
    });
    const started = await startCopy('shop.example', account.id, deps);
    const job = await run(deps, account.id, started.id);
    expect(job.status).toBe('done');
    expect(job.data.pages).toHaveLength(MAX_PAGES);
    expect(job.data.pages.map((p) => p.address)).not.toContain('/cart');
    expect(job.data.pages.map((p) => p.address)).toContain('/p0');
    expect(job.data.lost.join()).toMatch(/more pages were found/);
  });

  it('keeps the trap for spam robots in a form', async () => {
    const home = HOME.replace(
      '<textarea name="message">',
      '<input name="_gotcha"><textarea name="message">',
    );
    const { deps, account, core } = await site(home);
    const started = await startCopy('shop.example', account.id, deps);
    const job = await run(deps, account.id, started.id);
    expect(dec(await core.readFile(job.siteId, 'index.html', 'draft'))).toContain('name="_gotcha"');
    expect(job.data.forms[0]!.fields).toEqual(['email', 'message']);
  });

  it('refuses a page that forwards to another site', async () => {
    const { deps, account, core } = await site();
    const started = await startCopy('shop.example', account.id, deps);
    deps.render = async () => ({
      html: '<p>bank</p>',
      finalUrl: new URL('https://bank.example/'),
      status: 200,
    });
    const job = await run(deps, account.id, started.id);
    expect(job.status).toBe('failed');
    expect(await core.listSitesForAccount(account.id)).toHaveLength(0);
  });

  it('opens a page that never answers three times, not for ever', async () => {
    const { deps, account } = await site();
    const started = await startCopy('shop.example', account.id, deps);
    let opened = 0;
    let free = true;
    deps.render = async () => {
      if (!free) opened++;
      throw new RenderBusy('later', free);
    };
    // Turned away before the browser opened: that costs nothing and is not counted.
    for (let i = 0; i < 5; i++)
      await expect(stepCopy(account.id, started.id, deps)).rejects.toBeInstanceOf(RenderBusy);
    free = false;
    for (let i = 0; i < 3; i++)
      await expect(stepCopy(account.id, started.id, deps)).rejects.toBeInstanceOf(RenderBusy);
    expect((await stepCopy(account.id, started.id, deps)).status).toBe('failed');
    expect(opened).toBe(3);
  });

  it('counts relative addresses from where the old site forwarded to', async () => {
    const { deps, account, core } = await site();
    const { download, render } = deps;
    deps.render = async (url) =>
      url.pathname === '/about'
        ? {
            html: '<title>A</title><img src="logo.png"><link rel="stylesheet" href="/s.css">',
            finalUrl: new URL('https://www.shop.example/about/'),
            status: 200,
          }
        : render(url);
    deps.download = async (url) => {
      if (url.pathname === '/about/logo.png')
        return { url, status: 200, contentType: 'image/png', bytes: PNG };
      if (url.pathname === '/s.css')
        return {
          url: new URL('https://cdn.example/v2/s.css'),
          status: 200,
          contentType: 'text/css',
          bytes: enc('a{background:url(logo.png)}'),
        };
      if (url.href === 'https://cdn.example/v2/logo.png')
        return { url, status: 200, contentType: 'image/png', bytes: PNG };
      return download(url, 1e6);
    };
    const started = await startCopy('shop.example', account.id, deps);
    const job = await run(deps, account.id, started.id);
    expect(job.status).toBe('done');
    expect(dec(await core.readFile(job.siteId, 'about/index.html', 'draft'))).toMatch(
      /<img src="\/moved-assets\/\d+-logo\.png">/,
    );
    const css = job.data.assets.find((a) => a.path?.endsWith('.css'))!;
    expect(dec(await core.readFile(job.siteId, css.path!, 'draft'))).toMatch(
      /url\("\/moved-assets\/\d+-logo\.png"\)/,
    );
  });

  it('can be cancelled, and goes with the account', async () => {
    const { deps, account, core, db, blobs } = await site();
    const first = await startCopy('shop.example', account.id, deps);
    await stepCopy(account.id, first.id, deps);
    await cancelCopy(core, account.id, first.id);
    expect(await core.listSitesForAccount(account.id)).toHaveLength(0);
    expect(await blobs.get(`transplant/${first.id}/p0`)).toBeNull();
    const second = await startCopy('shop.example', account.id, deps);
    await stepCopy(account.id, second.id, deps);
    await deleteAccountData({ db, blobs }, account.id);
    expect(await blobs.get(`transplant/${second.id}/p0`)).toBeNull();
    expect(await core.transplant.getJob(account.id, second.id)).toBeNull();
  });
});
