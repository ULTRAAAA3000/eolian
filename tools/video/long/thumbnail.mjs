/* eslint-disable no-undef -- a script for Node */
// The cover picture, 1280x720: big words and a real screen.  node long/thumbnail.mjs FILM OUT.jpg
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = join(import.meta.dirname, '..');
const data = (type, file) =>
  `data:${type};base64,${readFileSync(join(here, file)).toString('base64')}`;
// the words, and the screen beside them: a phone for a phone shot, a window for a wide one
const covers = {
  tour: ['AI made<br>your site.', 'Now what?', 'eolian.app', 'phone', 'shots/s-start.png'],
  ai: ['Can AI find', 'your site?', 'Free check', 'window', 'out/ai/cover-screen.png'],
  paint: ['How much', 'to paint?', 'Price on your site', 'window', 'out/paint/cover-screen.png'],
};
const [title, accent, tag, frame, screen] = covers[process.argv[2]];
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Geist;font-weight:100 900;src:url(${data('font/woff2', 'fonts/geist.woff2')})}
@font-face{font-family:Instr;font-style:italic;src:url(${data('font/woff2', 'fonts/serif-italic.woff2')})}
*{margin:0;padding:0;box-sizing:border-box}
body{width:1280px;height:720px;overflow:hidden;background:#0d1424;color:#fff;font-family:Geist;position:relative}
h1{position:absolute;left:70px;top:150px;font-size:112px;font-weight:600;line-height:1.02;letter-spacing:-.05em}
h1 i{display:block;font-family:Instr;font-weight:400;color:#2db4ff;font-size:1.3em;line-height:1}
.tag{position:absolute;left:74px;bottom:70px;font-size:30px;font-weight:600;background:#00a6ff;color:#06101f;border-radius:99px;padding:14px 32px}
.phone{position:absolute;right:80px;top:60px;width:390px;height:780px;border-radius:52px;border:12px solid #05080f;overflow:hidden;transform:rotate(5deg);box-shadow:0 40px 80px -10px rgba(0,0,0,.7),0 0 0 2px rgba(150,170,210,.45)}
.phone img{width:100%;display:block}
.window{position:absolute;left:640px;top:190px;width:780px;border-radius:22px;border:8px solid #05080f;overflow:hidden;transform:rotate(-4deg);box-shadow:0 40px 80px -10px rgba(0,0,0,.7),0 0 0 2px rgba(150,170,210,.45)}
.window img{width:100%;display:block}
</style><h1>${title}<i>${accent}</i></h1><div class="tag">${tag}</div>
<div class="${frame}"><img src="${data('image/png', screen)}"></div>`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: process.argv[3], type: 'jpeg', quality: 93 });
await browser.close();
