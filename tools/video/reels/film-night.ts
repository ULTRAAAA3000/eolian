/* eslint-disable @typescript-eslint/no-explicit-any -- a script that drives a page */
// Reel "night": a client books a barber at night with Eolian Slot, the barber sees it in the morning.
import { readFileSync } from 'node:fs';
import { browser, world } from '../world';
import { outbox, R } from '../harness';
import { switchBooking } from '../../../apps/web/src/lib/slot/owner';
import { PHONE, recorder } from './recorder';
import { barber } from './sites';

const w: any = await world();
w.serveReal = true;
const site = await w.core.createSite({ name: 'Corner Chair', accountId: w.acc.id });
const font = (f: string) => ({
  path: `${f}.woff2`,
  content: new Uint8Array(readFileSync(`${R}/tools/video/fonts/${f}.woff2`)),
});
const block = `<h2>Book a chair</h2><div data-eolian-booking="${site.slug}"></div>`;
await w.core.writeDraft(site.id, [
  { path: 'index.html', content: w.enc(barber.replace('BOOKING', block)) },
  ...['serif', 'serif-italic', 'geist'].map(font),
]);
await w.core.publish(site.id, { message: 'First version', author: 'user' });
await w.core.setExtensionConnection(w.acc.id, 'slot', { sealed: 'builtin' });
const hours = Object.fromEntries(['mon', 'tue', 'wed', 'sat'].map((d) => [d, '9:00-18:00']));
await w.core.saveSlotConfig(site.id, {
  ...{ timezone: 'Europe/Prague', step: 30, buffer: 0, notice: 120, horizon: 30, cancelHours: 2 },
  ...{ currency: 'EUR', items: [] },
  services: [
    { name: 'Skin fade', minutes: 45, price: '€24' },
    { name: 'Classic cut', minutes: 30, price: '€19' },
    { name: 'Hot towel shave', minutes: 30, price: '€17' },
  ],
  staff: [{ name: 'Theo', hours }],
});
await switchBooking(w.core, 'https://eolian.app', await w.core.getSite(site.id), true);

const { b, ctx } = await browser(w, { viewport: PHONE, deviceScaleFactor: 3 });
const p: any = await ctx.newPage();
const button = (name: string | RegExp) => p.getByRole('button', { name }).first();

// the client
const film = await recorder(ctx, p, 'night-site');
await p.goto(`https://${site.slug}.eolian.fyi/`, { waitUntil: 'networkidle' });
await button(/Classic cut/).waitFor();
await film.rest(3.2, 3.2);
film.mark('choose');
await film.swipe({ x: 230, y: 690 }, 330, 0.55);
await film.tap(button(/Classic cut/), { dx: 0.4, move: 0.3 });
await film.rest(0.4, 0.8);
film.mark('time');
await film.tap(button('10:30'), { move: 0.35 });
await film.rest(0.35, 0.8);
film.mark('details');
await film.swipe({ x: 230, y: 700 }, 420, 0.5);
await film.tap(p.getByLabel('Your name'), { dx: 0.4, move: 0.25 });
await film.type('Tom');
await film.tap(p.getByLabel('Email'), { dx: 0.5, move: 0.25 });
await film.type('tom@example.com', 2);
film.mark('book');
await film.tap(button('Book'), { move: 0.35 });
await p.getByText('Check your email').waitFor();
await film.rest(0.8, 1.2);
film.save();

// the client's mail
const letter = async (subject: RegExp) => {
  const mail: any = outbox.find((m: any) => subject.test(m.subject));
  await p.setContent(mail.html);
  await p.evaluate(() => document.fonts.ready);
  return mail.html as string;
};
const mail = await recorder(ctx, p, 'night-mail');
await letter(/Confirm your booking/);
Object.assign(mail.finger, { x: 300, y: 800, seen: 1 });
await mail.rest(0.4, 0.4);
const link = p.getByRole('link', { name: 'Confirm booking' });
const manage = (await link.getAttribute('href')) as string;
await link.evaluate((a: any) => a.removeAttribute('href')); // the tap is filmed, then the page opens
const shown = p.getByText('Confirm booking', { exact: true }).first();
await mail.tap(shown, { move: 0.45 });
await mail.rest(0.15, 0.2);
await p.goto(manage, { waitUntil: 'networkidle' });
await button(/Confirm/).waitFor();
mail.mark('page');
await mail.rest(0.2, 0.3);
await mail.tap(button(/Confirm/), { move: 0.4 });
await p.getByText('Booked.').waitFor();
mail.mark('booked');
await mail.rest(1, 1.2);
mail.save();

// the barber, in the morning
const owner = await recorder(ctx, p, 'night-owner');
await letter(/New booking/);
await owner.rest(1, 1);
const open = p.getByRole('link', { name: 'Open bookings' });
await open.evaluate((a: any) => a.removeAttribute('href'));
await owner.tap(p.getByText('Open bookings', { exact: true }).first(), { move: 0.5 });
await owner.rest(0.15, 0.2);
await p.goto(`https://eolian.app/dashboard/extensions/slot/${site.id}`, {
  waitUntil: 'networkidle',
});
owner.mark('desk');
await owner.rest(1.6, 1.6);
owner.save();
await b.close();
await w.mf.dispose();
