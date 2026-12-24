/* global document */
// "Booked at 23:47": a barbershop, Eolian Slot. The night runs past behind the phone.
import {
  clamp,
  cutTo,
  ending,
  film,
  follow,
  glide,
  H,
  lerp,
  run,
  stage,
  W,
  words,
} from './stage.js';

const END = 15.3;
const DAWN = 9.95; // the night starts to run
const LONG = 1.6;

const mix = (a, b, k) => {
  const c = (h, i) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(lerp(c(a, i), c(b, i), k))).join(',')})`;
};
/** The same "random" numbers on every page that draws frames. */
function dice(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

run({
  fps: 60,
  length: 18.4,
  cues: {
    voice: { a: 0.12, b: 1.8, c: 3.3, d: 4.55, e: 5.7, f: 7.65, g: 11.5, h: 12.6, i: 15.55 },
    sounds: [
      ['night', 0, 10.4],
      ['key', 0.55],
      ['key', 1.05],
      ['whoosh', 1.35],
      ['whoosh', 3.05],
      ['swipe', 4.0],
      ['tap', 4.95],
      ['tick', 4.97, 0],
      ['tap', 6.05],
      ['tick', 6.07, 2],
      ...Array.from({ length: 9 }, (_, i) => ['key', 6.62 + i * 0.05]),
      ['tap', 7.3],
      ['pop', 7.6],
      ['tap', 8.32],
      ['tap', 9.05],
      ['chime', 9.12],
      ['whip', DAWN - 0.05],
      ['roll', DAWN + 0.1, 1.4],
      ['boom', DAWN + 1.45],
      ['birds', 11.6],
      ['tap', 12.72],
      ['chime', 13.0],
      ['whoosh', END],
      ['warm', END + 0.35],
    ],
  },
  async setup() {
    const s = stage({
      ambient: 0.1,
      lights: [
        { color: '#8fb0ff', power: 9, size: [4, 26], at: [-16, 5, 6] },
        { color: '#ffb066', power: 8, size: [4, 20], at: [17, -2, 3] },
        { color: '#dfe6ff', power: 2.4, size: [20, 4], at: [0, 19, 8] },
      ],
    });
    const phone = s.phone(0x4a4d58);
    const [site, mail, owner] = await Promise.all(
      ['night-site', 'night-mail', 'night-owner'].map(film),
    );
    const m = site.marks;
    const cut = [
      [0, 0],
      [4.0, 3.2],
      [4.05, m.choose + 0.3],
      [4.95, site.taps.find((t) => t > m.choose + 0.6)],
      [5.55, m.time],
      [6.05, site.taps.find((t) => t > m.time)],
      [6.35, m.details + 0.35],
      [7.3, site.taps.at(-1)],
      [7.6, site.taps.at(-1) + 0.35],
    ];
    const cutMail = [
      [7.6, 0.1],
      [8.32, mail.taps[0]],
      [8.5, mail.marks.page],
      [9.05, mail.taps[1]],
      [9.12, mail.marks.booked],
      [10.1, mail.length],
    ];
    const SWAP = DAWN + 0.62; // the back of the phone faces us
    const cutOwner = [
      [SWAP, 0],
      [12.0, 0.95],
      [12.72, owner.taps[0]],
      [12.9, owner.marks.desk],
      [14.4, owner.length],
    ];
    const turn = Math.PI * 2;
    const eye = [
      { t: 0, fx: 195, fy: 60, far: 21, px: 0.5, py: 0.68, rx: -0.5, ry: 0.16, rz: 0.02 },
      { t: 0.1, over: 2.2, rx: -0.3, ry: 0.05, far: 19.5 },
      {
        t: 1.35,
        over: 1.0,
        fx: 180,
        fy: 205,
        far: 11,
        px: 0.5,
        py: 0.6,
        rx: -0.12,
        ry: 0.36,
        rz: -0.05,
      },
      {
        t: 2.95,
        over: 0.95,
        fx: 195,
        fy: 400,
        far: 19.4,
        px: 0.5,
        py: 0.6,
        rx: 0.02,
        ry: -0.22,
        rz: 0.02,
      },
      {
        t: 4.0,
        over: 1.0,
        fx: 175,
        fy: 235,
        far: 11.4,
        px: 0.5,
        py: 0.58,
        rx: 0.08,
        ry: 0.24,
        rz: -0.03,
      },
      {
        t: 5.2,
        over: 0.9,
        fx: 205,
        fy: 455,
        far: 11.4,
        px: 0.5,
        py: 0.6,
        rx: 0.12,
        ry: -0.2,
        rz: 0.03,
      },
      {
        t: 6.2,
        over: 1.0,
        fx: 195,
        fy: 470,
        far: 15.5,
        px: 0.5,
        py: 0.62,
        rx: 0.12,
        ry: 0.18,
        rz: 0,
      },
      { t: 7.45, over: 0.9, fx: 195, fy: 380, far: 16.4, px: 0.5, py: 0.6, rx: 0.02, ry: -0.16 },
      { t: 8.6, over: 0.8, fx: 195, fy: 230, far: 13.2, py: 0.55, ry: 0.14 },
      {
        t: DAWN - 0.1,
        over: 1.15,
        fx: 195,
        fy: 422,
        far: 26,
        px: 0.5,
        py: 0.72,
        rx: 0,
        ry: turn + 0.2,
      },
      { t: 11.9, over: 1.0, fx: 195, fy: 300, far: 17.5, py: 0.6, ry: turn - 0.16 },
      { t: 12.75, over: 1.1, fx: 190, fy: 440, far: 12.6, py: 0.6, ry: turn + 0.2, rx: 0.06 },
      { t: 14.1, over: 1.4, far: 15.5, ry: turn - 0.1, rx: 0 },
    ];
    const DARK = '#1c1003';
    const say = words([
      {
        t: 1.78,
        until: 3.05,
        text: 'The barbershop|is <i>closed.</i>',
        y: 200,
        cls: 'sticker',
        color: DARK,
        size: 118,
      },
      {
        t: 3.25,
        until: 4.3,
        text: 'The website|<i>isn’t.</i>',
        y: 190,
        cls: 'sticker',
        tilt: 2.5,
        color: DARK,
        size: 124,
      },
      {
        t: 4.5,
        until: 5.5,
        text: 'Pick a <i>cut.</i>',
        y: 250,
        cls: 'sticker',
        color: DARK,
        size: 146,
      },
      {
        t: 5.65,
        until: 6.75,
        text: 'Pick a <i>time.</i>',
        y: 250,
        cls: 'sticker',
        tilt: 2.5,
        color: DARK,
        size: 140,
      },
      {
        t: 7.62,
        until: 8.55,
        text: 'Confirm|by <i>email.</i>',
        y: 200,
        cls: 'sticker',
        color: DARK,
        size: 128,
      },
      {
        t: 8.75,
        until: 9.9,
        text: 'The chair|is <i>yours.</i>',
        y: 200,
        cls: 'sticker',
        tilt: 2.5,
        color: DARK,
        size: 128,
      },
      {
        t: 12.6,
        until: 13.55,
        text: 'The barber|wakes up.',
        y: 200,
        cls: 'sticker',
        color: DARK,
        size: 124,
      },
      {
        t: 13.65,
        until: END + 0.3,
        text: 'Already <i>booked.</i>',
        y: 250,
        cls: 'sticker',
        tilt: 2.5,
        color: DARK,
        size: 126,
      },
    ]);
    const end = ending(END, {
      line: 'Your website works<br>the night shift.',
      url: 'eolian.app',
      small: 'Free open beta',
    });
    document.body.style.setProperty('--sticker', '#ffb45c');

    // the town behind the phone
    const rnd = dice(11);
    const stars = Array.from({ length: 190 }, () => ({
      a: rnd() * 7,
      r: 200 + rnd() * 1900,
      s: 0.8 + rnd() * 2.2,
      w: rnd() * 7,
    }));
    const rows = [0, 1].map((row) => {
      const houses = [];
      for (let x = -160; x < W + 160;) {
        const wide = 110 + rnd() * 150;
        const tall = (row ? 230 : 420) + rnd() * (row ? 200 : 330);
        const lit = [];
        for (let i = 26; i < wide - 40; i += 44)
          for (let j = 40; j < tall - 40; j += 62) if (rnd() < 0.34) lit.push([i, j, rnd()]);
        houses.push({ x, wide, tall, lit, roof: rnd() });
        x += wide + 4;
      }
      return houses;
    });
    const spill = (x, cx, cy, r, color) => {
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g;
      x.fillRect(0, 0, W, H);
    };
    const paint = (t, shift) => {
      const x = s.back;
      const k = glide((t - DAWN) / LONG);
      const g = x.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, mix('#060918', '#5b9bd8', k));
      g.addColorStop(0.5, mix('#131c46', '#f3b893', clamp(k * 1.15)));
      g.addColorStop(0.85, mix('#3a2a63', '#ffe0a6', clamp(k * 1.3)));
      x.fillStyle = g;
      x.fillRect(0, 0, W, H);
      // stars run round the pole star and fade; on a running night they draw trails
      const spin = t * 0.008 + k * 1.5;
      const trail = Math.sin(clamp((t - DAWN) / LONG) * Math.PI) * 0.16;
      for (const q of stars) {
        const o = (0.55 + 0.4 * Math.sin(q.w + t * 2.2)) * (1 - clamp(k * 1.5));
        if (o <= 0) continue;
        const a = q.a + spin;
        x.globalAlpha = o;
        x.strokeStyle = x.fillStyle = '#e8eeff';
        x.lineWidth = q.s * 1.5;
        x.beginPath();
        if (trail > 0.004) {
          x.arc(W * 0.7, 160, q.r, a - trail, a);
          x.stroke();
        } else {
          x.arc(W * 0.7 + Math.cos(a) * q.r, 160 + Math.sin(a) * q.r, q.s, 0, 7);
          x.fill();
        }
      }
      x.globalAlpha = 1;
      // the moon goes down, the sun comes up
      const mx = 900 + k * 420 + shift * 0.2;
      const my = 820 + k * k * 900;
      if (k < 0.99) {
        spill(x, mx, my, 420, `rgba(150,175,255,${0.3 * (1 - k)})`);
        x.fillStyle = '#f4efdf';
        x.beginPath();
        x.arc(mx, my, 66, 0, 7);
        x.fill();
      }
      if (k > 0.2) {
        const rise = clamp((k - 0.2) / 0.8);
        const [sx, sy] = [235 + shift * 0.2, lerp(1750, 940, rise) - (t - DAWN) * 5];
        spill(x, sx, sy, 1100, `rgba(255,214,130,${0.75 * rise})`);
        x.save();
        x.shadowColor = '#ffd27a';
        x.shadowBlur = 90;
        x.fillStyle = '#fff1bf';
        x.beginPath();
        x.arc(sx, sy, 92, 0, 7);
        x.fill();
        x.restore();
      }
      rows.forEach((houses, row) => {
        const color = row ? mix('#070917', '#6b4a63', k) : mix('#0e1330', '#c08a8c', k);
        for (const h of houses) {
          const left = h.x + shift * (row ? 0.75 : 0.45);
          const top = H - h.tall;
          x.fillStyle = color;
          x.fillRect(left, top, h.wide, h.tall);
          if (h.roof > 0.6) x.fillRect(left + h.wide * 0.3, top - 46, 20, 48);
          for (const [i, j, off] of h.lit) {
            const on = 1 - clamp((k - off * 0.6) * 6);
            if (on <= 0) continue;
            x.globalAlpha = on * (row ? 0.95 : 0.6);
            x.fillStyle = off > 0.75 ? '#ffe2ae' : '#ffb75e';
            x.fillRect(left + i, top + j, 20, 30);
          }
          x.globalAlpha = 1;
        }
      });
      // a quiet edge, so that words and phone stand out
      x.fillStyle = `rgba(4,6,18,${0.22 * (1 - k)})`;
      x.fillRect(0, 0, W, H);

      // the clock
      const big =
        t < 5
          ? 1 - glide((t - 1.3) / 0.6)
          : glide((t - DAWN - 0.4) / 0.4) * (1 - glide((t - 12.15) / 0.45));
      if (big > 0.002) {
        const run = glide((t - DAWN - 0.1) / (LONG - 0.15));
        const minutes = (23 * 60 + 47 + run * 493) % 1440;
        const two = (n) => String(Math.floor(n)).padStart(2, '0');
        const blink = t > 11.6 || t < 5 ? Math.floor(t * 2) % 2 === 0 : true;
        const y = lerp(130, 420, big);
        x.save();
        x.globalAlpha = big;
        x.font = '600 372px Geist';
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        x.shadowColor = mix('#ffa347', '#ffffff', k);
        x.shadowBlur = 70 * (1 - k * 0.6);
        x.fillStyle = mix('#ffd9a3', '#ffffff', k);
        const digits = `${two(minutes / 60)}:${two(minutes % 60)}`;
        [...digits].forEach((d, i) => {
          if (d === ':' && !blink) return;
          x.fillText(d, W / 2 + [-342, -132, 0, 132, 342][i] * 1.02, y - (d === ':' ? 26 : 0));
        });
        x.restore();
      }
      s.backDone();
      s.scene.environmentIntensity = lerp(0.85, 1.7, k);
      return k;
    };
    return {
      stage: s,
      async draw(t) {
        const c = follow(eye, t);
        const k = paint(t, Math.sin(c.ry) * -110);
        let f, look, taps;
        if (t < 7.6) {
          f = await site.at(cutTo(cut, t));
          look = { top: '#0f1220', ink: '#f4ead8', time: '23:47' };
          taps = site.taps;
          if (t < 4) f.seen = 0;
        } else if (t < SWAP) {
          f = await mail.at(cutTo(cutMail, t));
          look = {
            top: t < 8.5 ? '#0f1524' : '#f5f4ee',
            ink: t < 8.5 ? '#fff' : '#0e1424',
            time: '23:49',
          };
          taps = mail.taps;
          if (t > 9.5) f.seen *= 1 - clamp((t - 9.5) * 4);
        } else {
          f = await owner.at(cutTo(cutOwner, t));
          look = {
            top: t < 12.9 ? '#0f1524' : '#ffffff',
            ink: t < 12.9 ? '#fff' : '#0e1424',
            time: '8:00',
          };
          taps = owner.taps;
          if (t > 13.3) f.seen *= 1 - clamp((t - 13.3) * 4);
        }
        phone.show(f.img.src, f.img, look);
        phone.point(f, taps);
        phone.glow.material.opacity = 0.85 * (1 - k);
        phone.shadow.material.opacity = 0.5;
        const lift = 1 - glide((t + 0.35) / 1.1);
        phone.pose({
          rx: c.rx + Math.sin(t * 0.9) * 0.012,
          ry: c.ry + Math.sin(t * 0.7 + 1) * 0.018,
          rz: c.rz,
        });
        s.look(phone.spot(c.fx, c.fy), c.far, c.px, c.py + lift * 0.3);
      },
      overlay(t) {
        say(t);
        end(t);
      },
      probe: () => [phone.spot(0, 0), phone.spot(390, 844), phone.spot(390, 0)].map(s.project),
    };
  },
});
