/* global document */
// "Shape your site with a finger": a tattoo studio, Eolian Touch.
import { clamp, cutTo, ending, film, follow, glide, H, run, stage, W, words } from './stage.js';

const END = 12.1;
const CREAM = '#fff8ec';

run({
  fps: 60,
  length: 15.4,
  cues: {
    voice: { a: 0.12, b: 1.3, c: 2.95, d: 4.12, e: 5.2, f: 6.15, i: 7.45, j: 9.55 },
    sounds: [
      ['tap', 0.62],
      ['stretch', 1.25, 1.35],
      ['whoosh', 2.6],
      ['tap', 3.28],
      ['swipe', 3.5],
      ['tap', 4.12],
      ['pop', 4.55],
      ['swipe', 5.0],
      ['tick', 6.12, 0],
      ['tick', 6.36, 1],
      ['tick', 6.6, 2],
      ['tick', 6.84, 3],
      ['swipe', 7.2],
      ['tap', 7.95],
      ['whip', 8.35],
      ['boom', 8.85],
      ['whoosh', END],
      ['chord', END + 0.35],
    ],
  },
  async setup() {
    const s = stage({
      ambient: 0.16,
      lights: [
        { color: '#fff4e2', power: 9, size: [5, 26], at: [-16, 4, 7] },
        { color: '#ffd9c4', power: 7, size: [4, 22], at: [17, 2, 3] },
        { color: '#ffffff', power: 3.4, size: [22, 5], at: [0, 19, 9] },
      ],
    });
    const phone = s.phone(0x54504a);
    const edit = await film('touch');
    const live = await film('touch-live');
    const m = edit.marks;
    // film time for each moment of the reel
    const [press] = edit.taps.filter((t) => t > m.publish + 0.5);
    const rounds = edit.taps.filter((t) => t > m.corners + 0.6 && t < m.rounded);
    const cut = [
      [0, m.select + 0.05],
      [1.25, m.pull],
      [2.6, m.pulled],
      [2.85, m.button],
      [4.12, edit.taps.find((t) => t > m.button + 1)],
      [4.55, edit.taps.find((t) => t > m.paint)],
      [4.95, m.corners],
      [6.12, rounds[0]],
      [6.84, rounds.at(-1)],
      [7.15, m.rounded + 0.45],
      [7.95, press],
      [8.6, press + 0.35],
    ];
    const FLIP = 8.62;
    const eye = [
      { t: 0, fx: 128, fy: 178, far: 9.2, px: 0.47, py: 0.55, rx: -0.2, ry: 0.34, rz: -0.05 },
      {
        t: 0.9,
        over: 1.9,
        fx: 212,
        fy: 262,
        far: 16,
        px: 0.5,
        py: 0.6,
        rx: -0.1,
        ry: -0.2,
        rz: 0.02,
      },
      {
        t: 2.6,
        over: 1.1,
        fx: 150,
        fy: 470,
        far: 12,
        px: 0.5,
        py: 0.62,
        rx: 0.14,
        ry: 0.24,
        rz: -0.03,
      },
      { t: 4.2, over: 1.2, fx: 152, fy: 558, far: 10.8, px: 0.52, py: 0.58, rx: 0.05, ry: 0.3 },
      {
        t: 5.1,
        over: 1,
        fx: 186,
        fy: 600,
        far: 14.4,
        px: 0.5,
        py: 0.6,
        rx: 0.16,
        ry: -0.2,
        rz: 0.03,
      },
      {
        t: 6.9,
        over: 1,
        fx: 195,
        fy: 422,
        far: 19.5,
        px: 0.5,
        py: 0.6,
        rx: 0.04,
        ry: -0.12,
        rz: 0,
      },
      { t: 8.2, over: 0.95, ry: Math.PI * 2 + 0.3, far: 23.5, py: 0.7 },
      { t: 9.1, over: 3.2, ry: Math.PI * 2 - 0.32, rx: -0.04, far: 21.8, py: 0.72 },
    ];
    const say = words([
      { t: -0.62, until: 1.12, text: 'Headline|too small?', y: 210, cls: 'sticker', color: CREAM },
      {
        t: 1.22,
        until: 2.75,
        text: '<i>Pull</i> it.',
        y: 250,
        size: 170,
        cls: 'sticker',
        tilt: 2.5,
        color: CREAM,
      },
      { t: 2.9, until: 3.98, text: 'Button|too shy?', y: 210, cls: 'sticker', color: CREAM },
      {
        t: 4.08,
        until: 5.02,
        text: '<i>Paint</i> it.',
        y: 250,
        size: 170,
        cls: 'sticker',
        tilt: 2.5,
        color: CREAM,
      },
      { t: 5.15, until: 6.0, text: 'Too square?', y: 270, cls: 'sticker', color: CREAM },
      {
        t: 6.08,
        until: 7.3,
        text: '<i>Round</i> it.',
        y: 250,
        size: 170,
        cls: 'sticker',
        tilt: 2.5,
        color: CREAM,
      },
      {
        t: 7.4,
        until: 8.42,
        text: 'And <i>publish.</i>',
        y: 260,
        size: 134,
        cls: 'sticker',
        color: CREAM,
      },
      { t: 9.5, until: 10.1, text: 'No designer.', y: 250, size: 150, color: '#fff' },
      { t: 10.14, until: 10.72, text: 'No code.', y: 250, size: 160, color: '#fff' },
      {
        t: 10.78,
        until: END + 0.3,
        text: 'Just your|<i>finger.</i>',
        y: 170,
        size: 150,
        color: '#fff',
      },
    ]);
    const end = ending(END, {
      line: 'Websites you can<br>touch.',
      url: 'eolian.app',
      small: 'Free open beta',
    });
    document.body.style.setProperty('--sticker', '#e5482d');

    /** The backdrop: paper, and from the moment of publishing a wave of ember. */
    const paint = (t) => {
      const x = s.back;
      const g = x.createRadialGradient(W * 0.5, H * 0.55, 60, W * 0.5, H * 0.55, H * 0.75);
      g.addColorStop(0, '#fbf6ec');
      g.addColorStop(1, '#d9cfbd');
      x.fillStyle = g;
      x.fillRect(0, 0, W, H);
      const k = clamp((t - 8.55) / 0.55);
      if (k > 0) {
        const e = x.createRadialGradient(W * 0.5, H * 0.58, 60, W * 0.5, H * 0.58, H * 0.75);
        e.addColorStop(0, '#ff6a48');
        e.addColorStop(1, '#c9331b');
        x.fillStyle = e;
        x.beginPath();
        x.arc(W / 2, H * 0.6, glide(k) * 1500, 0, 7);
        x.fill();
      }
      s.backDone();
    };
    const pose = (t) => {
      const c = follow(eye, t);
      const sway = Math.min(1, t);
      phone.pose({
        rx: c.rx + Math.sin(t * 0.9) * 0.012 * sway,
        ry: c.ry + Math.sin(t * 0.7 + 1) * 0.018,
        rz: c.rz,
      });
      s.look(phone.spot(c.fx, c.fy), c.far, c.px, c.py);
    };
    return {
      stage: s,
      async draw(t) {
        paint(t);
        const isLive = t >= FLIP;
        if (isLive) {
          const f = await live.at(clamp((t - FLIP - 0.18) * 1.05, 0, live.length));
          phone.show(`live${f.img.src}`, f.img, { top: '#12110f', ink: '#ece5d8' });
          phone.point({ ...f, seen: 0 });
        } else {
          const f = await edit.at(cutTo(cut, t));
          phone.show(f.img.src, f.img, { top: '#f2f3f8', ink: '#0e1424' });
          phone.point({ ...f, seen: t > 8.15 ? 0 : f.seen }, edit.taps);
        }
        phone.shadow.material.opacity = 0.5;
        pose(t);
      },
      overlay(t) {
        say(t);
        end(t);
      },
      probe: () => [phone.spot(0, 0), phone.spot(390, 844), phone.spot(390, 0)].map(s.project),
    };
  },
});
