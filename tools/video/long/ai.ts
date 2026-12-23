/* eslint-disable @typescript-eslint/no-explicit-any, no-undef -- a script that drives a page */
// "Can AI find your website?"  vite-node tools/video/long/ai.ts
// The before and after reports come from the real Doctor rules, given the files of each version
// on the same sample domain. Only the network around them is pretended.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { studio } from './studio';
import { R } from '../harness';

const { diagnose } = await import(R + '/packages/doctor/src/index.ts');
const mock = await import(R + '/packages/doctor/test/mock.ts');
const s = await studio('ai');
const { OUT, W, H, w, p, ctx, chapters, lengths, LOGO, say, sayOnCard, chapter } = s;

// ---- the workshop's site, the way an AI tool might hand it over
const style = `<style>
*{margin:0;box-sizing:border-box}body{font-family:system-ui,sans-serif;background:#111614;color:#eef2ec}
header{display:flex;justify-content:space-between;padding:26px 7vw;font-size:15px}header b{font-size:20px;color:#f08a4b}
.top{display:grid;grid-template-columns:1.1fr 1fr;gap:40px;align-items:center;padding:20px 7vw 50px}
h1{font-size:68px;line-height:1;letter-spacing:-.04em}p{margin-top:18px;line-height:1.55;color:#a9b5ac;font-size:18px}
.cta{display:inline-block;margin-top:26px;background:#f08a4b;color:#14100d;border-radius:99px;padding:14px 26px;font-weight:700}
svg{width:100%;height:auto}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;padding:0 7vw 50px}
.cards div{background:#1b231f;border-radius:18px;padding:22px}.cards h2{font-size:18px}.cards strong{display:block;margin-top:12px;font-size:30px;color:#f08a4b}
footer{border-top:1px solid #2a342e;padding:26px 7vw;color:#a9b5ac}
</style>`;
const bike = `<svg viewBox="0 0 400 240" role="img" aria-label="Drawing of a bicycle" fill="none" stroke="#f08a4b" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><circle cx="85" cy="160" r="68"/><circle cx="315" cy="160" r="68"/><path d="M85 160 150 70h115l50 90M150 70l45 90H85M195 160l70-90-12-32h28M132 45h42M150 70l-4-25"/></svg>`;
const content = `<header><b>Copper Wheel</b><span>Repairs · Prices · Visit</span></header>
<section class="top"><div><h1>Your bike, fixed by tomorrow.</h1><p>A small repair workshop in the old town. Bring it in before noon and ride it home the next day.</p><span class="cta">Book a slot</span></div>${bike}</section>
<section class="cards"><div><h2>Quick check</h2><p>Brakes, gears, tyres.</p><strong>€15</strong></div><div><h2>Full service</h2><p>Cleaned, tuned, test ridden.</p><strong>€55</strong></div><div><h2>Puncture</h2><p>While you wait.</p><strong>€9</strong></div></section>
<footer>Open Monday to Saturday, 9 to 18. Phone +420 123 456 789.</footer>`;

const head = (more = '') =>
  `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>Copper Wheel</title>${more}\n${style}\n</head>\n`;
const before = `${head()}<body>\n<div id="app"></div>\n<script>\ndocument.getElementById('app').innerHTML = ${JSON.stringify(content)};\n</script>\n</body>\n</html>\n`;
const description = 'Copper Wheel is a bike repair workshop in the old town. Full service €55.';
const after = `${head(`\n<meta name="description" content="${description}">`)}<body>\n${content}\n</body>\n</html>\n`;
const robots = ['OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot']
  .map((bot) => `User-agent: ${bot}\nDisallow: /\n`)
  .join('\n');
const siteJson = JSON.stringify(
  {
    name: 'Copper Wheel',
    description,
    lang: 'en',
    currency: 'EUR',
    business: { type: 'BikeStore', telephone: '+420 123 456 789' },
  },
  null,
  2,
);

// ---- what Site Doctor sees
let report: unknown;
async function examine(files: Record<string, { type: string; body: string }>, markdown: boolean) {
  const net = mock.healthyWorld('example.com');
  net.markdown = markdown;
  // no llms.txt unless this version serves one
  net.sites['https://example.com/llms.txt'] = { status: 404, body: '' };
  for (const [path, file] of Object.entries(files)) {
    net.sites[`https://example.com/${path}`] = {
      body: file.body,
      headers: { 'content-type': file.type },
    };
  }
  report = await diagnose('example.com', { fetch: mock.makeFetch(net), now: () => new Date() });
  const r = report as any;
  console.log(
    'score',
    r.score,
    r.findings
      .filter((f: any) => f.status !== 'passed')
      .map((f: any) => `${f.ruleId} ${f.status}`)
      .join(', '),
  );
}
await ctx.route('https://eolian.app/api/doctor', (r: any) =>
  r.fulfill({ json: { report, previous: null, cached: false } }),
);

