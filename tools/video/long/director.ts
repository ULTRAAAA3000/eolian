/* eslint-disable @typescript-eslint/no-explicit-any -- a script for Node and a browser */
// The long video: it really uses the product (cursor, typing, clicks) and films it, in step with
// the narration. A picture is taken only when something moves; otherwise the last one is held.
// Run tts.py first. Writes out/long/{frames,film.txt,timeline.json}.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { world, browser } from '../world';
import { R } from '../harness';
const { callTool } = await import(R + '/packages/core/src/tools.ts');
const { diagnose } = await import(R + '/packages/doctor/src/index.ts');
const mock = await import(R + '/packages/doctor/test/mock.ts');
process.chdir(R + '/tools/video');
const OUT = 'out/long';
const only = process.env.ONLY?.split(',');
rmSync(`${OUT}/frames`, { recursive: true, force: true });
mkdirSync(`${OUT}/frames`, { recursive: true });
const lengths: Record<string, number> = JSON.parse(readFileSync(`${OUT}/lengths.json`, 'utf8'));
const narration: Record<string, string> = JSON.parse(readFileSync('long/narration.json', 'utf8'));

const W = 1280;
const H = 720;
const FPS = 30;
const w: any = await world();
w.serveReal = true;
const { b, ctx } = await browser(w, {
  viewport: { width: W, height: H },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
});
const p: any = await ctx.newPage();
p.on('dialog', (d: any) => d.accept());
const cdp = await ctx.newCDPSession(p);

// ---- film
const film: { file: string; frames: number }[] = [];
let frames = 0;
let shots = 0;
const now = () => frames / FPS;
const cam = { x: 0, y: 0, z: 1 };
const cur = { x: W * 0.62, y: H * 0.8, shown: false, ring: 0, press: false };
const paint = () =>
  p.evaluate(({ x, y, shown, ring }: typeof cur) => {
    let c = document.getElementById('film-cursor') as any;
    if (!c) {
      c = document.createElement('div');
      c.id = 'film-cursor';
      c.setAttribute('popover', 'manual');
      c.style.cssText =
        'position:fixed;inset:auto;margin:0;padding:0;border:0;background:none;overflow:visible;width:0;height:0;pointer-events:none;z-index:2147483647';
      c.innerHTML =
        '<i style="position:absolute;width:40px;height:40px;margin:-20px;border-radius:50%;border:3px solid #00a6ff"></i>' +
        '<svg style="position:absolute;left:-5px;top:-3px;width:28px;height:28px;filter:drop-shadow(0 3px 5px rgba(0,0,0,.35))" viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.3 3-1.4-2.9-6.2h6.2z" fill="#0e1424" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      document.documentElement.appendChild(c);
    }
    c.style.left = x + 'px';
    c.style.top = y + 'px';
    const i = c.querySelector('i');
    i.style.opacity = ring ? String(1 - ring) : '0';
    i.style.transform = `scale(${0.4 + ring * 1.3})`;
    if (!shown) return c.matches(':popover-open') && c.hidePopover();
    // shown again each time, so that it stays above any sheet opened since
    if (c.matches(':popover-open')) c.hidePopover();
    c.showPopover();
  }, cur);
/** Takes one picture of what the camera sees and keeps it for `count` frames. */
async function snap(count = 1): Promise<void> {
  if (count <= 0) return;
  try {
    await take(count);
  } catch (e) {
    if (!/context was destroyed|navigat/i.test(String(e))) throw e;
    await p.waitForLoadState('networkidle').catch(() => {});
    await p.waitForTimeout(600);
    await take(count);
  }
}
async function take(count: number) {
  await paint();
  const [sx, sy] = await p.evaluate(() => [window.scrollX, window.scrollY]);
  const width = W / cam.z;
  const height = H / cam.z;
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'jpeg',
    quality: 93,
    clip: { x: sx + cam.x, y: sy + cam.y, width, height, scale: 1.5 * cam.z },
    captureBeyondViewport: false,
  });
  const file = `frames/${String(shots++).padStart(5, '0')}.jpg`;
  writeFileSync(`${OUT}/${file}`, Buffer.from(data, 'base64'));
  film.push({ file, frames: count });
  frames += count;
}
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
async function anim(seconds: number, step: (k: number) => unknown) {
  const n = Math.max(1, Math.round(seconds * FPS));
  for (let i = 1; i <= n; i++) {
    await step(ease(i / n));
    await snap();
  }
}
const hold = (seconds: number) => snap(Math.round(seconds * FPS));

