/* eslint-disable @typescript-eslint/no-explicit-any -- a script for Node that drives a page */
// Screens for the film about the site that works at night: a site in two languages, booking set up
// by an agent, a guest who books in Czech, the owner's morning and a day closed for a storm.
// vite-node tools/video/night/capture.ts      (from the repository root, after a web build)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { world, browser } from '../world';
import { R, outbox } from '../harness';
import { CSS, page, ZONE } from './pages';
const { callTool } = await import(R + '/packages/core/src/tools.ts');
const { installBuiltin } = await import(R + '/apps/web/src/lib/extensions/builtin.ts');
process.chdir(R + '/tools/video/night');
mkdirSync('shots', { recursive: true });
const DSF = Number(process.env.DSF ?? 3);

const w: any = await world();
w.serveReal = true;
w.acc = await w.accounts.upsertAccount({ googleSub: 'r', email: 'runa@example.com', name: 'Runa' });
w.token = (await w.accounts.createSession(w.acc.id)).token;
await installBuiltin(w.core, w.acc.id, 'slot');
const site = await w.core.createSite({ name: 'Skerry Light', accountId: w.acc.id });
site.slug = 'skerry-light';
await w.db.prepare('UPDATE sites SET slug = ? WHERE id = ?').bind(site.slug, site.id).run();
const put = (path: string, content: any) => ({
  op: 'put',
  path,
  content: typeof content === 'string' ? w.enc(content) : content,
});
await w.core.writeDraft(site.id, [
  put('site.json', JSON.stringify({ name: 'Skerry Light', lang: 'en', languages: ['cs'] })),
  put('index.html', page('en', site.slug)),
  put('cs/index.html', page('cs', site.slug)),
  put('style.css', CSS),
  ...[
    'hero.webp',
    'lens.webp',
    'display.woff2',
    'display-ext.woff2',
    'text.woff2',
    'text-ext.woff2',
  ].map((f) => put(f, new Uint8Array(readFileSync('site/' + f)))),
]);
await w.core.publish(site.id, { message: 'The site in two languages', author: 'user' });

// ---------------------------------------------------------------- tools
const boxes: Record<string, any> = {};
let p: any;
const settle = async (ms = 900) => {
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(ms);
};
const go = async (u: string) => {
  await p.goto(u, { waitUntil: 'networkidle' });
  await p.waitForTimeout(900);
};
const shot = async (n: string, full = false) => {
  await p.screenshot({ path: `shots/${n}.jpg`, type: 'jpeg', quality: 94, fullPage: full });
  console.log('shot', n);
};
/** Where an element is in the full-page picture, in CSS px. */
const box = async (n: string, loc: any, seen = false) => {
  const b = await loc
    .first()
    .boundingBox({ timeout: 4000 })
    .catch(() => null);
  const y = seen ? 0 : await p.evaluate(() => window.scrollY);
  boxes[n] = b && [b.x, b.y + y, b.width, b.height].map((v: number) => Math.round(v * 10) / 10);
  if (!b) console.log('NO BOX', n);
  writeFileSync('shots/boxes.json', JSON.stringify(boxes, null, 1));
};
const open = async (extra: any = {}) => {
  const { b, ctx } = await browser(w, {
    deviceScaleFactor: DSF,
    isMobile: false,
    hasTouch: false,
    viewport: { width: 1280, height: 800 },
    ...extra,
  });
  p = await ctx.newPage();
  p.on('dialog', (d: any) => d.accept());
  return b;
};
const phone = () =>
  open({
    viewport: { width: 390, height: 780 },
    deviceScaleFactor: DSF * 1.34,
    isMobile: true,
    hasTouch: true,
  });
const live = `https://${site.slug}.eolian.fyi/`;
const owner = `https://eolian.app/dashboard/extensions/slot/${site.id}`;
const button = (name: string | RegExp) =>
  p.getByRole('button', { name, exact: typeof name === 'string' }).first();
const card = (heading: string | RegExp) =>
  p.locator('section.card').filter({ has: p.getByRole('heading', { name: heading }) });
