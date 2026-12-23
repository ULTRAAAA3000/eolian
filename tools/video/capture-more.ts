/* eslint-disable @typescript-eslint/no-explicit-any -- a script for Node and a bare page */
// Screens for videos 02 to 04. Run capture.ts first (it copies the fonts).
import { mkdirSync } from 'node:fs';
import { world, browser } from './world';
import { R } from './harness';
const { callTool } = await import(R + '/packages/core/src/tools.ts');
const { diagnose } = await import(R + '/packages/doctor/src/index.ts');
const mock = await import(R + '/packages/doctor/test/mock.ts');
process.chdir(R + '/tools/video');
mkdirSync('shots', { recursive: true });

const desktop = {
  viewport: { width: 900, height: 900 },
  deviceScaleFactor: 3,
  isMobile: false,
  hasTouch: false,
};
let w: any;
let p: any;
const go = async (u: string) => {
  await p.goto(u, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1200);
};
const shot = async (n: string, fullPage = false) => {
  await p.screenshot({ path: `shots/${n}.png`, fullPage });
  console.log('shot', n);
};
/** Where an element is on the page, in CSS px: used to aim the camera and the cursor. */
const where = async (n: string, loc: any) => {
  const b = await loc.boundingBox();
  const y = await p.evaluate(() => window.scrollY);
  console.log('box', n, b && [b.x + b.width / 2, b.y + y + b.height / 2].map(Math.round).join(' '));
};

// ---- 02: facts and rules, on a computer
w = await world();
{
  const { b, ctx } = await browser(w, desktop);
  p = await ctx.newPage();
  const tools = {
    core: w.core,
    resolveSite: async () => w.core.getSite(w.site.id),
    urls: { live: () => '', preview: async () => '' },
  };
  await callTool(tools, 'canon_propose', {
    facts: [
      {
        id: 'price.sourdough',
        type: 'price',
        label: 'Sourdough loaf',
        value: '4.50',
        currency: 'EUR',
      },
      { id: 'hours', type: 'hours', label: 'Opening hours', hours: { sat: '8-14', sun: '8-14' } },
      { id: 'phone', type: 'phone', label: 'Phone', value: '+420 123 456 789' },
    ],
    rules: [{ kind: 'ban', phrases: ['cheapest'], words: 'Never say we are the cheapest' }],
  });
  const facts = `https://eolian.app/dashboard/${w.site.id}/facts`;
  await go(facts);
  await shot('c-proposed', true);
  const confirm = p.getByRole('button', { name: 'Confirm ticked' });
  await where('confirm', confirm);
  await confirm.click();
  await p.waitForTimeout(1500);
  await go(facts);
  await shot('c-confirmed', true);

  const claim = (h1: string) => w.page(false).replace('Bread that takes its time.', h1);
  const review = `https://eolian.app/dashboard/${w.site.id}/review`;
  w.draftHtml = claim('The cheapest bread in town.');
  await w.core.writeDraft(w.site.id, [
    { op: 'put', path: 'index.html', content: w.enc(w.draftHtml) },
  ]);
  await go(review);
  await shot('c-blocked', true);
  await where('publish-off', p.getByRole('button', { name: 'Publish', exact: true }));
  await where('finding', p.getByText('forbids').first());
  // the same line on a phone, where it wraps and stays readable when lifted out of the screen
  await p.setViewportSize({ width: 390, height: 844 });
  await p.getByText('forbids').first().screenshot({ path: 'shots/c-finding.png' });
  await p.setViewportSize(desktop.viewport);
  w.draftHtml = claim('Honest bread, baked this morning.');
  await w.core.writeDraft(w.site.id, [
    { op: 'put', path: 'index.html', content: w.enc(w.draftHtml) },
  ]);
  await go(review);
  await shot('c-fixed', true);
  await where('publish-on', p.getByRole('button', { name: 'Publish', exact: true }));
  await b.close();
}
await w.mf.dispose();