// ---- acting
const centre = async (loc: any, dx = 0.5, dy = 0.5) => {
  const r = await loc.boundingBox();
  if (!r) throw new Error('not on screen: ' + loc);
  return { x: r.x + r.width * dx, y: r.y + r.height * dy };
};
async function move(to: { x: number; y: number }, seconds = 0.8) {
  const from = { x: cur.x, y: cur.y };
  cur.shown = true;
  await anim(seconds, (k) => {
    cur.x = from.x + (to.x - from.x) * k;
    cur.y = from.y + (to.y - from.y) * k;
    return p.mouse.move(cur.x, cur.y);
  });
}
async function ripple() {
  const n = 10;
  for (let i = 1; i <= n; i++) {
    cur.ring = i / n;
    await snap();
  }
  cur.ring = 0;
}
/** Moves to an element and really clicks it. */
async function click(loc: any, opts: { dx?: number; dy?: number; move?: number } = {}) {
  await reveal(loc);
  await move(await centre(loc, opts.dx, opts.dy), opts.move ?? 0.8);
  await hold(0.15);
  await ripple();
  await p.mouse.click(cur.x, cur.y);
  // a click may load another page: let it arrive before the next picture
  await p.waitForTimeout(500);
  await p.waitForLoadState('networkidle').catch(() => {});
}
const scrollTo = async (y: number, seconds = 1.2) => {
  const from = await p.evaluate(() => window.scrollY);
  const max = await p.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  const to = Math.max(0, Math.min(max, y));
  if (Math.abs(to - from) < 2) return;
  await anim(seconds, (k) =>
    p.evaluate(
      (v: number) => window.scrollTo({ top: v, behavior: 'instant' }),
      from + (to - from) * k,
    ),
  );
};
/** Scrolls until the element is comfortably on screen. */
async function reveal(loc: any) {
  const r = await loc.boundingBox();
  if (r && (r.y < 90 || r.y + r.height > H - 50)) {
    const y = await p.evaluate(() => window.scrollY);
    await scrollTo(y + r.y - H * 0.55, 1);
  }
}
/** Eases the camera to look closer at a point, or back to the whole page. */
async function zoom(z: number, at?: { x: number; y: number }, seconds = 1) {
  const from = { ...cam };
  const clampTo = (v: number, max: number) => Math.max(0, Math.min(max, v));
  const to = {
    z,
    x: clampTo((at?.x ?? W / 2) - W / z / 2, W - W / z),
    y: clampTo((at?.y ?? H / 2) - H / z / 2, H - H / z),
  };
  await anim(seconds, (k) => {
    cam.z = from.z + (to.z - from.z) * k;
    cam.x = from.x + (to.x - from.x) * k;
    cam.y = from.y + (to.y - from.y) * k;
  });
}
async function type(text: string, perChar = 0.07) {
  for (const ch of text) {
    await p.keyboard.type(ch);
    await snap(Math.round(perChar * FPS));
  }
}
const settle = async () => {
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(1300);
};
const go = async (url: string) => {
  cam.z = 1;
  cam.x = cam.y = 0;
  await p.goto(url, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1200);
};

// ---- voice
const said: { key: string; t: number; length: number; text: string }[] = [];
/** A line of narration and what happens on screen meanwhile; lasts until both are done. */
async function say(key: string, act?: () => Promise<unknown>, pause = 0.45) {
  if (!(key in lengths)) throw new Error('no line ' + key);
  const t = now() + 0.15;
  said.push({ key, t, length: lengths[key]!, text: narration[key]! });
  console.log(now().toFixed(1), key);
  await snap(Math.round(0.15 * FPS));
  await act?.();
  const left = t + lengths[key]! + pause - now();
  if (left > 0) await hold(left);
}

