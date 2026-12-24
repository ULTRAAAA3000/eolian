/* eslint-disable no-undef -- a script for Node and a bare page */
/* global window */
// node render.mjs OUT.mp4 [--size 1440] [--fps 60] [--from s] [--to s] [--jobs 3]
// --film ../move draws another film with the same stage
// node render.mjs OUT_PREFIX --stills 1,7.5,20      node render.mjs cues.json --cues
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const [output, ...rest] = process.argv.slice(2);
const arg = (name, d) => (rest.includes('--' + name) ? rest[rest.indexOf('--' + name) + 1] : d);
const size = Number(arg('size', 1440));
const fps = Number(arg('fps', 60));
const open = async () => {
  const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
  });
  page.on('pageerror', (e) => {
    console.error(e.message);
    process.exit(1);
  });
  await page.goto(pathToFileURL(resolve(import.meta.dirname, arg('film', '.'), 'film.html')).href);
  await page.evaluate(() => window.ready());
  const cdp = await page.context().newCDPSession(page);
  const frame = async (t) => {
    await page.evaluate((s) => window.render(s), t);
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 97,
      clip: { x: 0, y: 0, width: 1920, height: 1080, scale: size / 1080 },
    });
    return Buffer.from(data, 'base64');
  };
  return { browser, page, frame };
};
if (rest.includes('--cues')) {
  const { browser, page } = await open();
  writeFileSync(output, JSON.stringify(await page.evaluate(() => window.CUES)));
  await browser.close();
} else if (rest.includes('--stills')) {
  const { browser, frame } = await open();
  for (const t of arg('stills').split(','))
    writeFileSync(`${output}-${t.padStart(6, '0')}.jpg`, await frame(Number(t)));
  await browser.close();
} else {
  const from = Math.round(Number(arg('from', 0)) * fps);
  const to = Math.round(Number(arg('to', 120)) * fps);
  const jobs = Number(arg('jobs', 3));
  // short pieces, taken by whoever is free: scenes differ a lot in how long they take to draw
  const piece = fps * 5;
  const queue = [];
  for (let a = from; a < to; a += piece) queue.push([a, Math.min(to, a + piece)]);
  const names = queue.map((_, i) => `${output}.${String(i).padStart(3, '0')}.mp4`);
  const work = queue.map((q, i) => [q, names[i]]);
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      const { browser, frame } = await open();
      for (let w = work.shift(); w; w = work.shift()) {
        const [[a, b], name] = w;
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
            '-c:v',
            'mjpeg',
            '-i',
            '-',
            '-vf',
            'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
            '-c:v',
            'libx264',
            '-threads',
            '2',
            '-preset',
            'medium',
            '-crf',
            arg('crf', '16'),
            '-colorspace',
            'bt709',
            '-color_primaries',
            'bt709',
            '-color_trc',
            'bt709',
            name,
          ],
          { stdio: ['pipe', 'inherit', 'inherit'] },
        );
        for (let i = a; i < b; i++)
          if (!ff.stdin.write(await frame(i / fps)))
            await new Promise((r) => ff.stdin.once('drain', r));
        ff.stdin.end();
        await new Promise((r) => ff.on('close', r));
        console.log(`${(a / fps).toFixed(1)} to ${(b / fps).toFixed(1)} s`);
      }
      await browser.close();
    }),
  );
  writeFileSync(output + '.txt', names.map((n) => `file '${resolve(n)}'`).join('\n'));
  execFileSync('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    output + '.txt',
    '-c',
    'copy',
    output,
  ]);
  for (const n of [...names, output + '.txt']) rmSync(n);
}
