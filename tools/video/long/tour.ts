/* eslint-disable @typescript-eslint/no-explicit-any -- a script that drives a page */
// "Your AI made a website. Now what?"  vite-node tools/video/long/tour.ts
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { studio } from './studio';
import { R } from '../harness';
const { callTool } = await import(R + '/packages/core/src/tools.ts');
const { diagnose } = await import(R + '/packages/doctor/src/index.ts');
const mock = await import(R + '/packages/doctor/test/mock.ts');
const {
  OUT,
  W,
  w,
  p,
  ctx,
  cam,
  chapters,
  lengths,
  LOGO,
  now,
  snap,
  hold,
  centre,
  move,
  ripple,
  click,
  scrollTo,
  reveal,
  zoom,
  type,
  settle,
  go,
  say,
  showCard,
  playCard,
  animateCard,
  chapter,
  sayOnCard,
  finish,
} = await studio('tour');

// ---- the site the "AI made", as a zip
const zipDir = `${OUT}/site`;
mkdirSync(zipDir, { recursive: true });
writeFileSync(`${zipDir}/index.html`, w.page(false));
writeFileSync(
  `${zipDir}/bread.webp`,
  readFileSync(R + '/apps/web/public/landing/sourdough-960.webp'),
);
rmSync(`${OUT}/bakery.zip`, { force: true });
execFileSync('zip', ['-qj', `${OUT}/bakery.zip`, `${zipDir}/index.html`, `${zipDir}/bread.webp`]);

// The browser does not hand the bytes of a chosen file to the harness, so the same form is put
// together here and sent to the same page.
await ctx.route('https://eolian.app/start', async (route: any) => {
  const req = route.request();
  if (req.method() !== 'POST') return route.fallback();
  const form = new FormData();
  form.set('action', 'import');
  form.set(
    'archive',
    new File([readFileSync(`${OUT}/bakery.zip`)], 'bakery.zip', { type: 'application/zip' }),
  );
  const body = new Request('https://eolian.app/start', { method: 'POST', body: form });
  const res = await w.mf.dispatchFetch('https://eolian.app/start', {
    method: 'POST',
    headers: { 'content-type': body.headers.get('content-type')!, origin: 'https://eolian.app' },
    body: Buffer.from(await body.arrayBuffer()),
  });
  await route.fulfill({ status: res.status, contentType: 'text/html', body: await res.text() });
});

const button = (name: string) => p.getByRole('button', { name, exact: true }).first();
const link = (name: string) => p.getByRole('link', { name, exact: true }).first();

// ================= the story
chapters.push({ t: 0, title: 'Your AI made a website. Now what?' });
await sayOnCard('hook1', `<h1 class="r">Your AI made<br>a <i>website</i>.</h1>`);
await sayOnCard(
  'hook2',
  `<h1 class="r">Where do you put it?</h1><h1 class="r">How do you <i>change</i> it?</h1>`,
);
await sayOnCard(
  'hook3',
  `<svg class="r mark" viewBox="0 0 64 64">${LOGO}</svg><div class="r word">Eolian</div><div class="r sub">Websites without an admin panel</div>`,
);

// ---- 1. online
await chapter('Step 1', 'Put it <i>online</i>', 'Put it online from a zip');
await go('https://eolian.app/start');
await say('start1', () => zoom(1.06, { x: 640, y: 330 }, 2.5));
const file = p.locator('input[type=file]').first();
await say('start2', async () => {
  await zoom(1, undefined, 0.6);
  await reveal(file);
  await move(await centre(file, 0.15), 1);
  await ripple();
  await file.setInputFiles(`${OUT}/bakery.zip`);
  await zoom(1.35, await centre(file), 1);
});
await say('start3', async () => {
  await zoom(1, undefined, 0.6);
  await click(button('Publish my site'));
  await settle();
});
const result = p.locator('#result');
await result.waitFor();
await say('start4', async () => {
  await reveal(result.locator('h2'));
  await zoom(1.06, { x: W / 2, y: (await centre(result.locator('h2'), 0.5, 3)).y }, 1.2);
});
const siteUrl: string = await result.locator('a[target=_blank]').first().getAttribute('href');
const claimUrl: string = await link('Keep this site').getAttribute('href');
await say('start5', async () => {
  await zoom(1, undefined, 0.6);
  const open = link('Open it');
  await reveal(open);
  await move(await centre(open), 0.8);
  await ripple();
  await go(siteUrl);
  await hold(1);
  await scrollTo(520, 2.2);
});
await say('start6', async () => {
  await go('https://eolian.app/start');
  await showCard(
    `<div class="r n">Keep it</div><h1 class="r">No owner:<br>deleted after <i>48 hours</i></h1>`,
  );
  await playCard(3.5);
});