/** A file of the published site as it would be served on the sample domain. */
const served = async (path: string, accept = '*/*') => {
  const res = await w.core.serve(siteId, path, { baseUrl: 'https://example.com/', accept });
  return {
    type: res.headers['content-type'] as string,
    body: new TextDecoder().decode(res.body ?? new Uint8Array()),
  };
};

// ---- the zip
mkdirSync(`${OUT}/site`, { recursive: true });
writeFileSync(`${OUT}/site/index.html`, before);
writeFileSync(`${OUT}/site/robots.txt`, robots);
rmSync(`${OUT}/copper-wheel.zip`, { force: true });
execFileSync('zip', [
  '-qj',
  `${OUT}/copper-wheel.zip`,
  `${OUT}/site/index.html`,
  `${OUT}/site/robots.txt`,
]);
await ctx.route('https://eolian.app/start', async (route: any) => {
  if (route.request().method() !== 'POST') return route.fallback();
  const form = new FormData();
  form.set('action', 'import');
  form.set(
    'archive',
    new File([readFileSync(`${OUT}/copper-wheel.zip`)], 'copper-wheel.zip', {
      type: 'application/zip',
    }),
  );
  const body = new Request('https://eolian.app/start', { method: 'POST', body: form });
  const res = await w.mf.dispatchFetch('https://eolian.app/start', {
    method: 'POST',
    headers: { 'content-type': body.headers.get('content-type')!, origin: 'https://eolian.app' },
    body: Buffer.from(await body.arrayBuffer()),
  });
  await route.fulfill({ status: res.status, contentType: 'text/html', body: await res.text() });
});
// the site before it moved, on the sample domain
await ctx.route(/^https:\/\/example\.com\//, (route: any) =>
  route.fulfill({ body: before, contentType: 'text/html; charset=utf-8' }),
);

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** A file as plain text, large enough to read, with the lines that matter lit. */
const source = (label: string, text: string, lit: RegExp) =>
  `<div class="r n">${label}</div><pre class="r" style="font:21px/1.55 ui-monospace,monospace;text-align:left;background:#060b17;border:1px solid #223256;border-radius:18px;padding:30px 36px;width:1100px;white-space:pre-wrap">${text
    .split('\n')
    .map((l) => (lit.test(l) ? `<b style="color:#2db4ff">${esc(l)}</b>` : esc(l)))
    .join('\n')}</pre>`;
const big = (html: string) => `<h1 class="r">${html}</h1>`;

// ================= the story
chapters.push({ t: 0, title: 'Can AI find your website?' });
await sayOnCard('hook1', big('“Find me a bike repair<br>shop <i>near me</i>.”'));
await sayOnCard('hook2', big('Perfect for people.') + big('Almost <i>empty</i> for AI.'));
await sayOnCard('hook3', big('Can AI find<br>your <i>website</i>?'));

await chapter('Part 1', 'What AI <i>sees</i>', 'What AI sees on your site');
await s.go('https://example.com/');
await s.p.screenshot({ path: `${OUT}/cover-screen.png` });
await say('site1', async () => {
  await s.hold(2.5);
  await s.scrollTo(400, 2.5);
});
const excerpt = before
  .replace(style, '<style> … </style>')
  .replace(/innerHTML = .*;/, 'innerHTML = "<header><b>Copper Wheel</b> … ";');
await say('bot1', async () => {
  await s.showCard(source('index.html, as downloaded', excerpt, /id="app"/));
  await s.animateCard(lengths.bot1!);
});
await say('bot2', () => s.animateCard(lengths.bot2!));
await sayOnCard('bot3', source('robots.txt', robots.trim(), /Disallow/));

await chapter('Part 2', 'Ask <i>Site Doctor</i>', 'Check it with Site Doctor');
await examine(
  {
    '': { type: 'text/html', body: before },
    'robots.txt': { type: 'text/plain', body: robots },
  },
  false,
);
const domain = p.locator('#domain');
async function ask(first: string, second?: string) {
  await s.go('https://eolian.app/doctor');
  await say(first, async () => {
    await s.click(domain);
    await s.zoom(1.3, await s.centre(domain), 0.8);
    await s.type('example.com', 0.1);
  });
  const submit = async () => {
    await s.zoom(1, undefined, 0.7);
    await s.click(p.locator('#submit'));
    await p.waitForTimeout(2500);
  };
  if (second) await say(second, submit);
  else await submit();
}
/** Brings a finding (by its rule number) to the screen, and opens it if it has something to say. */
async function show(rule: string, open = true) {
  const item = p.locator('summary', { hasText: rule }).first();
  const r = await item.boundingBox();
  if (!r) throw new Error('no finding ' + rule);
  const y = await p.evaluate(() => window.scrollY);
  await s.scrollTo(y + r.y - H * 0.3, 1.2);
  const closed = await item.evaluate((e: any) => !e.parentElement.open);
  if (open && closed) await s.click(item, { dx: 0.3, move: 0.6 });
}
await ask('check1', 'check2');
await say('check3', async () => {
  await s.hold(3.5);
  await show('D-011');
  await s.hold(1.5);
  await show('D-013');
});
await say('check4', async () => {
  await show('D-014');
  await s.hold(1.5);
  await show('D-012');
  await show('D-015');
});
await say('check5', async () => {
  const copy = p.getByRole('button', { name: 'Copy prompt' }).first();
  const r = await copy.boundingBox();
  const y = await p.evaluate(() => window.scrollY);
  await s.scrollTo(y + r.y - H * 0.25, 1.5);
  await s.move(await s.centre(copy), 1);
});

