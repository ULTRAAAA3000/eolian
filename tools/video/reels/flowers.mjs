/* eslint-disable no-undef -- a script for Node and a bare page */
// node reels/flowers.mjs     grows the pictures of the flower shop into out/reels/flowers/*.webp
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = import.meta.dirname;
const from = process.env.THREE ?? '/tmp/three';
const dir = join(here, '../out/reels/flowers');
mkdirSync(dir, { recursive: true });
const script = join(dir, 'flowers.js');
execFileSync(
  join(from, 'node_modules/.bin/esbuild'),
  [join(here, 'flowers.js'), '--bundle', `--outfile=${script}`, '--log-level=error'],
  { env: { ...process.env, NODE_PATH: join(from, 'node_modules') }, stdio: 'inherit' },
);
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.error(e.stack));
await page.addScriptTag({ path: script });
for (const name of await page.evaluate(() => window.ready)) {
  const png = Buffer.from(
    (await page.evaluate((n) => window.grow(n), name)).split(',')[1],
    'base64',
  );
  writeFileSync(join(dir, `${name}.png`), png);
}
await browser.close();