// ---- claim
await go(
  new URL(claimUrl, 'https://eolian.app').href.replace(/^https:\/\/[^/]+/, 'https://eolian.app'),
);
await say('claim1', async () => {
  await zoom(1.15, { x: 640, y: 380 }, 1.5);
  await zoom(1, undefined, 0.5);
  await click(button('Add to my account'));
  await settle();
});
const siteId = p.url().match(/site_[0-9a-f]+/)?.[0];
if (!siteId) throw new Error('claim did not end on the site: ' + p.url());
w.previewSite = siteId;

// ---- 2. the dashboard and the agent
await chapter('Step 2', 'Change it by <i>asking</i>', 'Change it by asking your AI agent');
const dash = `https://eolian.app/dashboard/${siteId}`;
await go(dash);
await say('dash1', () => zoom(1.18, { x: 640, y: 360 }, 3));
const ask = p.locator('#ask-text');
await say('dash2', async () => {
  await zoom(1, undefined, 0.7);
  await click(ask);
  await zoom(1.5, await centre(ask), 0.8);
  await type('add Sunday opening hours, 8 to 14');
});
await say('dash3', async () => {
  await move(await centre(p.locator('.ask-send').first()), 0.8);
  await hold(1);
  await zoom(1, undefined, 1);
});
// the agent's side, through the same tools an agent has
await w.core.writeDraft(siteId, [{ op: 'put', path: 'index.html', content: w.enc(w.page(true)) }]);
await w.core.requestPublish(siteId, { message: 'Added Sunday opening hours' });
await say('agent1', async () => {
  await showCard(
    `<div class="r n">Your agent</div><h1 class="r">writes a <i>draft</i>,</h1><h1 class="r">then asks you.</h1>`,
  );
  await playCard(4.5);
});
await go(dash);
await say('agent2', async () => {
  const review = link('Review');
  await move(await centre(review, 0.5, -1), 0.8);
  await zoom(1.3, await centre(review), 0.8);
  await hold(1);
  await click(review);
  await settle();
  cam.z = 1;
  cam.x = cam.y = 0;
});
await say('review1', async () => {
  await scrollTo(250, 1.5);
  await hold(1);
  await zoom(1.25, { x: 640, y: 420 }, 2);
});
const publish = button('Publish');
await say('review2', async () => {
  await zoom(1, undefined, 0.7);
  await reveal(publish);
  const note = p.locator('textarea').first();
  await move(await centre(note), 1.2);
});
await say('review3', () => click(publish), 0.2);
await settle();
await say('review4', async () => {
  await go(siteUrl);
  await scrollTo(330, 1.6);
  const hours = p.locator('.hours');
  await zoom(1.5, await centre(hours), 1.2);
});

// ---- 3. by hand
await chapter('Step 3', 'Or change it <i>yourself</i>', 'Edit text yourself, no AI');
await go(dash);
await say('text1', async () => {
  await click(link('Text'));
  await settle();
  cam.z = 1;
});
const h1 = p.frameLocator('iframe').first().locator('h1');
await say('text2', async () => {
  await click(h1);
  await p.keyboard.press('Control+A');
  await snap(6);
  await type('Fresh bread, every morning.', 0.09);
});
await say('text3', async () => {
  await click(p.locator('[data-publish]'));
  await settle();
  await hold(0.8);
  await go(siteUrl);
  await scrollTo(230, 1.2);
});

