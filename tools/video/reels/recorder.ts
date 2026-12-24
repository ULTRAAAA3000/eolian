/* eslint-disable @typescript-eslint/no-explicit-any -- a script for Node that drives a page */
// Films a real page being used by hand, one picture per 1/60 s. Real touches go to the page; CSS
// animations are stopped and moved on by one frame at a time, so the film is smooth however long a
// picture takes. The finger is not in the pictures: its path is saved, and the stage draws it above
// the glass.
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { R } from '../harness';

export const FPS = 60;
/** The page on the phone: the status bar above it is drawn by the stage. */
export const PHONE = { width: 390, height: 794 };
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
type Point = { x: number; y: number };

export async function recorder(ctx: any, page: any, name: string) {
  const dir = `${R}/tools/video/out/reels/${name}`;
  rmSync(`${dir}/pictures`, { recursive: true, force: true });
  mkdirSync(`${dir}/pictures`, { recursive: true });
  const cdp = await ctx.newCDPSession(page);
  /** [picture, finger x, finger y, height above the glass 0..1, visible 0..1] */
  const frames: number[][] = [];
  const marks: Record<string, number> = {};
  const finger = { x: 320, y: 900, up: 1, seen: 0 };
  let picture = -1;
  let last = '';
  let touching = false;

  /** Moves every animation on by one frame; true while something is still moving. */
  const tick = async () => {
    const late = new Promise<number>((r) => setTimeout(r, 3000, 0));
    const busy = await Promise.all(
      page.frames().map((f: any) =>
        Promise.race([
          late,
          f
            .evaluate((ms: number) => {
              let n = 0;
              for (const a of document.getAnimations() as any[]) {
                const end = a.effect?.getComputedTiming().endTime ?? 0;
                if (!a.held) {
                  a.held = true;
                  a.pause();
                  a.currentTime = 0;
                }
                const t = Number(a.currentTime) + ms;
                if (Number.isFinite(end) && t >= end) a.finish();
                else {
                  a.currentTime = t;
                  if (Number.isFinite(end)) n++;
                }
              }
              return n;
            }, 1000 / FPS)
            .catch(() => 0),
        ]),
      ),
    );
    return busy.some(Boolean);
  };
  const shoot = async () => {
    // no answer while the page is on its way to another one: the last picture stays
    const data = await page
      .screenshot({ type: 'jpeg', quality: 93, timeout: 4000 })
      .catch(() => null);
    if (!data) return;
    const hash = createHash('md5').update(data).digest('hex');
    if (hash !== last) {
      writeFileSync(`${dir}/pictures/${++picture}.jpg`, data);
      last = hash;
    }
  };
  const keep = () =>
    frames.push([picture, finger.x, finger.y, finger.up, finger.seen].map((v) => +v.toFixed(3)));
  /** One frame of film. `still`: nothing on the page can have changed. */
  const frame = async (still = false) => {
    const busy = still ? false : await tick();
    if (!still || picture < 0) await shoot();
    keep();
    return busy;
  };
  /** Films until the page has come to rest, and at least `seconds`. */
  const rest = async (seconds: number, limit = 3) => {
    let quiet = 0;
    for (let i = 0; i < limit * FPS; i++) {
      const before = last;
      const busy = quiet < 4 ? await frame() : await frame(true);
      quiet = busy || before !== last ? 0 : quiet + 1;
      if (i + 1 >= seconds * FPS && quiet >= 4) return;
    }
  };
  const touch = (type: string, at?: Point) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: at ? [{ x: at.x, y: at.y, radiusX: 12, radiusY: 12, force: 0.6 }] : [],
    });
  /** Moves the finger through the air, in a slight arc. */
  const move = async (to: Point, seconds = 0.45) => {
    const from = { ...finger };
    const n = Math.max(1, Math.round(seconds * FPS));
    const bow = Math.min(40, Math.hypot(to.x - from.x, to.y - from.y) * 0.12);
    for (let i = 1; i <= n; i++) {
      const k = ease(i / n);
      finger.x = from.x + (to.x - from.x) * k + Math.sin(k * Math.PI) * bow;
      finger.y = from.y + (to.y - from.y) * k;
      finger.seen = Math.min(1, Math.max(from.seen, i / 10));
      finger.up = from.up + (1 - from.up) * Math.min(1, i / 8);
      await frame(true);
    }
  };
  const press = async (down: boolean) => {
    for (let i = 1; i <= 5; i++) {
      finger.up = down ? 1 - i / 5 : i / 5;
      if (down && i === 5) await touch('touchStart', finger);
      if (!down && i === 1) await touch('touchEnd');
      await frame();
    }
    touching = down;
  };
  /** Drags with the finger on the glass, through the given points. */
  const drag = async (path: Point[], seconds: number, curve = ease) => {
    const all = [{ x: finger.x, y: finger.y }, ...path];
    const n = Math.round((seconds * FPS) / path.length);
    for (let s = 1; s < all.length; s++) {
      for (let i = 1; i <= n; i++) {
        const k = curve(i / n);
        finger.x = all[s - 1]!.x + (all[s]!.x - all[s - 1]!.x) * k;
        finger.y = all[s - 1]!.y + (all[s]!.y - all[s - 1]!.y) * k;
        await touch('touchMove', finger);
        await frame();
      }
    }
  };
  const at = async (loc: any, dx = 0.5, dy = 0.5): Promise<Point> => {
    const r = await loc.boundingBox();
    if (!r) throw new Error('not on screen: ' + loc);
    return { x: r.x + r.width * dx, y: r.y + r.height * dy };
  };
  const tap = async (loc: any, o: { dx?: number; dy?: number; move?: number } = {}) => {
    await move(await at(loc, o.dx, o.dy), o.move);
    await press(true);
    await press(false);
  };
  /** Scrolls a scroller (or the page) without the finger having to be drawn. */
  const scroll = async (by: number, seconds: number, frameOf: any = page, inside?: string) => {
    const read = (sel?: string) =>
      sel ? document.querySelector(sel)!.scrollTop : document.scrollingElement!.scrollTop;
    const from = await frameOf.evaluate(read, inside);
    const n = Math.round(seconds * FPS);
    for (let i = 1; i <= n; i++) {
      await frameOf.evaluate(
        ([y, sel]: [number, string?]) =>
          (sel ? document.querySelector(sel)! : document.scrollingElement!).scrollTo({
            top: y,
            behavior: 'instant',
          }),
        [from + by * ease(i / n), inside],
      );
      await frame();
    }
  };
  /** Pushes a scroller up with the finger on the glass. */
  const swipe = async (from: Point, by: number, seconds: number, inside?: string) => {
    await move(from, 0.4);
    const read = (sel?: string) =>
      (sel ? document.querySelector(sel)! : document.scrollingElement!).scrollTop;
    const top = await page.evaluate(read, inside);
    const n = Math.round(seconds * FPS);
    for (let i = 1; i <= n; i++) {
      const k = 1 - Math.pow(1 - i / n, 2.4);
      finger.up = Math.max(0, i < n * 0.6 ? finger.up - 0.25 : finger.up + 0.12);
      if (i < n * 0.6) finger.y = from.y - by * k;
      await page.evaluate(
        ([y, sel]: [number, string?]) =>
          (sel ? document.querySelector(sel)! : document.scrollingElement!).scrollTo({
            top: y,
            behavior: 'instant',
          }),
        [top + by * k, inside],
      );
      await frame();
    }
    finger.up = 1;
  };
  const type = async (text: string, per = 4) => {
    for (const c of text) {
      await page.keyboard.type(c);
      await frame();
      for (let i = 1; i < per; i++) await frame(true);
    }
  };
  /** Lets everything on the page come to its end before the camera runs. */
  const warm = async () => {
    for (const f of page.frames())
      await f
        .evaluate(() =>
          (document.getAnimations() as any[]).forEach((a) => {
            if (Number.isFinite(a.effect?.getComputedTiming().endTime)) a.finish();
          }),
        )
        .catch(() => {});
  };
  const mark = (label: string) => {
    marks[label] = +(frames.length / FPS).toFixed(3);
    console.log(name, label, marks[label]);
  };
  const hide = async () => {
    for (let i = 0; i < 12; i++) {
      finger.seen = Math.max(0, finger.seen - 1 / 12);
      finger.up = Math.min(1, finger.up + 0.1);
      await frame(true);
    }
  };
  /** `note` goes with the film: a word the stage needs, such as the address on screen. */
  const save = (note?: string) => {
    if (touching) throw new Error('the finger is still down');
    writeFileSync(`${dir}/film.json`, JSON.stringify({ fps: FPS, marks, note, frames }));
    console.log(name, picture + 1, 'pictures', (frames.length / FPS).toFixed(1), 's');
  };
  return {
    warm,
    frame,
    rest,
    move,
    press,
    drag,
    tap,
    at,
    scroll,
    swipe,
    type,
    mark,
    hide,
    save,
    finger,
  };
}