// ---- 03: just the site, changed by one sentence each time, and its history
w = await world();
{
  const variants: [string, string, (s: string) => string][] = [
    ['s-hours', 'Added Sunday opening hours', () => w.page(true)],
    [
      's-german',
      'Translated to German',
      () =>
        w
          .page(true)
          .replace('lang="en"', 'lang="de"')
          .replace('Bread · Visit · Contact', 'Brot · Besuch · Kontakt')
          .replace('Bread that takes its time.', 'Brot, das sich Zeit nimmt.')
          .replace(
            'Sourdough and morning buns, baked in small batches.</p>',
            'Sauerteig und Brötchen, in kleinen Mengen gebacken.</p>',
          )
          .replace('New opening hours', 'Neue Öffnungszeiten')
          .replace('Sunday 8 to 14', 'Sonntag 8 bis 14')
          .replace('Sourdough loaf', 'Sauerteigbrot')
          .replace('Rye, seeded', 'Roggen mit Saaten')
          .replace('Butter croissant', 'Buttercroissant'),
    ],
  ];
  const { b, ctx } = await browser(w, { viewport: { width: 390, height: 693 } });
  p = await ctx.newPage();
  const live = `https://${w.site.slug}.eolian.fyi/`;
  const publish = async (name: string, message: string, html: string) => {
    w.liveHtml = html;
    await w.core.writeDraft(w.site.id, [{ op: 'put', path: 'index.html', content: w.enc(html) }]);
    await w.core.publish(w.site.id, { message, author: 'user' });
    await go(live);
    await shot(name);
  };
  await go(live);
  await shot('s-start');
  let last = '';
  for (const [name, message, html] of variants) {
    last = html('');
    await publish(name, message, last);
  }
  const night = last.replace(
    '</style>',
    'body{background:#14100d;color:#f6eadb}p{color:#bfae9b}.list,.list div{border-color:#3a2d22}.hours,.cta{background:#f3b45c;color:#1c120a}</style>',
  );
  await publish('s-dark', 'Dark colours', night);
  await b.close();

  const phone = await browser(w);
  p = await phone.ctx.newPage();
  await go(`https://eolian.app/dashboard/${w.site.id}`);
  await p.evaluate(() => (document.getElementById('versions') as HTMLDialogElement).showModal());
  await p.waitForTimeout(900);
  await shot('s-history');
  await phone.b.close();
}
await w.mf.dispose();

// ---- 04: what AI assistants can read, Site Doctor on a computer
w = await world();
{
  const { b, ctx } = await browser(w, desktop);
  p = await ctx.newPage();
  const net = mock.healthyWorld('example.com');
  net.markdown = false;
  delete net.sites['https://example.com/llms.txt'];
  net.sites['https://example.com/robots.txt'].body = [
    'GPTBot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'ClaudeBot',
    'Claude-SearchBot',
    'Claude-User',
    'PerplexityBot',
  ]
    .map((bot) => `User-agent: ${bot}\nDisallow: /\n`)
    .join('\n');
  net.sites['https://example.com/'].body =
    '<html><head></head><body><div id="root"></div><script src="/app.js"></script></body></html>';
  const report = await diagnose('example.com', {
    fetch: mock.makeFetch(net),
    now: () => new Date(),
  });
  console.log(report.score, report.findings.map((f: any) => `${f.ruleId}:${f.status}`).join(' '));
  await ctx.route('https://eolian.app/api/doctor', (r: any) =>
    r.fulfill({ json: { report, previous: null, cached: false } }),
  );
  await go('https://eolian.app/doctor');
  await p.locator('#domain').fill('example.com');
  await p.locator('#submit').click();
  await p.waitForTimeout(2500);
  await shot('d-full', true);
  for (const t of [
    'AI assistants can read',
    'Guide for AI',
    'Title, description',
    'Text is readable',
    'Markdown for AI',
  ])
    await where(t, p.getByText(t).first());
  await where('score', p.getByText('OF 100').or(p.getByText('of 100')).first());
  await b.close();
}
await w.mf.dispose();