// ---- 4. facts and rules
await chapter('Step 4', 'Stop AI from making <i>mistakes</i>', 'Facts and rules: stop AI mistakes');
await callTool(
  {
    core: w.core,
    resolveSite: async () => w.core.getSite(siteId),
    urls: { live: () => '', preview: async () => '' },
  },
  'canon_propose',
  {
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
  },
);
const facts = `${dash}/facts`;
await say('facts1', async () => {
  await showCard(
    `<h1 class="r">A wrong price.</h1><h1 class="r">A promise you<br><i>never</i> made.</h1>`,
  );
  await playCard(lengths.facts1!);
});
await go(facts);
await say('facts2', () => zoom(1.3, { x: 640, y: 330 }, 2));
await say('facts3', async () => {
  await hold(2);
  await zoom(1.15, { x: 640, y: 380 }, 0.8);
  await click(button('Confirm ticked'));
  await settle();
  await go(facts);
  const rule = p.getByRole('heading', { name: 'Rules', exact: true });
  await reveal(p.getByRole('button', { name: 'Remove', exact: true }).last());
  await zoom(1.3, await centre(rule, 3, 3), 1);
});
const claim = w.page(true).replace('Bread that takes its time.', 'The cheapest bread in town.');
await w.core.writeDraft(siteId, [{ op: 'put', path: 'index.html', content: w.enc(claim) }]);
await say('facts4', async () => {
  await go(`${dash}/review`);
  await scrollTo(230, 1.2);
  await zoom(1.45, { x: 800, y: 430 }, 1.5);
});
const finding = p.getByText('forbids').first();
await say('facts5', async () => {
  await zoom(1, undefined, 0.6);
  await reveal(publish);
  await zoom(1.45, await centre(finding), 1.2);
  await hold(1.5);
  await zoom(1.25, await centre(publish, 0.5, -1), 0.8);
  await move(await centre(publish), 0.8);
});
await say('facts6', () => zoom(1, undefined, 1.5));
await w.core.discardDraft(siteId);

// ---- 5. history
await chapter('Step 5', 'Go back <i>any time</i>', 'Version history and restore');
await go(dash);
await say('history1', async () => {
  await click(button('Site'));
  await hold(0.6);
  await click(p.locator('dialog[open]').getByText('History', { exact: true }).first());
  await hold(0.5);
});
await say('history2', async () => {
  const restore = p.locator('#versions').getByRole('button', { name: 'Restore' }).last();
  await click(restore);
  await settle();
  await hold(0.8);
  await go(siteUrl);
  await scrollTo(230, 1.2);
});

// ---- 6. doctor
await chapter('Step 6', '<i>Site Doctor</i>', 'Site Doctor: check any domain');
const net = mock.healthyWorld('example.com');
net.markdown = false;
delete net.dns['_dmarc.example.com|TXT'];
net.sites['https://example.com/robots.txt'].body = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'Claude-SearchBot',
  'PerplexityBot',
]
  .map((bot) => `User-agent: ${bot}\nDisallow: /\n`)
  .join('\n');
net.sites['http://example.com/'] = { status: 200 };
const report = await diagnose('example.com', { fetch: mock.makeFetch(net), now: () => new Date() });
await ctx.route('https://eolian.app/api/doctor', (r: any) =>
  r.fulfill({ json: { report, previous: null, cached: false } }),
);
await go('https://eolian.app/doctor');
const domain = p.locator('#domain');
await say('doctor1', async () => {
  await hold(1);
  await click(domain);
  await zoom(1.3, await centre(domain), 0.8);
  await type('example.com', 0.1);
});
await say('doctor2', async () => {
  await zoom(1, undefined, 0.7);
  await click(p.locator('#submit'));
  await p.waitForTimeout(2500);
});
await say('doctor3', () => zoom(1.25, { x: 380, y: 330 }, 1.5));
await say('doctor4', async () => {
  await zoom(1, undefined, 0.8);
  const y = await p.evaluate(() => window.scrollY);
  await scrollTo(y + 420, 2.5);
  await hold(1.5);
  await scrollTo(y + 900, 3);
  await hold(1);
});

// ---- end
chapters.push({ t: now(), title: 'Summary' });
await sayOnCard(
  'outro1',
  `<h1 class="r">Put it online.</h1><h1 class="r">Change it.</h1><h1 class="r">Stay in <i>control</i>.</h1>`,
);
await showCard(
  `<svg class="r mark" viewBox="0 0 64 64">${LOGO}</svg><div class="r word">Eolian</div><div class="r sub">Websites without an admin panel</div><div class="r url">eolian.app</div><small class="r">Free open beta</small>`,
);
await say('outro2', () => animateCard(lengths.outro2! + 1.5), 0);

await finish();
