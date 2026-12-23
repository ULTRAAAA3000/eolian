/* eslint-disable no-undef, @typescript-eslint/no-explicit-any -- a script for Node and a bare page */
import { copyFileSync, mkdirSync } from 'node:fs';
import { world, browser } from './world';
import { R } from './harness';
const { installBuiltin } = await import(R + '/apps/web/src/lib/extensions/builtin.ts');
const { diagnose } = await import(R + '/packages/doctor/src/index.ts');
const mock = await import(R + '/packages/doctor/test/mock.ts');
process.chdir(R + '/tools/video');
mkdirSync('shots', { recursive: true });
mkdirSync('fonts', { recursive: true });
const F = R + '/apps/web/node_modules/@fontsource';
copyFileSync(`${F}-variable/geist/files/geist-latin-wght-normal.woff2`, 'fonts/geist.woff2');
copyFileSync(
  `${F}/instrument-serif/files/instrument-serif-latin-400-normal.woff2`,
  'fonts/serif.woff2',
);
copyFileSync(
  `${F}/instrument-serif/files/instrument-serif-latin-400-italic.woff2`,
  'fonts/serif-italic.woff2',
);
const w: any = await world();
await installBuiltin(w.core, w.acc.id, 'touch');
const { b, ctx } = await browser(w);
const p = await ctx.newPage();
const shot = async (n: string) => {
  await p.screenshot({ path: `shots/${n}.png` });
  console.log('shot', n);
};
const go = async (u: string) => {
  await p.goto(u, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1200);
};

// the site as visitors see it, before and after
await go(`https://${w.site.slug}.eolian.fyi/`);
await shot('live-before');
w.published = true;
await go(`https://${w.site.slug}.eolian.fyi/`);
await shot('live-after');
w.published = false;

// typing the request on the site screen
await go(`https://eolian.app/dashboard/${w.site.id}`);
await shot('site');
const input = p.locator('#ask-text');
const text = 'add Sunday hours, 8 to 14';
for (let i = 1; i <= text.length; i++) {
  await input.fill(text.slice(0, i));
  await input.focus();
  await shot(`type-${String(i).padStart(2, '0')}`);
}

// agent wrote a draft and asks to publish
await w.core.writeDraft(w.site.id, [
  { op: 'put', path: 'index.html', content: w.enc(w.page(true)) },
]);
await w.core.requestPublish(w.site.id, { message: 'Added Sunday opening hours' });
await go(`https://eolian.app/dashboard/${w.site.id}`);
await shot('waiting');
await go(`https://eolian.app/dashboard/${w.site.id}/review`);
await shot('review-top');
await p.screenshot({ path: 'shots/review-full.png', fullPage: true });
await p.getByText('Before', { exact: true }).first().click();
await p.waitForTimeout(900);
await p.screenshot({ path: 'shots/review-full-before.png', fullPage: true });
await p.getByText('After', { exact: true }).first().click();
await p.waitForTimeout(500);
await p
  .getByRole('button', { name: 'Before', exact: true })
  .or(p.getByRole('link', { name: 'Before', exact: true }))
  .first()
  .scrollIntoViewIfNeeded()
  .catch(() => {});
await p.evaluate(() => {
  const el = [...document.querySelectorAll('button,a,label')].find(
    (e) => e.textContent!.trim() === 'Before',
  )!;
  window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 90);
});
await p.waitForTimeout(700);
await shot('review-after');
await p.getByText('Before', { exact: true }).first().click();
await p.waitForTimeout(900);
await shot('review-before');
await p.getByText('After', { exact: true }).first().click();
await p.waitForTimeout(500);
const pub = p.getByRole('button', { name: 'Publish', exact: true }).first();
await pub.evaluate((e) => e.scrollIntoView({ block: 'center' }));
await p.waitForTimeout(700);
await shot('review-publish');
await pub.click();
await p.waitForLoadState('networkidle');
await p.waitForTimeout(1500);
w.published = true;
await go(`https://eolian.app/dashboard/${w.site.id}`);
await shot('published');

// Touch
await go(`https://eolian.app/dashboard/${w.site.id}/editor?mode=design`);
await p.waitForTimeout(1500);
await shot('touch-0');
const h1 = p.frameLocator('iframe').first().locator('h1');
await h1.evaluate((e) => {
  const d = e.ownerDocument;
  d.defaultView!.scrollTo(0, 190);
});
await p.waitForTimeout(400);
await h1.tap();
await p.waitForTimeout(900);
await shot('touch-1');
const bigger = p.locator('[data-do="bigger"]').first();
for (let i = 2; i <= 4; i++) {
  await bigger.evaluate((e: HTMLElement) => e.click());
  await p.waitForTimeout(500);
  await shot(`touch-${i}`);
}
const sw = p.locator('.touch-swatches button');
const colour = p.locator('[data-touch-custom]');
await colour.evaluate((e: HTMLInputElement) => {
  e.value = '#c2521a';
  e.dispatchEvent(new Event('input', { bubbles: true }));
  e.dispatchEvent(new Event('change', { bubbles: true }));
});
await p.waitForTimeout(800);
await shot('touch-5');
console.log(
  'swatches',
  await sw.count(),
  JSON.stringify(
    await sw.evaluateAll((els) =>
      els.map(
        (e) =>
          e.getAttribute('style') || e.getAttribute('data-colour') || e.outerHTML.slice(0, 120),
      ),
    ),
  ),
);

// Doctor
const world2 = mock.healthyWorld('example.com');
delete world2.dns['_dmarc.example.com|TXT'];
world2.dns['example.com|TXT'] = [];
world2.sites['http://example.com/'] = { status: 200 };
delete world2.dns['www.example.com|CNAME'];
delete world2.dns['www.example.com|A'];
delete world2.sites['http://www.example.com/'];
delete world2.sites['https://www.example.com/'];
delete world2.sites['https://example.com/llms.txt'];
const report = await diagnose('example.com', {
  fetch: mock.makeFetch(world2),
  now: () => new Date(),
});
await ctx.route('https://eolian.app/api/doctor', (r) =>
  r.fulfill({ json: { report, previous: null, cached: false } }),
);
await go('https://eolian.app/doctor');
await shot('doctor-0');
const di = p.locator('#domain');
for (let i = 1; i <= 11; i++) {
  await di.fill('example.com'.slice(0, i));
  await shot(`dtype-${String(i).padStart(2, '0')}`);
}
await p.locator('#submit').click();
await p.waitForTimeout(2500);
await p.screenshot({ path: 'shots/doctor-full.png', fullPage: true });
await shot('doctor-2');
await b.close();
await w.mf.dispose();
