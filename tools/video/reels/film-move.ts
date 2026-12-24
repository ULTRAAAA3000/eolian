/* eslint-disable @typescript-eslint/no-explicit-any -- a script for Node that drives pages */
// Reel "move": a flower shop's site of 2009 is copied by Eolian Transplant, then gets a new look.
// The old site lives only here: the product looks it up, proves it and copies it for real.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { browser, world } from '../world';
import { R, Response } from '../harness';
import { PHONE, recorder } from './recorder';
import { newShop, oldShop } from './sites';
const { chromium } = createRequire(import.meta.url)('playwright');

const HOST = 'rosalinda.example';
const pictures = `${R}/tools/video/out/reels/flowers/`;
let record = '';
const oldSite = (path: string) => {
  const name = path === '/' ? 'index.html' : path.slice(1);
  if (oldShop[name]) return { body: oldShop[name], type: 'text/html; charset=utf-8' };
  const file = pictures + name.replace('images/', '');
  if (!/^images\/\w+\.(jpg|png)$/.test(name) || !existsSync(file)) return null;
  return { body: readFileSync(file), type: name.endsWith('png') ? 'image/png' : 'image/jpeg' };
};
const helper = await chromium.launch();
const asRoute = (route: any) => {
  const got = oldSite(new URL(route.request().url()).pathname);
  return got
    ? route.fulfill({ body: got.body, contentType: got.type })
    : route.fulfill({ status: 404 });
};

const w: any = await world({
  async fetch(req) {
    const u = new URL(req.url);
    if (u.hostname === 'cloudflare-dns.com') {
      const [name, type] = [u.searchParams.get('name'), u.searchParams.get('type')];
      const Answer =
        type === 'TXT' && name === `_eolian-challenge.${HOST}` && record
          ? [{ type: 16, data: `"${record}"` }]
          : type === 'A' && name === HOST
            ? [{ type: 1, data: '93.184.215.14' }]
            : [];
      return Response.json({ Status: 0, Answer });
    }
    if (u.hostname !== HOST) return null;
    const got = oldSite(u.pathname);
    return got
      ? new Response(got.body as any, { headers: { 'content-type': got.type } })
      : new Response('', { status: 404 });
  },
  async browser(action, o) {
    if (action !== 'content') return new Response('', { status: 400 });
    const page = await helper.newPage({ viewport: o.viewport });
    await page.route(`https://${HOST}/**`, asRoute);
    await page.goto(o.url);
    await page.addScriptTag(o.addScriptTag[0]);
    await page.waitForSelector(o.waitForSelector.selector, { state: 'attached' });
    const answer = {
      success: true,
      result: await page.content(),
      meta: { finalUrl: page.url(), status: 200 },
    };
    await page.close();
    return Response.json(answer);
  },
});
w.serveReal = true;
await w.core.setExtensionConnection(w.acc.id, 'transplant', { sealed: 'builtin' });

// the old site in a window
const WINDOW = { viewport: { width: 800, height: 1140 }, deviceScaleFactor: 2.4, isMobile: false };
const desk = await browser(w, WINDOW);
await desk.ctx.route(`https://${HOST}/**`, asRoute);
const d: any = await desk.ctx.newPage();
const old = await recorder(desk.ctx, d, 'move-old');
for (const name of Object.keys(oldShop)) {
  await d.goto(`https://${HOST}/${name}`, { waitUntil: 'networkidle' });
  old.mark(name);
  await old.frame();
}
old.save();

// the move, on the phone
const { b, ctx } = await browser(w, { viewport: PHONE, deviceScaleFactor: 3 });
const p: any = await ctx.newPage();
const film = await recorder(ctx, p, 'move-phone');
await p.goto('https://eolian.app/dashboard/extensions/transplant', { waitUntil: 'networkidle' });
await p.waitForTimeout(500);
await film.warm();
/** Presses the button of a form: the press is filmed, then the page goes on to the next one. */
const send = async (button: any) => {
  const form = await button.evaluateHandle((x: any) => {
    x.form.addEventListener('submit', (e: Event) => e.preventDefault());
    return x.form;
  });
  await film.tap(button, { move: 0.35 });
  await film.rest(0.25, 0.4);
  await form.evaluate((f: any) => f.submit());
};
await film.rest(0.2);
film.mark('address');
await film.tap(p.locator('input[name=url]'), { dx: 0.35, move: 0.4 });
await film.type(HOST, 3);
film.mark('typed');
await send(p.getByRole('button', { name: 'Take a look' }));
const start = p.getByRole('button', { name: /Check and copy/ });
await start.waitFor();
await film.warm();
film.mark('found');
await film.rest(0.3, 0.6);
const top = (await p.getByText('Show that it is yours').boundingBox()).y;
await film.swipe({ x: 300, y: 640 }, top - 60, 0.7);
await film.rest(0.2, 0.4);
film.mark('proof');
const token = await w.core.transplant.proofToken(w.acc.id, HOST);
record = `eolian-verify=${token}`; // the owner puts it in at their domain provider
await film.tap(p.getByRole('button', { name: /copy/i }).nth(1), { move: 0.35 });
await film.rest(0.3, 0.6);
await film.swipe({ x: 300, y: 660 }, (await start.boundingBox()).y - 560, 0.6);
film.mark('check');
await send(start);
await p.locator('[data-run], .display:has-text("Your draft is ready")').first().waitFor();
film.mark('copying');
for (let i = 0; i < 900; i++) {
  await film.frame();
  if (
    await p
      .getByText('Your draft is ready')
      .count()
      .catch(() => 0)
  )
    break;
}
await p.waitForLoadState('networkidle');
await film.warm();
film.mark('ready');
await film.rest(1.4, 1.4);
await film.hide();
film.save();

const job = (await w.core.transplant.listJobs(w.acc.id))[0];
console.log(job.status, JSON.stringify(job.data.problems), JSON.stringify(job.data.lost));
const site = await w.core.siteOfAccount(w.acc.id, job.siteId);
console.log('slug', site.slug);
await w.core.publish(site.id, { message: 'Moved', author: 'user' });
const live = `https://${site.slug}.eolian.fyi/`;

// the copy as visitors see it
const same = await recorder(desk.ctx, d, 'move-same');
await d.goto(live, { waitUntil: 'networkidle' });
await same.frame();
same.save(`${site.slug}.eolian.fyi`);

// what the owner's agent makes of it when asked
const file = (path: string, from: string) => ({
  path,
  content: new Uint8Array(readFileSync(from)),
});
await w.core.writeDraft(site.id, [
  { path: 'index.html', content: w.enc(newShop) },
  ...['serif', 'serif-italic', 'geist'].map((f) =>
    file(`${f}.woff2`, `${R}/tools/video/fonts/${f}.woff2`),
  ),
  ...['peony', 'dahlia', 'daisy', 'anemone', 'ranunculus'].map((f) =>
    file(`images/${f}.webp`, `${pictures}${f}.webp`),
  ),
]);
await w.core.publish(site.id, { message: 'A new look, the same shop', author: 'user' });
await d.setViewportSize({ width: 800, height: 1140 });
for (const [name, c, page] of [
  ['move-new', desk.ctx, d],
  ['move-new-phone', ctx, p],
] as const) {
  const fresh = await recorder(c, page, name);
  await page.goto('about:blank');
  await page.goto(live, { waitUntil: 'networkidle' });
  await fresh.rest(2.4, 2.4);
  if (name === 'move-new-phone') await fresh.scroll(420, 1.4);
  fresh.save();
}
await Promise.all([b.close(), desk.b.close(), helper.close()]);
await w.mf.dispose();
