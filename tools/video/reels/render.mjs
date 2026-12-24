/* eslint-disable no-undef -- a script for Node and a bare page */
// node reels/render.mjs touch out.mp4 [--stills 1,5,9]     THREE=/dir/with/node_modules (three, esbuild)
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { logo } from '../videos/common.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const [name, output, flag, list] = process.argv.slice(2);
const here = import.meta.dirname;
const from = process.env.THREE ?? '/tmp/three';
const script = join(here, `../out/reels/${name}.js`);
execFileSync(
  join(from, 'node_modules/.bin/esbuild'),
  [join(here, `reel-${name}.js`), '--bundle', `--outfile=${script}`, '--log-level=error'],
  { env: { ...process.env, NODE_PATH: join(from, 'node_modules') }, stdio: 'inherit' },
);

const options = {
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--allow-file-access-from-files',
  ],
};
const browsers = [];
/** Each page has a browser of its own: one browser draws all its pages in a single thread. */
async function open() {
  const browser = await chromium.launch(options);
  browsers.push(browser);
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  page.on('pageerror', (e) => {
    console.error(e.stack ?? e.message);
    process.exit(1);
  });
  await page.goto(pathToFileURL(join(here, 'stage.html')).href);
  await page.evaluate((l) => {
    document.querySelector('#end svg').innerHTML = l.replaceAll('#1b2433', '#f5f3ee');
  }, logo);
  await page.addScriptTag({ path: script });
  return { page, reel: await page.evaluate(() => window.ready) };
}
const frame = async (page, t) => {
  await page.evaluate((s) => window.render(s), t);
  return page.screenshot({ type: 'jpeg', quality: 97 });
};
const first = await open();
const { reel } = first;
writeFileSync(join(here, `../out/reels/${name}-cues.json`), JSON.stringify(reel));
if (flag === '--stills') {
  for (const t of list.split(',')) writeFileSync(`${output}-${t}.jpg`, await frame(first.page, +t));
} else {
  // several pages draw different frames; ffmpeg gets them in order
  const pages = [first, ...(await Promise.all([open(), open()]))].map((o) => o.page);
  const ff = spawn(
    'ffmpeg',
    [
      ...['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(reel.fps), '-i', '-'],
      '-vf',
      'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,noise=alls=3:allf=t,format=yuv420p',
      ...['-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high'],
      ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
      ...['-movflags', '+faststart', output],
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  const total = Math.round(reel.length * reel.fps);
  for (let i = 0; i < total; i += pages.length) {
    const some = await Promise.all(
      pages.map((p, n) => (i + n < total ? frame(p, (i + n) / reel.fps) : null)),
    );
    for (const f of some)
      if (f && !ff.stdin.write(f)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
}
await Promise.all(browsers.map((b) => b.close()));
