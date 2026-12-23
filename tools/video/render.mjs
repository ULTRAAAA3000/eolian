/* eslint-disable no-undef, @typescript-eslint/no-explicit-any -- a script for Node and a bare page */
// node render.mjs videos/01-say-it.mjs out.mp4 [--stills 1,5,9]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const [script, output, flag, list] = process.argv.slice(2);
const { default: video } = await import(pathToFileURL(resolve(script)));
const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
page.on('pageerror', (e) => {
  console.error(e.message);
  process.exit(1);
});
await page.goto(pathToFileURL(resolve(import.meta.dirname, 'template.html')).href);
await page.evaluate((v) => window.load(v), video);
const frame = async (t) => {
  await page.evaluate((s) => window.render(s), t);
  return page.screenshot({ type: 'jpeg', quality: 96 });
};
if (flag === '--stills') {
  const { writeFileSync } = await import('node:fs');
  for (const t of list.split(',')) writeFileSync(`${output}-${t}.jpg`, await frame(Number(t)));
} else {
  const fps = 30;
  const ff = spawn(
    'ffmpeg',
    [
      '-y',
      '-v',
      'error',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-i',
      '-',
      '-vf',
      'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
      '-c:v',
      'libx264',
      '-preset',
      'slow',
      '-crf',
      '17',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-movflags',
      '+faststart',
      output,
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  for (let i = 0; i < Math.round(video.length * fps); i++) {
    if (!ff.stdin.write(await frame(i / fps))) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
}
await browser.close();