// ---- cards between chapters
const chapters: { t: number; title: string }[] = [];
const F = (f: string) => `data:font/woff2;base64,${readFileSync('fonts/' + f).toString('base64')}`;
const LOGO = (await import('../videos/common.mjs' as string)).logo.replaceAll('#1b2433', '#f5f3ee');
const card = (body: string) => `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Geist;font-weight:100 900;src:url(${F('geist.woff2')})}
@font-face{font-family:Instr;src:url(${F('serif.woff2')})}
@font-face{font-family:Instr;font-style:italic;src:url(${F('serif-italic.woff2')})}
*{margin:0;padding:0;box-sizing:border-box}
body{width:1280px;height:720px;overflow:hidden;background:#0d1424;color:#f5f3ee;font-family:Geist;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
svg.flow{position:fixed;left:0;top:0}
.r{position:relative;opacity:0}
h1{font-weight:300;font-size:74px;letter-spacing:-.045em;line-height:1.08}
h1 i{font-family:Instr;color:#2db4ff;font-size:1.14em;letter-spacing:-.015em}
.n{font:500 17px Geist;letter-spacing:.24em;text-transform:uppercase;color:#2db4ff;margin-bottom:22px}
.mark{width:170px;height:170px;overflow:visible}
.word{font-family:Instr;font-size:100px;line-height:1;margin-top:14px}
.sub{font-size:30px;font-weight:300;margin-top:20px;letter-spacing:-.02em}
.url{margin-top:36px;font-size:30px;font-weight:500;background:#00a6ff;color:#06101f;border-radius:99px;padding:14px 36px}
small{margin-top:24px;font-size:15px;letter-spacing:.24em;text-transform:uppercase;opacity:.6}
</style><svg class="flow" width="1280" height="720" viewBox="0 0 1280 720"></svg>${body}<script>
const svg=document.querySelector('.flow');
const paths=Array.from({length:14},()=>{const q=svg.appendChild(document.createElementNS('http://www.w3.org/2000/svg','path'));q.setAttribute('fill','none');q.setAttribute('stroke','#00a6ff');return q});
window.at=(t)=>{
paths.forEach((q,i)=>{let d='';for(let x=-40;x<=1320;x+=40)d+=(d?'L':'M')+x+' '+(520+i*15+Math.sin(x/260+t*.7+i*.22)*70+Math.sin(x/110-t*.4+i*.5)*14).toFixed(1);q.setAttribute('d',d);q.setAttribute('opacity',(.06+.2*Math.sin(i/13*Math.PI)).toFixed(3))});
document.querySelectorAll('.r').forEach((e,i)=>{const k=1-Math.pow(1-Math.max(0,Math.min(1,(t-.1-i*.18)/.55)),3);e.style.opacity=k;e.style.transform='translateY('+(1-k)*30+'px)'});
};window.at(0)</script>`;
async function showCard(body: string) {
  cam.z = 1;
  cam.x = cam.y = 0;
  cur.shown = false;
  await p.setContent(card(body));
  await p.evaluate(() => document.fonts.ready);
}
let clock = 0;
async function animateCard(seconds: number) {
  for (let i = 0; i < seconds * FPS; i++) {
    clock += 1 / FPS;
    await p.evaluate((t: number) => (window as any).at(t), clock);
    await snap();
  }
}
async function chapter(number: string, title: string, plain: string) {
  chapters.push({ t: now(), title: plain });
  await showCard(`<div class="r n">${number}</div><h1 class="r">${title}</h1>`);
  clock = 0;
  await animateCard(2.1);
}
async function sayOnCard(key: string, body: string) {
  await showCard(body);
  clock = 0;
  await say(key, () => animateCard(lengths[key]! + 0.4), 0);
}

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
  clock = 0;
  await animateCard(3.5);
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
  clock = 0;
  await animateCard(4.5);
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
  clock = 0;
  await animateCard(lengths.facts1!);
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
clock = 0;
await say('outro2', () => animateCard(lengths.outro2! + 1.5), 0);

writeFileSync(
  `${OUT}/film.txt`,
  film.map((f) => `file '${f.file}'\nduration ${(f.frames / FPS).toFixed(5)}`).join('\n') +
    `\nfile '${film.at(-1)!.file}'\n`,
);
writeFileSync(`${OUT}/timeline.json`, JSON.stringify({ length: now(), said, chapters }, null, 1));
console.log('pictures', shots, 'seconds', now().toFixed(1), only ?? '');
await b.close();
await w.mf.dispose();