/** The link in the newest email whose subject fits. */
const mail = (re: RegExp) => [...outbox].reverse().find((m: any) => re.test(m.subject)) as any;
const linkIn = (m: any) =>
  m.html
    .match(/https:\/\/[^"'<\s]*manage[^"'<\s]*|https:\/\/[^"'<\s]*#[^"'<\s]*/)?.[0]
    ?.replaceAll('&amp;', '&');
const letter = async (n: string, m: any) => {
  await p.setContent(m.html, { waitUntil: 'load' });
  await settle(400);
  await shot(n, true);
};

// ---------------------------------------------------------------- 1. the agent sets booking up
const hours = Object.fromEntries(
  ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, '17:00-23:00']),
);
const said = await callTool(
  {
    core: w.core,
    accountId: w.acc.id,
    resolveSite: async () => w.core.getSite(site.id),
    urls: { live: () => live, booking: () => ({ page: live, settings: owner }) },
  },
  'booking_setup',
  {
    site: site.slug,
    timezone: ZONE,
    step: 120,
    services: [
      {
        name: 'Evening trip · Večerní plavba',
        minutes: 90,
        price: '€35',
        capacity: 6,
        maxPeople: 6,
      },
      {
        name: 'Stars and lighthouse · Hvězdy a maják',
        minutes: 120,
        price: '€42',
        capacity: 6,
        maxPeople: 6,
      },
    ],
    staff: [{ name: 'Runa', hours }],
  },
);
console.log(JSON.stringify(said).slice(0, 700));
let b = await open();
await go(owner);
await shot('own-off', true);
await box('off.switch', button('Switch booking on'));
await box('off.card', card('Services and hours'));
await box('off.chip', p.locator('.chip').first());
await button('Switch booking on').click();
await settle();
await shot('own-on', true);
await box('on.switch', button('Switch booking off'));
await box('on.chip', p.locator('.chip').first());
for (const [n, path] of [
  ['en', ''],
  ['cs', 'cs/'],
]) {
  await go(live + path);
  await shot('home-' + n);
  await shot('full-' + n, true);
}
await box('home.lang', p.locator('.lang'));
await b.close();

// ---------------------------------------------------------------- 2. guests of the evening
const { config } = await w.core.getSlot(site.id);
const [evening, stars] = config.services;
const day = 86_400_000;
/** 19:00 in Oslo, so many days from today. */
const at = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * day).toLocaleDateString('en-CA', { timeZone: ZONE });
  return Date.parse(`${d}T${String(hour - 1).padStart(2, '0')}:00:00Z`);
};
const guest = async (
  name: string,
  units: number,
  days: number,
  hour: number,
  s: any,
  lang = 'en',
) => {
  const { booking } = await w.core.holdBooking(site.id, config, {
    serviceId: s.id,
    start: at(days, hour),
    name,
    email: name.toLowerCase().replace(/\W/g, '') + '@example.com',
    units,
    lang,
  });
  await w.core.confirmBooking(booking);
};
await guest('Marta', 4, 2, 19, stars);

