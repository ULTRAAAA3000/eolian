/* eslint-disable @typescript-eslint/no-explicit-any -- a script that drives a page */
// Reel "touch": a tattoo studio's page is shaped with a finger in Eolian Touch.
import { readFileSync } from 'node:fs';
import { browser, world } from '../world';
import { R } from '../harness';
import { PHONE, recorder } from './recorder';
import { tattoo } from './sites';

const w: any = await world();
w.serveReal = true;
const site = await w.core.createSite({ name: 'Black Fern', accountId: w.acc.id });
const font = (f: string) => ({
  path: `${f}.woff2`,
  content: new Uint8Array(readFileSync(`${R}/tools/video/fonts/${f}.woff2`)),
});
await w.core.writeDraft(site.id, [
  { path: 'index.html', content: w.enc(tattoo) },
  ...['serif', 'serif-italic', 'geist'].map(font),
]);
await w.core.publish(site.id, { message: 'First version', author: 'user' });
w.previewSite = site.id;
await w.core.setExtensionConnection(w.acc.id, 'touch', { sealed: 'builtin' });
const { b, ctx } = await browser(w, { viewport: PHONE, deviceScaleFactor: 3 });
const p: any = await ctx.newPage();
const film = await recorder(ctx, p, process.env.OUT ?? 'touch');

await p.goto(`https://eolian.app/dashboard/${site.id}/editor?mode=design`, {
  waitUntil: 'networkidle',
});
await p.waitForTimeout(1500);
const page = p.frameLocator('iframe').first();
const grip = p.locator('[data-grip=size]');
const panel = (what: string) => p.locator(`[data-touch-dock] ${what}`);

const dock = '[data-touch-dock]';
await p.evaluate(() => window.scrollTo(0, 76));
await film.warm();
await film.rest(0.1);
film.mark('select');
await film.tap(page.locator('h1'), { dx: 0.6, move: 0.4 });
await film.rest(0.1);
await film.move(await film.at(grip), 0.3);
await film.press(true);
film.mark('pull');
const g = { x: film.finger.x, y: film.finger.y };
await film.drag(
  [
    { x: g.x + 128, y: g.y + 146 },
    { x: g.x + 108, y: g.y + 118 },
  ],
  1.5,
);
film.mark('pulled');
await film.press(false);
await film.rest(0.35);

film.mark('button');
await film.tap(page.locator('.cta'), { dx: 0.3, move: 0.35 });
await film.rest(0.1);
await film.swipe({ x: 200, y: 745 }, 330, 0.55, dock);
await film.rest(0.05);
await film.tap(panel('[data-paint=background-color]'), { move: 0.3 });
film.mark('paint');
await film.tap(panel('[data-color="rgb(229, 72, 45)"]'), { move: 0.35 });
await film.rest(0.35);

film.mark('corners');
await film.swipe({ x: 200, y: 760 }, 200, 0.5, dock);
await film.tap(panel('[data-do=round]'), { move: 0.3 });
film.mark('round');
for (let i = 0; i < 3; i++) await film.tap(panel('[data-do=round]'), { move: 0.06 });
film.mark('rounded');
await film.rest(0.5);
await p.waitForTimeout(1500);

film.mark('publish');
await film.swipe({ x: 200, y: 640 }, 200, 0.45);
const go = p.locator('[data-publish]');
await p.screenshot({ path: '/tmp/shoot/t4.png' });
await film.tap(go, { move: 0.3 });
await film.rest(0.3);
film.mark('end');
film.save();
await p.waitForTimeout(1500);
await w.core.publish(site.id, { message: 'Shaped by hand', author: 'user' }).catch(() => {});

const after = await recorder(ctx, p, `${process.env.OUT ?? 'touch'}-live`);
await p.goto(`https://${site.slug}.eolian.fyi/`, { waitUntil: 'networkidle' });
await after.rest(3.4, 3.4);
await after.scroll(420, 1.6);
await after.rest(0.6, 0.6);
after.save();
await b.close();
await w.mf.dispose();