await chapter('Part 3', 'Move and <i>fix</i> it', 'Move it to Eolian and fix it');
await s.go('https://eolian.app/start');
const file = p.locator('input[type=file]').first();
await say('move1', async () => {
  await s.reveal(file);
  await s.move(await s.centre(file, 0.15), 1);
  await s.ripple();
  await file.setInputFiles(`${OUT}/copper-wheel.zip`);
  await s.hold(1);
  await s.click(p.getByRole('button', { name: 'Publish my site', exact: true }).first());
  await s.settle();
});
const result = p.locator('#result');
await result.waitFor();
const claimUrl: string = await p
  .getByRole('link', { name: 'Keep this site', exact: true })
  .first()
  .getAttribute('href');
await s.go(new URL(claimUrl, 'https://eolian.app').href);
await say('move2', async () => {
  await s.click(p.getByRole('button', { name: 'Add to my account', exact: true }).first());
  await s.settle();
});
const siteId: string = p.url().match(/site_[0-9a-f]+/)?.[0];
if (!siteId) throw new Error('claim did not end on the site: ' + p.url());
w.previewSite = siteId;

await sayOnCard('fix1', big('Eolian can’t <i>guess</i><br>what your shop does.'));
await sayOnCard(
  'fix2',
  big('Text in the page.') + big('A short <i>description</i>.') + big('Nothing blocking AI.'),
);
// the agent's side, through the same draft an agent writes
await w.core.writeDraft(siteId, [
  { op: 'put', path: 'index.html', content: w.enc(after) },
  { op: 'put', path: 'site.json', content: w.enc(siteJson) },
  { path: 'robots.txt', delete: true },
]);
await w.core.requestPublish(siteId, { message: 'Made the site readable for AI' });
await s.go(`https://eolian.app/dashboard/${siteId}/review`);
await say('fix3', () => s.zoom(1.03, { x: W / 2, y: H / 2 }, 3));
await say('review1', async () => {
  await s.zoom(1, undefined, 0.6);
  await s.scrollTo(520, 1.8);
  await s.hold(1);
});
await say('review2', async () => {
  await s.click(p.getByRole('button', { name: 'Publish', exact: true }).first());
  await s.settle();
});

await chapter('Part 4', 'Added <i>for you</i>', 'What Eolian adds for you');
await sayOnCard('auto1', big('Made for <i>every</i><br>published site.'));
const made = {
  robots: await served('/robots.txt'),
  llms: await served('/llms.txt'),
  page: await served('/', 'text/html'),
  markdown: await served('/', 'text/markdown'),
};
const jsonLd = made.page.body.match(
  /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
)?.[1];
if (!jsonLd) throw new Error('no structured data on the served page');
const cut = (t: string, lines = 15) => {
  const all = t.trim().split('\n');
  return all.length > lines ? [...all.slice(0, lines), '…'].join('\n') : all.join('\n');
};
await sayOnCard(
  'auto2',
  source('robots.txt, made by Eolian', cut(made.robots.body), /SearchBot|Allow/),
);
await sayOnCard('auto3', source('llms.txt', cut(made.llms.body), /^#|^>/));
await sayOnCard('auto4', source('index.md', cut(made.markdown.body), /^#/));
await sayOnCard(
  'auto5',
  source('structured data', cut(JSON.stringify(JSON.parse(jsonLd), null, 2)), /@type|telephone/),
);

await chapter('Part 5', 'Check <i>again</i>', 'Check again: before and after');
await examine(
  {
    '': made.page,
    'robots.txt': made.robots,
    'llms.txt': made.llms,
  },
  true,
);
await ask('after1');
await say('after2', async () => {
  await show('D-011', false);
  await s.hold(2);
  await show('D-015', false);
});

await sayOnCard('honest1', big('No tool can promise<br>a <i>recommendation</i>.'));
await sayOnCard('honest2', big('But AI should have<br>something to <i>read</i>.'));
chapters.push({ t: s.now(), title: 'Summary' });
await sayOnCard('outro1', big('Check your <i>own</i> site.'));
await s.showCard(
  `<svg class="r mark" viewBox="0 0 64 64">${LOGO}</svg><div class="r word">Eolian</div><div class="r sub">Site Doctor</div><div class="r url">eolian.app/doctor</div><small class="r">Free, no account</small>`,
);
await say('outro2', () => s.animateCard(lengths.outro2! + 1.5), 0);
await s.finish();
