/* eslint-disable @typescript-eslint/no-explicit-any -- a script for Node that drives a page */
// After the move: a new look from one message, one fact on every page, a price for a visitor.
import { existsSync, readFileSync } from 'node:fs';
import {
  b as first,
  box,
  button,
  card,
  DSF,
  get,
  go,
  installBuiltin,
  made,
  NEW_CSS,
  newPage,
  open,
  outbox,
  PATHS,
  R,
  settle,
  shot,
  w,
} from './capture';
const { switchQuote } = await import(R + '/apps/web/src/lib/quote/owner.ts');
let p: any = get();
const live = `https://${made.slug}.eolian.fyi`;
const dash = `https://eolian.app/dashboard/${made.id}`;
const file = (path: string) => (path === '/' ? 'index.html' : path.slice(1));
const put = (path: string, content: any) => ({ op: 'put', path, content });

// the copy goes live as it is
await go(dash);
await w.core.publish(made.id, { message: 'Moved from the old address', author: 'user' });
await go(live + '/');
await shot('moved-live');

// ---------------------------------------------------------------- a new look
await go(dash);
await shot('dash');
await box('dash.ask', p.locator('#ask-text'));
await box('dash.send', p.locator('.ask-send'));
const text = 'Make it look modern. Keep the texts and prices.';
await p.locator('#ask-text').click();
for (let i = 1; i <= text.length; i++) {
  await p.keyboard.type(text[i - 1]!);
  await shot(`ask-${String(i).padStart(2, '0')}`);
}
const art = ['hero.webp', 'movement.webp', 'bench.webp'];
const missing = art.filter((f) => !existsSync('site/' + f));
if (missing.length) throw new Error('run pictures.py first: ' + missing);
await w.core.writeDraft(made.id, [
  put('new.css', w.enc(NEW_CSS)),
  ...PATHS.map((path, i) => put(file(path), w.enc(newPage(i)))),
  ...['display.woff2', 'display-italic.woff2', 'text.woff2', ...art].map((f) =>
    put(f, new Uint8Array(readFileSync('site/' + f))),
  ),
]);
await w.core.requestPublish(made.id, { message: 'New look, same texts and prices' });
await go(dash);
await shot('waiting');
await box('waiting.review', p.getByRole('link', { name: 'Review', exact: true }));
await go(dash + '/review');
await p.getByText('index.html', { exact: true }).first().click();
await settle(1500);
await shot('review', true);
await box('review.publish', button('Publish'));
await box('review.before', p.locator('iframe').nth(0));
await box('review.after', p.locator('iframe').nth(1));
await button('Publish').click();
await settle(1200);
await shot('published');
for (const [i, path] of PATHS.entries()) {
  await go(live + path);
  await shot(`new-${i}`);
  await shot(`new-full-${i}`, true);
  await box(`new.open-${i}`, p.locator('footer .open'));
  await box(`new.footer-${i}`, p.locator('footer'));
}

// ---------------------------------------------------------------- one fact, every page
const price = (id: string, label: string, value: string) => ({
  id: 'price.' + id,
  type: 'price',
  label,
  value,
  currency: 'EUR',
});
const week = (sat?: string) => ({
  ...Object.fromEntries(['tue', 'wed', 'thu', 'fri'].map((d) => [d, '9-17'])),
  ...(sat ? { sat } : {}),
});
await w.core.proposeCanon(made.id, {
  facts: [
    { id: 'hours', type: 'hours', label: 'Open', hours: week() },
    price('service', 'Full service', '120'),
    price('glass', 'New glass', '35'),
    price('polish', 'Polishing the case', '60'),
    price('battery', 'New battery', '12'),
  ],
});
await go(dash + '/facts');
await shot('facts-ask', true);
await button('Confirm ticked').click();
await settle(1200);
await go(dash + '/facts');
await shot('facts', true);
await p.locator('details').filter({ hasText: 'Hours, like' }).first().locator('summary').click();
await settle(400);
await shot('hours-00', true);
await card('hours.card', 'Facts');
const sat = p.locator('input[name=hours-sat]').first();
await box('hours.sat', sat);
await box('hours.save', button('Save, live at once'));
await sat.click();
const day = '10:00-14:00';
for (let i = 1; i <= day.length; i++) {
  await p.keyboard.type(day[i - 1]!);
  await shot(`hours-${String(i).padStart(2, '0')}`, true);
}
await button('Save, live at once').click();
await settle(1200);
await shot('hours-saved', true);
for (const [i, path] of PATHS.entries()) {
  await go(live + path);
  await shot(`sat-full-${i}`, true);
  await box(`sat.open-${i}`, p.locator('footer .open'));
}