// ---------------------------------------------------------------- 3. Eva, at night, in Czech
b = await phone();
await go(live + 'cs/');
await shot('m-full', true);
await box('m.cta', p.locator('.cta'));
const book = {
  get it() {
    return p.locator('[data-eolian-booking]');
  },
};
await box('m.book', book.it);
const press = async (l: any, n: string) => {
  await l.scrollIntoViewIfNeeded();
  await box(n + '.tap', l, true);
  await l.click();
  await settle(700);
  await shot(n);
};
const look = async (loc: any, top: number) => {
  await loc.evaluate(
    (e: any, t: number) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - t),
    top,
  );
  await settle(300);
};
await look(p.locator('.book h2'), 26);
await shot('b-0');
await press(book.it.getByRole('button', { name: /Hvězdy/ }), 'b-1');
await press(book.it.locator('button').filter({ hasText: /^\+$/ }).first(), 'b-2');
/** The button of the day that is so many days from today, whatever the clock says. */
const dayOf = (n: number) => {
  const d = new Date(Date.now() + n * day).toLocaleDateString('en-CA', { timeZone: ZONE });
  return book.it
    .locator('.days button')
    .filter({ hasText: new RegExp(`${Number(d.slice(8))}\\. `) });
};
await look(book.it.getByText('Počet osob'), 40);
await shot('b-3');
await box('storm.before', dayOf(3), true);
await press(dayOf(2), 'b-4');
await box('when.days', book.it.locator('.days'), true);
await box('when.gone', book.it.getByText('19:00', { exact: true }), true);
await box('when.last', book.it.getByText('21:00', { exact: true }), true);
await press(book.it.getByText('19:00', { exact: true }).first(), 'b-5');
await look(book.it.getByLabel('Vaše jméno'), 60);
await shot('b-6');
const type = async (label: string, text: string, n: string) => {
  const f = book.it.getByLabel(label);
  await box(n, f, true);
  await f.click();
  for (let i = 1; i <= text.length; i++) {
    await p.keyboard.type(text[i - 1]!);
    await shot(`${n}-${String(i).padStart(2, '0')}`);
  }
};
await type('Vaše jméno', 'Eva', 'bn');
await type('E-mail', 'eva@example.com', 'be');
const send = button('Rezervovat');
await look(send, 420);
await shot('b-7');
await box('b-8.tap', send, true);
await send.click();
await settle(1500);
await look(p.locator('.book h2'), 26);
await shot('b-8');
console.log(outbox.map((m: any) => m.subject + ' -> ' + m.to).join(' | '));
const first = outbox.at(-1) as any;
await go(linkIn(first));
await shot('b-9');
await box('b-10.tap', button(/Potvrdit/), true);
await button(/Potvrdit/).click();
await settle(1300);
await shot('b-10');
await letter('mail-confirm', first);
await letter('mail-booked', outbox.filter((m: any) => /eva/.test(String(m.to))).at(-1));
// the next visitor: 19:00 is gone
await go(live + 'cs/');
await press(book.it.getByRole('button', { name: /Hvězdy/ }), 'n-1');
await look(book.it.getByText('Počet osob'), 40);
await press(dayOf(2), 'n-4');
await box('after.days', book.it.locator('.days'), true);
await b.close();

// ---------------------------------------------------------------- 4. the morning
await guest('Jonas', 2, 1, 17, evening);
await guest('Lucy', 3, 1, 21, stars);
await guest('Marek', 2, 3, 19, stars, 'cs');
b = await open();
await go(owner);
await shot('morning', true);
for (const n of ['Jonas', 'Lucy', 'Eva', 'Marta', 'Marek'])
  await box('am.' + n, p.locator('.slot-visit').filter({ hasText: n }));
await box('am.list', p.locator('section[aria-label="Bookings"]'));
console.log((await p.locator('section[aria-label="Bookings"]').innerText()).replace(/\n+/g, ' / '));

// ---------------------------------------------------------------- 5. a storm on the third day
const close = card('Close a time');
await box('close.card', close);
const d3 = new Date(Date.now() + 3 * day).toLocaleDateString('en-CA', { timeZone: ZONE });
await close.locator('[name=from]').fill(`${d3}T00:00`);
await close.locator('[name=to]').fill(`${d3}T23:59`);
await close.locator('[name=note]').fill('Storm');
await shot('close-1', true);
await box('close.go', close.getByRole('button', { name: 'Close', exact: true }));
await close.getByRole('button', { name: 'Close', exact: true }).click();
await settle();
await shot('close-2', true);
await box('close.card2', card('Close a time'));
const marek = p.locator('.slot-visit').filter({ hasText: 'Marek' });
await box('cancel.row', marek);
await box('cancel.go', marek.getByRole('button', { name: /Cancel|again/ }));
const before = outbox.length;
await marek.getByRole('button', { name: 'Cancel' }).click();
await settle(500);
await shot('cancel-1', true);
if (outbox.length === before)
  await p
    .locator('.slot-visit')
    .filter({ hasText: 'Marek' })
    .getByRole('button')
    .first()
    .click()
    .catch(() => {});
await settle(1200);
await shot('cancel-2', true);
await box('cancel.note', p.getByText('The visitor was told by email'));
await b.close();
b = await phone();
await letter('mail-cancelled', outbox.at(-1));
console.log(outbox.map((m: any) => m.subject + ' -> ' + m.to).join(' | '));
await go(live + 'cs/');
await press(book.it.getByRole('button', { name: /Hvězdy/ }), 's-1');
await look(book.it.getByText('Počet osob'), 40);
await shot('s-2');
await box('storm.days', book.it.locator('.days'), true);
await b.close();
await w.mf.dispose();
