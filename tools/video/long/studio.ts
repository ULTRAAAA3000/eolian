/* eslint-disable @typescript-eslint/no-explicit-any, no-undef -- a script for Node that drives a page */
// The film studio: the real product is used with a visible cursor and filmed in step with the
// narration. Pictures are taken only when something on screen moves.
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { world, browser } from '../world';
import { R } from '../harness';

/** `name` is both the narration file in long/ and the folder under out/. */
export async function studio(name: string) {
  process.chdir(R + '/tools/video');
  const OUT = `out/${name}`;
  rmSync(`${OUT}/frames`, { recursive: true, force: true });
  mkdirSync(`${OUT}/frames`, { recursive: true });
  const lengths: Record<string, number> = JSON.parse(readFileSync(`${OUT}/lengths.json`, 'utf8'));
  const narration: Record<string, string> = JSON.parse(readFileSync(`long/${name}.json`, 'utf8'));

  const W = 1280;
  const H = 720;
  const FPS = 30;
  const w: any = await world();
  w.serveReal = true;
  const { b, ctx } = await browser(w, {
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  });
  const p: any = await ctx.newPage();
  p.on('dialog', (d: any) => d.accept());
  const cdp = await ctx.newCDPSession(p);

  // ---- film
  const film: { file: string; frames: number }[] = [];
  let frames = 0;
  let shots = 0;
  const now = () => frames / FPS;
  const cam = { x: 0, y: 0, z: 1 };
  const cur = { x: W * 0.62, y: H * 0.8, shown: false, ring: 0, press: false };
  const paint = () =>
    p.evaluate(({ x, y, shown, ring }: typeof cur) => {
      let c = document.getElementById('film-cursor') as any;
      if (!c) {
        c = document.createElement('div');
        c.id = 'film-cursor';
        c.setAttribute('popover', 'manual');
        c.style.cssText =
          'position:fixed;inset:auto;margin:0;padding:0;border:0;background:none;overflow:visible;width:0;height:0;pointer-events:none;z-index:2147483647';
        c.innerHTML =
          '<i style="position:absolute;width:40px;height:40px;margin:-20px;border-radius:50%;border:3px solid #00a6ff"></i>' +
          '<svg style="position:absolute;left:-5px;top:-3px;width:28px;height:28px;filter:drop-shadow(0 3px 5px rgba(0,0,0,.35))" viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.3 3-1.4-2.9-6.2h6.2z" fill="#0e1424" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
        document.documentElement.appendChild(c);
      }
      c.style.left = x + 'px';
      c.style.top = y + 'px';
      const i = c.querySelector('i');
      i.style.opacity = ring ? String(1 - ring) : '0';
      i.style.transform = `scale(${0.4 + ring * 1.3})`;
      if (!shown) return c.matches(':popover-open') && c.hidePopover();
      // shown again each time, so that it stays above any sheet opened since
      if (c.matches(':popover-open')) c.hidePopover();
      c.showPopover();
    }, cur);
  /** Takes one picture of what the camera sees and keeps it for `count` frames. */
  async function snap(count = 1): Promise<void> {
    if (count <= 0) return;
    try {
      await take(count);
    } catch (e) {
      if (!/context was destroyed|navigat/i.test(String(e))) throw e;
      await p.waitForLoadState('networkidle').catch(() => {});
      await p.waitForTimeout(600);
      await take(count);
    }
  }
  async function take(count: number) {
    await paint();
    const [sx, sy] = await p.evaluate(() => [window.scrollX, window.scrollY]);
    const width = W / cam.z;
    const height = H / cam.z;
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 93,
      clip: { x: sx + cam.x, y: sy + cam.y, width, height, scale: 1.5 * cam.z },
      captureBeyondViewport: false,
    });
    const file = `frames/${String(shots++).padStart(5, '0')}.jpg`;
    writeFileSync(`${OUT}/${file}`, Buffer.from(data, 'base64'));
    film.push({ file, frames: count });
    frames += count;
  }
  const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  async function anim(seconds: number, step: (k: number) => unknown) {
    const n = Math.max(1, Math.round(seconds * FPS));
    for (let i = 1; i <= n; i++) {
      await step(ease(i / n));
      await snap();
    }
  }
  const hold = (seconds: number) => snap(Math.round(seconds * FPS));

  // ---- acting
  const centre = async (loc: any, dx = 0.5, dy = 0.5) => {
    const r = await loc.boundingBox();
    if (!r) throw new Error('not on screen: ' + loc);
    return { x: r.x + r.width * dx, y: r.y + r.height * dy };
  };
  async function move(to: { x: number; y: number }, seconds = 0.8) {
    const from = { x: cur.x, y: cur.y };
    cur.shown = true;
    await anim(seconds, (k) => {
      cur.x = from.x + (to.x - from.x) * k;
      cur.y = from.y + (to.y - from.y) * k;
      return p.mouse.move(cur.x, cur.y);
    });
  }
  async function ripple() {
    const n = 10;
    for (let i = 1; i <= n; i++) {
      cur.ring = i / n;
      await snap();
    }
    cur.ring = 0;
  }
  /** Moves to an element and really clicks it. */
  async function click(loc: any, opts: { dx?: number; dy?: number; move?: number } = {}) {
    await reveal(loc);
    await move(await centre(loc, opts.dx, opts.dy), opts.move ?? 0.8);
    await hold(0.15);
    await ripple();
    await p.mouse.click(cur.x, cur.y);
    // a click may load another page: let it arrive before the next picture
    await p.waitForTimeout(500);
    await p.waitForLoadState('networkidle').catch(() => {});
  }
  const scrollTo = async (y: number, seconds = 1.2) => {
    const from = await p.evaluate(() => window.scrollY);
    const max = await p.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    const to = Math.max(0, Math.min(max, y));
    if (Math.abs(to - from) < 2) return;
    await anim(seconds, (k) =>
      p.evaluate(
        (v: number) => window.scrollTo({ top: v, behavior: 'instant' }),
        from + (to - from) * k,
      ),
    );
  };
  /** Scrolls until the element is comfortably on screen. */
  async function reveal(loc: any) {
    const r = await loc.boundingBox();
    if (r && (r.y < 90 || r.y + r.height > H - 50)) {
      const y = await p.evaluate(() => window.scrollY);
      await scrollTo(y + r.y - H * 0.55, 1);
    }
  }
  /** Eases the camera to look closer at a point, or back to the whole page. */
  async function zoom(z: number, at?: { x: number; y: number }, seconds = 1) {
    const from = { ...cam };
    const clampTo = (v: number, max: number) => Math.max(0, Math.min(max, v));
    const to = {
      z,
      x: clampTo((at?.x ?? W / 2) - W / z / 2, W - W / z),
      y: clampTo((at?.y ?? H / 2) - H / z / 2, H - H / z),
    };
    await anim(seconds, (k) => {
      cam.z = from.z + (to.z - from.z) * k;
      cam.x = from.x + (to.x - from.x) * k;
      cam.y = from.y + (to.y - from.y) * k;
    });
  }
  async function type(text: string, perChar = 0.07) {
    for (const ch of text) {
      await p.keyboard.type(ch);
      await snap(Math.round(perChar * FPS));
    }
  }
  const settle = async () => {
    await p.waitForLoadState('networkidle').catch(() => {});
    await p.waitForTimeout(1300);
  };
  const go = async (url: string) => {
    cam.z = 1;
    cam.x = cam.y = 0;
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.waitForTimeout(1200);
  };

  // ---- voice
  const said: { key: string; t: number; length: number; text: string }[] = [];
  /** A line of narration and what happens on screen meanwhile; lasts until both are done. */
  async function say(key: string, act?: () => Promise<unknown>, pause = 0.45) {
    if (!(key in lengths)) throw new Error('no line ' + key);
    const t = now() + 0.15;
    said.push({ key, t, length: lengths[key]!, text: narration[key]! });
    console.log(now().toFixed(1), key);
    await snap(Math.round(0.15 * FPS));
    await act?.();
    const left = t + lengths[key]! + pause - now();
    if (left > 0) await hold(left);
  }

  // ---- cards between chapters
  const chapters: { t: number; title: string }[] = [];
  const F = (f: string) =>
    `data:font/woff2;base64,${readFileSync('fonts/' + f).toString('base64')}`;
  const LOGO = (await import('../videos/common.mjs' as string)).logo.replaceAll(
    '#1b2433',
    '#f5f3ee',
  );
  const card = (body: string) => `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Geist;font-weight:100 900;src:url(${F('geist.woff2')})}
@font-face{font-family:Instr;src:url(${F('serif.woff2')})}
@font-face{font-family:Instr;font-style:italic;src:url(${F('serif-italic.woff2')})}
*{margin:0;padding:0;box-sizing:border-box}
body{width:1280px;height:720px;overflow:hidden;background:#0d1424;color:#f5f3ee;font-family:Geist;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
svg.flow{position:fixed;left:0;top:0}
.r{position:relative;opacity:0}
h1{font-weight:300;font-size:74px;letter-spacing:-.045em;line-height:1.08}
h1 i{font-family:Instr;color:#2db4ff;font-size:1.14em;letter-spacing:-.015em}
.n{font:500 17px Geist;letter-spacing:.24em;text-transform:uppercase;color:#2db4ff;margin-bottom:22px}
.mark{width:170px;height:170px;overflow:visible}
.word{font-family:Instr;font-size:100px;line-height:1;margin-top:14px}
.sub{font-size:30px;font-weight:300;margin-top:20px;letter-spacing:-.02em}
.url{margin-top:36px;font-size:30px;font-weight:500;background:#00a6ff;color:#06101f;border-radius:99px;padding:14px 36px}
small{margin-top:24px;font-size:15px;letter-spacing:.24em;text-transform:uppercase;opacity:.6}
</style><svg class="flow" width="1280" height="720" viewBox="0 0 1280 720"></svg>${body}<script>
const svg=document.querySelector('.flow');
const paths=Array.from({length:14},()=>{const q=svg.appendChild(document.createElementNS('http://www.w3.org/2000/svg','path'));q.setAttribute('fill','none');q.setAttribute('stroke','#00a6ff');return q});
window.at=(t)=>{
paths.forEach((q,i)=>{let d='';for(let x=-40;x<=1320;x+=40)d+=(d?'L':'M')+x+' '+(520+i*15+Math.sin(x/260+t*.7+i*.22)*70+Math.sin(x/110-t*.4+i*.5)*14).toFixed(1);q.setAttribute('d',d);q.setAttribute('opacity',(.06+.2*Math.sin(i/13*Math.PI)).toFixed(3))});
document.querySelectorAll('.r').forEach((e,i)=>{const k=1-Math.pow(1-Math.max(0,Math.min(1,(t-.1-i*.18)/.55)),3);e.style.opacity=k;e.style.transform='translateY('+(1-k)*30+'px)'});
};window.at(0)</script>`;
  async function showCard(body: string) {
    clock = 0;
    cam.z = 1;
    cam.x = cam.y = 0;
    cur.shown = false;
    await p.setContent(card(body));
    await p.evaluate(() => document.fonts.ready);
  }
  let clock = 0;
  async function animateCard(seconds: number) {
    for (let i = 0; i < seconds * FPS; i++) {
      clock += 1 / FPS;
      await p.evaluate((t: number) => (window as any).at(t), clock);
      await snap();
    }
  }
  async function chapter(number: string, title: string, plain: string) {
    chapters.push({ t: now(), title: plain });
    await showCard(`<div class="r n">${number}</div><h1 class="r">${title}</h1>`);
    clock = 0;
    await animateCard(2.1);
  }
  async function sayOnCard(key: string, body: string) {
    await showCard(body);
    clock = 0;
    await say(key, () => animateCard(lengths[key]! + 0.4), 0);
  }

  async function finish() {
    writeFileSync(
      `${OUT}/film.txt`,
      film.map((f) => `file '${f.file}'\nduration ${(f.frames / FPS).toFixed(5)}`).join('\n') +
        `\nfile '${film.at(-1)!.file}'\n`,
    );
    writeFileSync(
      `${OUT}/timeline.json`,
      JSON.stringify({ length: now(), said, chapters }, null, 1),
    );
    console.log('pictures', shots, 'seconds', now().toFixed(1));
    await b.close();
    await w.mf.dispose();
  }

  /** Starts a card's clock and plays it for a while. */
  async function playCard(seconds: number) {
    clock = 0;
    await animateCard(seconds);
  }

  return {
    OUT,
    W,
    H,
    w,
    p,
    ctx,
    cam,
    cur,
    chapters,
    lengths,
    LOGO,
    now,
    snap,
    hold,
    centre,
    move,
    ripple,
    click,
    scrollTo,
    reveal,
    zoom,
    type,
    settle,
    go,
    say,
    showCard,
    playCard,
    animateCard,
    chapter,
    sayOnCard,
    finish,
  };
}