// ---------------------------------------------------------------- how much?
await installBuiltin(w.core, w.acc.id, 'quote');
await w.core.saveQuoteConfig(made.id, {
  currency: 'EUR',
  timezone: 'Europe/Prague',
  validDays: 14,
  jobs: [
    {
      name: 'Full service',
      description: 'Cleaned, oiled and set',
      base: '120',
      minimum: '120',
      spread: 10,
      options: [
        { name: 'New glass', price: '35' },
        { name: 'Polish the case', price: '60' },
      ],
    },
    { name: 'New battery', description: 'While you wait', base: '12', spread: 0 },
  ],
});
await switchQuote(w.core, 'https://eolian.app', await w.core.getSite(made.id), true);
await w.core.writeDraft(made.id, [put('prices.html', w.enc(newPage(2, { quote: made.slug })))]);
await w.core.publish(made.id, { message: 'Prices with an estimate', author: 'user' });
await first.close();

const m = await open({
  viewport: { width: 390, height: 780 },
  deviceScaleFactor: DSF * 1.34,
  isMobile: true,
  hasTouch: true,
});
p = get();
await go(live + '/prices.html');
await shot('m-0');
await shot('m-full', true);
const ask = p.locator('.ask');
const at = async (extra = 0) => {
  await ask.evaluate(
    (e: any, d: number) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 20 + d),
    extra,
  );
  await settle(300);
};
await at();
await shot('q-0');
const tap = async (n: string, loc: any) => {
  await loc.first().scrollIntoViewIfNeeded();
  const r = await loc.first().boundingBox();
  await box(n + '.tap', loc);
  const y = await p.evaluate(() => scrollY);
  console.log(
    n,
    'on screen',
    Math.round(r.x + r.width / 2),
    Math.round(r.y + r.height / 2),
    'scroll',
    y,
  );
  await loc.first().click();
  await settle(700);
  await shot(n);
};
await tap('q-1', ask.getByRole('button', { name: /Full service/ }));
await tap('q-2', ask.getByLabel(/New glass/));
await at(180);
await shot('q-3');
console.log((await ask.innerText()).replace(/\n+/g, ' / ').slice(0, 900));
await ask.getByLabel(/Describe the job/).fill('My grandfather’s watch. It stopped last winter.');
await ask.getByLabel('Your name').fill('Tom');
await ask.getByLabel('Email').fill('tom@example.com');
const send = ask.getByRole('button', { name: /exact price/ });
await send.evaluate((e: any) => e.scrollIntoView({ block: 'center' }));
await settle(300);
await shot('q-4');
await tap('q-5', send);
const linkIn = (re: RegExp) =>
  [...outbox]
    .reverse()
    .find((x) => re.test(x.subject))
    ?.html.match(/https:\/\/eolian\.app\/quote\/view[^"'<\s]*/)?.[0]
    ?.replaceAll('&amp;', '&');
await go(linkIn(/./)!);
await p
  .getByRole('button', { name: /Confirm/ })
  .first()
  .click();
await settle(1000);
await shot('q-6');
await m.close();

const d = await open();
p = get();
await go(`https://eolian.app/dashboard/extensions/quote/${made.id}`);
await shot('owner-list', true);
await p.getByRole('link', { name: /Tom/ }).first().click();
await settle(1000);
await shot('owner-quote', true);
await box('owner.send', button(/Send to the client/));
await box('owner.line', p.locator('[name="line-0-label"]'));
console.log((await p.locator('main').innerText()).replace(/\n+/g, ' / ').slice(0, 1200));
await button(/Send to the client/).click();
await settle(1000);
await shot('owner-sent', true);
await d.close();

const c = await open({
  viewport: { width: 390, height: 780 },
  deviceScaleFactor: DSF * 1.34,
  isMobile: true,
  hasTouch: true,
});
p = get();
console.log(outbox.map((x) => x.subject + ' -> ' + x.to).join(' | '));
await go(linkIn(/quote is ready/i)!);
await shot('c-0');
await shot('c-full', true);
const yes = button(/^Accept/);
await yes.evaluate((e: any) => e.scrollIntoView({ block: 'center' }));
await settle(300);
await shot('c-1');
await box('c.accept', yes);
await yes.click();
await settle(500);
await shot('c-2');
await button(/again/i)
  .click()
  .catch(() => {});
await settle(1200);
await p.evaluate(() => window.scrollTo(0, 0));
await settle(300);
await shot('c-3');
await shot('c-3-full', true);
await c.close();
const e2 = await open();
p = get();
await go(`https://eolian.app/dashboard/extensions/quote/${made.id}`);
await shot('owner-yes', true);
await e2.close();
