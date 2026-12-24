/* eslint-disable @typescript-eslint/no-explicit-any -- a script for Node that drives a page */
// Screens for the main product film. The product is really used; every state is photographed.
// vite-node tools/video/main/capture.ts [part ...]   (from the repository root, after a web build)
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { world, browser } from '../world';
import { R, outbox } from '../harness';
const { callTool } = await import(R + '/packages/core/src/tools.ts');
const { installBuiltin } = await import(R + '/apps/web/src/lib/extensions/builtin.ts');
const { diagnose } = await import(R + '/packages/doctor/src/index.ts');
const mock = await import(R + '/packages/doctor/test/mock.ts');
process.chdir(R + '/tools/video/main');
mkdirSync('shots', { recursive: true });
const only = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('.ts'));
const DSF = Number(process.env.DSF ?? 3);
const want = (part: string) => !only.length || only.includes(part);

const w: any = await world();
w.serveReal = true;
await w.db
  .prepare(`UPDATE accounts SET name = 'Nora', email = 'nora@example.com' WHERE id = ?`)
  .bind(w.acc.id)
  .run();
for (const id of ['touch', 'slot']) await installBuiltin(w.core, w.acc.id, id);
const html = readFileSync('site/page.html', 'utf8');
const site = await w.core.createSite({ name: 'Nora Clay', accountId: w.acc.id });
// the same address in every run, in the form the product gives
site.slug = 'nora-clay-1612ce';
await w.db.prepare('UPDATE sites SET slug = ? WHERE id = ?').bind(site.slug, site.id).run();
w.previewSite = site.id;
const NEW = '<div class="row new"><b>Sunday class</b><span>10 to 12, new</span></div>';
const BOOK = `<div class="book"><div data-eolian-booking="${site.slug}"></div></div>`;
const page = (o: { sunday?: boolean; h1?: string; ship?: boolean } = {}) => {
  let s = html
    .replace('<!--book-->', BOOK)
    .replace('<!--new-->', o.sunday ? NEW : '')
    .replace(
      '<!--fresh-->',
      o.sunday ? '<span class="fresh">New: Sunday class, 10 to 12</span>' : '',
    );
  if (o.ship)
    s = s.replace(
      'Stoneware thrown by hand, a few pieces at a time.',
      'Free shipping on every pot, anywhere in the world.',
    );
  return s;
};
const put = (path: string, content: any) => ({ op: 'put', path, content });
const files = [
  'hero.webp',
  'mug.webp',
  'bowl.webp',
  'vase.webp',
  'display.woff2',
  'display-italic.woff2',
  'text.woff2',
];
await w.core.writeDraft(site.id, [
  put('index.html', w.enc(page())),
  ...files.map((f) => put(f, new Uint8Array(readFileSync('site/' + f)))),
]);
await w.core.publish(site.id, { message: 'New website for the studio', author: 'user' });
const day = '10:00-12:00';
await w.core.saveSlotConfig(site.id, {
  timezone: 'Europe/Prague',
  services: [
    { name: 'Sunday class', minutes: 120, price: '€45', capacity: 6, maxPeople: 4 },
    { name: 'Wheel evening', minutes: 120, price: '€45', capacity: 6, maxPeople: 4 },
  ],
  staff: [
    { name: 'Nora', hours: { sun: day }, services: ['Sunday class'] },
    { name: 'Petr', hours: { thu: '18:00-20:00' }, services: ['Wheel evening'] },
  ],
  step: 60,
});
const { switchBooking } = await import(R + '/apps/web/src/lib/slot/owner.ts');
await switchBooking(w.core, 'https://eolian.app', await w.core.getSite(site.id), true);

const boxes: Record<string, any> = existsSync('shots/boxes.json')
  ? JSON.parse(readFileSync('shots/boxes.json', 'utf8'))
  : {};
let p: any;
const go = async (u: string) => {
  await p.goto(u, { waitUntil: 'networkidle' });
  await p.waitForTimeout(900);
};
const settle = async (ms = 900) => {
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(ms);
};
const shot = async (n: string, o: any = {}) => {
  await p.screenshot({
    path: `shots/${n}.${o.omitBackground ? 'png' : 'jpg'}`,
    ...(o.omitBackground ? {} : { type: 'jpeg', quality: 94 }),
    ...o,
  });
  console.log('shot', n);
};
/** Where an element is in the picture, in CSS px of the window. */
const box = async (n: string, loc: any, full = false) => {
  const b = await loc
    .first()
    .boundingBox()
    .catch(() => null);
  const y = full ? await p.evaluate(() => window.scrollY) : 0;
  boxes[n] = b && [b.x, b.y + y, b.width, b.height].map((v: number) => Math.round(v * 10) / 10);
  console.log('box', n, JSON.stringify(boxes[n]));
  writeFileSync('shots/boxes.json', JSON.stringify(boxes, null, 1));
};
const button = (name: string | RegExp) =>
  p.getByRole('button', { name, exact: typeof name === 'string' }).first();
const open = async (extra: any) => {
  const { b, ctx } = await browser(w, {
    deviceScaleFactor: DSF,
    isMobile: false,
    hasTouch: false,
    viewport: { width: 1280, height: 800 },
    ...extra,
  });
  p = await ctx.newPage();
  p.on('dialog', (d: any) => d.accept());
  return { b, ctx };
};
const live = `https://${site.slug}.eolian.fyi/`;
const dash = `https://eolian.app/dashboard/${site.id}`;
console.log(live);
export {
  w,
  site,
  page,
  put,
  only,
  want,
  box,
  shot,
  go,
  settle,
  button,
  open,
  live,
  dash,
  outbox,
  callTool,
  diagnose,
  mock,
  boxes,
  NEW,
};
export const get = () => p;
await import('./parts');
await w.mf.dispose();
