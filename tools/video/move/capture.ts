/* eslint-disable @typescript-eslint/no-explicit-any -- a script for Node that drives a page */
// Screens for the film about moving a website. The move is real: Transplant reads the old site
// (pages.ts, answered on this machine), copies it, and every state is photographed.
// vite-node tools/video/move/capture.ts      (from the repository root, after a web build)
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { world, browser } from '../world';
import { R, outbox, Response } from '../harness';
import { HOST, NEW_CSS, newPage, OLD_CSS, oldPage, PATHS } from './pages';
const { chromium } = createRequire(import.meta.url)('playwright');
const { installBuiltin } = await import(R + '/apps/web/src/lib/extensions/builtin.ts');
process.chdir(R + '/tools/video/move');
mkdirSync('shots', { recursive: true });
const DSF = Number(process.env.DSF ?? 3);

// ---------------------------------------------------------------- the old site, on this machine
let proof = '';
const old = (path: string): { type: string; body: string | Uint8Array } | null => {
  const page = PATHS.indexOf(path);
  if (page >= 0)
    return { type: 'text/html; charset=utf-8', body: oldPage(page, page ? '' : proof) };
  if (path === '/style.css') return { type: 'text/css', body: OLD_CSS };
  const file = 'site/old' + path;
  if (/\.(jpg|png)$/.test(path) && existsSync(file))
    return {
      type: path.endsWith('png') ? 'image/png' : 'image/jpeg',
      body: new Uint8Array(readFileSync(file)),
    };
  return null;
};
const engine = await chromium.launch();
/** A browser window that sees the old site and the copy, as Cloudflare's browser would. */
const visitor = async (options: any) => {
  const c = await engine.newContext(options);
  await c.route('**/*', async (route: any) => {
    const u = new URL(route.request().url());
    if (u.hostname === HOST) {
      const a = old(u.pathname);
      return route.fulfill(
        a
          ? { contentType: a.type, body: typeof a.body === 'string' ? a.body : Buffer.from(a.body) }
          : { status: 404, body: '' },
      );
    }
    const slug = u.hostname.split('.')[0]!;
    if (u.hostname.endsWith('eolian.fyi') && slug.startsWith('preview--')) {
      const path = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
      const body = await w.core.readFile(w.previewSite, path, 'draft').catch(() => null);
      return body
        ? route.fulfill({
            contentType: path.endsWith('.css') ? 'text/css' : undefined,
            body: Buffer.from(body),
            headers: /html$/.test(path)
              ? { 'content-type': 'text/html; charset=utf-8' }
              : undefined,
          })
        : route.fulfill({ status: 404, body: '' });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return c;
};
const w: any = await world({
  async fetch(req: any) {
    const u = new URL(req.url);
    if (u.hostname === 'cloudflare-dns.com')
      return new Response(
        JSON.stringify({
          Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [],
        }),
      );
    if (u.hostname !== HOST) return null;
    const a = old(u.pathname);
    return a
      ? new Response(a.body as any, { headers: { 'content-type': a.type } })
      : new Response('', { status: 404 });
  },
  async browser(action, o: any) {
    const c = await visitor({ viewport: o.viewport, deviceScaleFactor: 2 });
    const page = await c.newPage();
    try {
      if (o.html) await page.setContent(o.html, { waitUntil: 'networkidle' });
      else await page.goto(o.url, { waitUntil: 'networkidle' });
      for (const s of o.addScriptTag ?? []) await page.addScriptTag(s).catch(() => {});
      if (o.waitForSelector)
        await page.waitForSelector(o.waitForSelector.selector, { state: 'attached' });
      if (action === 'screenshot')
        return new Response(await page.screenshot({ type: 'jpeg', quality: 92 }), {
          headers: { 'content-type': 'image/jpeg' },
        });
      return new Response(
        JSON.stringify({
          success: true,
          result: await page.content(),
          meta: { status: 200, finalUrl: page.url() },
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    } finally {
      await c.close();
    }
  },
});
w.serveReal = true;
w.acc = await w.accounts.upsertAccount({ googleSub: 'ida', email: 'ida@example.com', name: 'Ida' });
w.token = (await w.accounts.createSession(w.acc.id)).token;
const now = Date.now();
await w.db
  .prepare(
    `INSERT INTO oauth_grants (id,client_id,account_id,created_at,access_hash,access_expires_at,refresh_hash,refresh_expires_at) VALUES ('g2','c1',?,?,'a2',?,'r2',?)`,
  )
  .bind(w.acc.id, now, now + 9e8, now + 9e8)
  .run();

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
const box = async (n: string, loc: any) => {
  const b = await loc
    .first()
    .boundingBox({ timeout: 4000 })
    .catch(() => null);
  const y = await p.evaluate(() => window.scrollY);
  boxes[n] = b && [b.x, b.y + y, b.width, b.height].map((v: number) => Math.round(v * 10) / 10);
  if (!b) console.log('NO BOX', n);
  writeFileSync('shots/boxes.json', JSON.stringify(boxes, null, 1));
};
const button = (name: string | RegExp) =>
  p.getByRole('button', { name, exact: typeof name === 'string' }).first();
const card = async (n: string, heading: string | RegExp) =>
  box(n, p.locator('section.card, form.card').filter({ hasText: heading }));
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

// ---------------------------------------------------------------- 1. the old site
{
  const c = await visitor({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: DSF });
  p = await c.newPage();
  for (const [i, path] of PATHS.entries()) {
    await go(`https://${HOST}${path}`);
    await shot(`old-${i}`);
  }
  await go(`https://${HOST}/`);
  for (const [n, q] of Object.entries({
    count: '#count',
    update: '#side p:last-child',
    logo: '#top',
    nav: '#nav',
  }))
    await box('old.' + n, p.locator(q));
  await c.close();
}
// ---------------------------------------------------------------- 2. the move
const b = await open();
const home = 'https://eolian.app/dashboard/extensions/transplant';
await installBuiltin(w.core, w.acc.id, 'transplant');
await go(home);
await shot('tp-0');
const field = p.locator('input[name=url]');
await box('tp.field', field);
await box('tp.look', button('Take a look'));
await field.click();
const typed = HOST;
for (let i = 1; i <= typed.length; i++) {
  await p.keyboard.type(typed[i - 1]!);
  await shot(`tp-type-${String(i).padStart(2, '0')}`);
}
await button('Take a look').click();
await p.getByText('Show that it is yours').waitFor();
await settle();
await p.locator('details summary').first().click();
await settle(300);
await shot('tp-scan', true);
await card('scan.found', /pages found/);
await card('scan.proof', 'Show that it is yours');
await box('scan.list', p.locator('details ul'));
await box('scan.go', button(/Check and copy/));
proof = (await p
  .locator('code, input')
  .evaluateAll((all: any[]) =>
    all.map((e) => e.value ?? e.textContent).find((t) => /<meta name="eolian-verify"/.test(t)),
  )) as string;
proof ||= (await p.content())
  .match(/&lt;meta name="eolian-verify" content="[^"]+"&gt;/)?.[0]
  ?.replace('&lt;', '<')
  .replace('&gt;', '>') as string;
console.log('proof', proof);
await button(/Check and copy/).click();
await p.locator('[data-run], .note, [role=alert]').first().waitFor();
let last = '';
let n = 0;
for (let i = 0; i < 400 && (await p.locator('[data-run]').count()); i++) {
  const label = await p
    .locator('[data-label]')
    .textContent({ timeout: 500 })
    .catch(() => last);
  if (label && label !== last) {
    last = label;
    await shot(`run-${String(n++).padStart(2, '0')}`);
    console.log(label.trim());
    if (n === 1) await card('run', /Keep this page open/);
  }
  await p.waitForTimeout(40);
}
await settle();
const job = p.url();
console.log(job);
const made = await w.db
  .prepare('SELECT id, slug FROM sites WHERE account_id = ?')
  .bind(w.acc.id)
  .first();
w.previewSite = made.id;
console.log(
  made.id,
  made.slug,
  (await w.core.listFiles(made.id, 'draft')).map((f: any) => f.path).join(' '),
);
await go(job);
await shot('done', true);
await card('done.ready', 'Your draft is ready');
await card('done.pages', 'Before and after');
await p.locator('[data-compare="0"]').click();
await p.locator('[data-shots="0"] [data-side=new] img').waitFor({ timeout: 20000 });
await settle(600);
await shot('compare', true);
await box('compare.old', p.locator('[data-shots="0"] [data-side=old] img'));
await box('compare.new', p.locator('[data-shots="0"] [data-side=new] img'));
writeFileSync('shots/site.json', JSON.stringify({ id: made.id, slug: made.slug }));
export {
  w,
  made,
  p as page0,
  boxes,
  box,
  shot,
  go,
  settle,
  button,
  card,
  open,
  visitor,
  outbox,
  installBuiltin,
  DSF,
  R,
  b,
  NEW_CSS,
  newPage,
  PATHS,
};
export const get = () => p;
await import('./after');
await b.close();
await engine.close();
await w.mf.dispose();
