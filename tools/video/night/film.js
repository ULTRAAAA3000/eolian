/* eslint-disable no-undef -- a script for a bare page, after ../main/stage.js */
// "The light stays on": boat trips to a lighthouse take bookings while their owner sleeps.
// 96 beats a minute; the lens of the lighthouse flashes every two bars, cuts fall on bars of 2.5 s.
const SECTIONS = {
  open: [0, 5],
  name: [5, 7],
  agent: [7, 12],
  lang: [12, 16],
  sleep: [16, 19],
  guest: [19, 27],
  seat: [27, 30],
  morning: [30, 35],
  storm: [35, 39],
  end: [39, 47],
};
const VOICE = {
  open1: 1.4,
  open2: 5.0,
  open3: 8.9,
  name: 13.9,
  setup1: 19.3,
  setup2: 26.0,
  lang1: 30.9,
  lang2: 34.8,
  sleep1: 40.7,
  sleep2: 44.6,
  guest1: 48.3,
  guest2: 53.4,
  guest3: 60.6,
  guest4: 64.9,
  seat1: 68.0,
  seat2: 71.2,
  morning1: 76.3,
  morning2: 80.0,
  storm1: 88.0,
  storm2: 92.5,
  end1: 98.8,
  end2: 102.9,
  end3: 110.2,
};
const LENGTH = 117.5;
const NIGHT = [9, 15, 32];
const DUSK = [236, 227, 226];
startAir(
  [
    [0, NIGHT],
    [16.9, NIGHT],
    [17.7, DUSK],
    [39.6, DUSK],
    [40.2, NIGHT],
    [79.0, NIGHT],
    [80.0, [222, 230, 238]],
    [96.8, [222, 230, 238]],
    [97.5, NIGHT],
  ],
  [
    [16.7, 1.6],
    [29.5, 1.5],
    [86.8, 1.5],
    [96.6, 1.4],
  ],
);
const SITE = 'skerry-light.eolian.fyi';
const B = window.BOXES;
const C = window.CROPS;
const two = (i) => String(i).padStart(2, '0');
/** Shows one of several pictures lying on each other: the last whose time has come. */
const flip = (list, t) => {
  let on = -1;
  list.forEach(([at], i) => (on = t >= at ? i : on));
  list.forEach(([, e], i) => show(e, i === on));
};
const shade = (n, css) => {
  const e = el('', n);
  Object.assign(e.style, { width: '1920px', height: '1080px', background: css });
  return e;
};
const LEFT = 'linear-gradient(90deg,rgba(6,11,26,.86),rgba(6,11,26,.6) 34%,rgba(6,11,26,0) 66%)';

// ================================================================ the island
const LAMP = [0.7456, 0.272];
const SEA = 0.72;
/** The island as a living picture: looks dissolve, the water moves, the beams turn.
 *  at(t, {look: weight}, beams, view): a later look lies over the earlier ones. */
function island(n, looks) {
  const c = el('', n, null, 'canvas');
  const W = (c.width = 2560);
  const H = (c.height = 1440);
  Object.assign(c.style, { width: '1920px', height: '1080px' });
  const src = Object.fromEntries(looks.map((l) => [l, img(`wide-${l}.jpg`, n)]));
  Object.values(src).forEach((e) => show(e, false));
  const mix = document.createElement('canvas');
  mix.width = W;
  mix.height = H;
  const rays = document.createElement('canvas');
  rays.width = W / 4;
  rays.height = H / 4;
  const g = c.getContext('2d');
  const m = mix.getContext('2d');
  const r = rays.getContext('2d');
  c.at = (t, weight, light, v = {}) => {
    for (const l of looks) {
      const k = weight[l] ?? 0;
      if (k <= 0) continue;
      m.globalAlpha = Math.min(1, k);
      m.drawImage(src[l], 0, 0, W, H);
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.drawImage(mix, 0, 0);
    // the swell: each row of the water looks a little up and to the side, more so near us
    const top = Math.round(H * SEA);
    for (let y = top; y < H; y += 2) {
      const d = (y - top) / (H - top);
      const a = Math.pow(d, 0.8);
      const p = 15 / (0.12 + d);
      const dx = a * (7 * Math.sin(p + t * 1.5) + 4 * Math.sin(p * 2.3 - t * 1.1));
      const dy = a * 7 * Math.sin(p * 1.7 + t * 1.9);
      g.drawImage(mix, 0, clamp(y + dy, top, H - 3), W, 2, dx - a * 12, y, W + a * 24, 2);
    }
    if (light > 0.01) {
      // four beams on a turning lens, seen from the water: thin far away, wide as they pass
      const w = rays.width;
      const h = rays.height;
      r.globalCompositeOperation = 'source-over';
      r.clearRect(0, 0, w, h);
      r.globalCompositeOperation = 'lighter';
      const x0 = LAMP[0] * w;
      const y0 = LAMP[1] * h;
      let flash = 0;
      for (let b = 0; b < 4; b++) {
        const q = ((t - 2.5) / 20 + b / 4) * Math.PI * 2;
        const near = Math.cos(q);
        const side = Math.sin(q);
        const off = Math.atan2(side, near);
        flash += Math.exp(-Math.pow(off / 0.13, 2));
        let last = null;
        for (let i = 0; i <= 26; i++) {
          const s = Math.pow(i / 26, 1.5) * 2.6;
          const depth = 1 - s * near * 0.55;
          if (depth < 0.1) break;
          const x = x0 + (s * side * w * 0.62) / depth;
          const y = y0 - h * 0.36 * (1 / depth - 1) * 0.75;
          const k = ((1.6 + s * 13) / depth) * (w / 640);
          if (last) {
            const dx = x - last[0];
            const dy = y - last[1];
            const len = Math.hypot(dx, dy) || 1;
            const nx = -dy / len;
            const ny = dx / len;
            const fade = 0.34 * Math.pow(1 - i / 27, 1.3) * (0.55 + 0.45 * near);
            for (const [f, o] of [
              [1, 0.45],
              [0.5, 0.55],
            ]) {
              r.fillStyle = `rgba(255,238,205,${fade * o})`;
              r.beginPath();
              r.moveTo(last[0] + nx * last[2] * f, last[1] + ny * last[2] * f);
              r.lineTo(x + nx * k * f, y + ny * k * f);
              r.lineTo(x - nx * k * f, y - ny * k * f);
              r.lineTo(last[0] - nx * last[2] * f, last[1] - ny * last[2] * f);
              r.fill();
            }
          }
          last = [x, y, k];
        }
      }
      const glow = (R, o) => {
        const e = r.createRadialGradient(x0, y0, 0, x0, y0, R);
        e.addColorStop(0, `rgba(255,244,220,${o})`);
        e.addColorStop(0.18, `rgba(255,232,190,${o * 0.4})`);
        e.addColorStop(1, 'rgba(255,226,180,0)');
        r.fillStyle = e;
        r.fillRect(0, 0, w, h);
      };
      glow(h * 0.16, 0.5);
      glow(h * (0.2 + 0.75 * flash), Math.min(1, 0.95 * flash));
      g.globalCompositeOperation = 'screen';
      g.globalAlpha = light;
      g.filter = 'blur(9px)';
      g.drawImage(rays, 0, 0, W, H);
      g.filter = 'none';
    }
    const { s = 1.02, x = 0, y = 0, o = 1, blur = 0 } = v;
    c.style.transformOrigin = '74% 45%';
    c.style.transform = `translate(${x}px,${y}px) scale(${s})`;
    c.style.filter = blur > 0.05 ? `blur(${blur}px)` : 'none';
    op(c, o);
  };
  return c;
}
/** The same place far out of focus, behind the screens. */
function afar(n, look) {
  const e = img(`blur-${look}.jpg`, n, 1920);
  e.at = (t, o, s = 1.12) => {
    e.style.transformOrigin = '70% 40%';
    e.style.transform = `translate(${Math.sin(t * 0.5) * 8}px,${Math.sin(t * 0.7) * 5}px) scale(${s})`;
    op(e, o);
  };
  return e;
}
/** The air around the lens lights up as a panel turns to us, every 5 s. */
function halo(n) {
  const e = shade(
    n,
    'radial-gradient(circle at 78% 52%,rgba(255,226,186,.62),rgba(255,206,150,.26) 24%,rgba(255,190,130,.09) 46%,rgba(255,180,120,0) 74%)',
  );
  e.style.mixBlendMode = 'screen';
  e.at = (t, o) => op(e, o * Math.exp(-Math.pow(((((t % 5) + 5) % 5) - 2.5) / 0.62, 2)));
  return e;
}
/** The flash of the lamp over the whole picture. */
const glare = (n) => {
  const e = shade(n, 'none');
  e.style.zIndex = 30;
  // it opens from the lamp at (x, y) and closes back into it
  e.at = (k, x = 70, y = 45) => {
    show(e, k > 0.001);
    e.style.background = `radial-gradient(circle at ${x}% ${y}%,#fff8ea ${(k * 150 - 50).toFixed(2)}%,rgba(255,240,212,${clamp(k * 1.5).toFixed(3)}) ${(k * 130 - 14).toFixed(2)}%,rgba(255,224,176,0) ${(k * 190).toFixed(2)}%)`;
  };
  return e;
};

// ================================================================ 1. the lens
let lens1;
scene(0, 12.5, (n) => {
  lens1 = img(`loop/${String(window.LOOP[0]).padStart(4, '0')}.jpg`, n, 1920);
  const dark = shade(n, LEFT);
  const air1 = halo(n);
  const a = title(n, 'At night,<br>everyone <i>goes home</i>.', 112, { cls: 'w8' });
  const b = title(n, 'One light<br>keeps <i>working</i>.', 120, { cls: 'w8' });
  const c = title(n, 'Your website<br>can do <i>that too</i>.', 116, { cls: 'w8' });
  const w = glare(n);
  fx(2.0, 'whoosh', 0.5);
  fx(7.0, 'whoosh', 0.5);
  fx(12.0, 'whoosh', 0.9);
  return (t) => {
    lens1.style.transformOrigin = '70% 45%';
    lens1.style.transform = `scale(${1.02 + 0.2 * seg(t, 0, 12.8, (v) => v * v * 0.6 + v * 0.4)})`;
    op(lens1, seg(t, 0, 1.4, soft));
    op(dark, 0.75 * seg(t, 0.8, 1.8, soft) * (1 - seg(t, 11.9, 12.5, soft)));
    air1.at(t, 1);
    a.at(t, 1.2, 4.3, { x: 130, y: 400 });
    b.at(t, 4.9, 8.1, { x: 130, y: 400 });
    c.at(t, 8.7, 11.9, { x: 130, y: 400 });
    w.at(seg(t, 11.8, 12.5, (v) => v * v));
  };
});

// ================================================================ 2. the name
scene(
  12.5,
  17.8,
  (n) => {
    const bg = shade(n, '#090f20');
    const m = mark(n, 250);
    const w = title(n, '<span style="font-family:Instr;letter-spacing:-.02em">Eolian</span>', 176);
    const s = title(n, 'A website that works <i>all night</i>.', 60);
    const f = glare(n);
    fx(12.6, 'live', 0.7);
    return (t) => {
      op(bg, 1 - seg(t, 16.9, 17.3, soft));
      f.at(1 - seg(t, 12.5, 13.4, soft), 50, 40);
      m.at(t, 12.6);
      const q = seg(t, 16.7, 17.2, inn);
      put(m, {
        x: 960,
        y: 330 - q * 60,
        s: 1 + 0.02 * (t - 12.5) + q * 0.1,
        fx: 125,
        fy: 125,
        o: 1 - q,
      });
      w.at(t, 13.2, 16.7, { x: 960, y: 480, c: 1 });
      s.at(t, 14.2, 16.8, { x: 960, y: 712, c: 1 });
    };
  },
  'dark',
);

// ================================================================ 3. the agent sets the booking up
const ASK =
  'Trips to the lighthouse, six seats on the boat. Every evening at five, seven and nine. People book on the website.';
scene(17.1, 30.6, (n) => {
  const w = win(n, SITE);
  w.page('home-en.jpg');
  const ask = el('', n);
  Object.assign(ask.style, { width: '1180px', height: '226px' });
  shadow(ask, 1180, 226);
  const text = el('ask', ask);
  const set = card(n, 'services.jpg', ...C.services, { r: 18 });
  const sw = card(n, 'switch-off.jpg', ...C['switch-off'], { r: 18 });
  const swOn = img('switch-on.jpg', sw.face, ...C['switch-on']);
  swOn.className = 'abs';
  const chip = el('', n);
  const chips = ['chip-off', 'chip-on'].map((c) => img(`${c}.jpg`, chip, ...C[c]));
  chips.forEach((c) => {
    c.className = 'abs';
    c.style.borderRadius = '99px';
  });
  const a = title(n, 'Tell your agent<br><i>how your day works</i>.', 84);
  const b = title(n, 'You <i>switch it on</i>.', 104);
  const hand = pointer(n);
  fx(17.4, 'whoosh', 0.8);
  for (let i = 0; i < 26; i++) fx(20.0 + i * 0.1, 'key', 0.5);
  fx(23.1, 'whoosh', 0.7);
  fx(25.6, 'paper');
  fx(27.5, 'click');
  fx(27.62, 'live');
  return (t) => {
    w.set('home-en.jpg');
    put(
      w,
      K(t, [
        [17.2, { x: 960, y: 1700, fx: 640, fy: 422, s: 1.05, rx: 28, ry: 0, o: 1 }],
        [18.4, { y: 560, rx: 3, s: 1.16 }, out],
        [19.2, { s: 1.18 }, soft],
        [20.2, { x: 1430, y: 560, s: 0.92, ry: -17, rx: 3 }, io],
        [22.9, { ry: -14 }, soft],
        [23.8, { x: 2350, ry: -46, o: 0 }, inn],
      ]),
    );
    a.at(t, 19.3, 22.9, { x: 120, y: 250 });
    const typed = ASK.slice(0, Math.floor(ASK.length * clamp((t - 20.0) / 2.6)));
    if (text.textContent !== typed) text.textContent = typed;
    const p = seg(t, 19.5, 20.3, out);
    const q = seg(t, 23.0, 23.7, inn);
    put(ask, {
      x: 120 + 590 - (1 - p) * 300,
      y: 690 - q * 760,
      z: 60,
      s: 1 - q * 0.2,
      ry: (1 - p) * 30,
      fx: 590,
      fy: 113,
      o: clamp(p * 2) * (1 - q),
    });
    // what the agent wrote down, in the owner's own settings
    const f = seg(t, 23.1, 24.1, out);
    const g = seg(t, 25.4, 26.3, io);
    const z = seg(t, 29.5, 30.3, inn);
    put(set, {
      x: lerp(960, 600, g) - z * 1500,
      y: 545 + (1 - f) * 900,
      s: lerp(1.92, 1.38, g) + 0.02 * (t - 24),
      rx: (1 - f) * 30,
      ry: g * 13 + z * 20,
      fx: C.services[0] / 2,
      fy: C.services[1] / 2,
      o: 1,
    });
    set.style.filter = `brightness(${1 - 0.06 * g})`;
    const h = seg(t, 25.6, 26.5, out);
    put(sw, {
      x: 1400 + (1 - h) * 900 + z * 1200,
      y: 650,
      z: 80,
      s: 2.05,
      ry: -9 - (1 - h) * 30,
      fx: C['switch-off'][0] / 2,
      fy: C['switch-off'][1] / 2,
      o: clamp(h * 2),
    });
    op(swOn, seg(t, 27.55, 27.7));
    b.at(t, 25.7, 29.5, { x: 960, y: 92, c: 1 });
    const on = t >= 27.6;
    show(chips[0], !on);
    show(chips[1], on);
    const c = clamp(h * 1.2 - 0.2);
    put(chip, {
      x: 1400 + z * 1200,
      y: 372,
      z: 90,
      s: 2.7 * (1 + 0.16 * Math.sin(clamp((t - 27.6) / 0.45) * Math.PI)) * (0.7 + 0.3 * c),
      fx: 55,
      fy: 12,
      o: c,
    });
    hand(
      t,
      [
        [26.3, { x: 1150, y: 1000, o: 0 }],
        [26.5, { o: 1 }],
        [27.35, { x: 1238, y: 668 }],
        [28.1, {}],
        [28.7, { x: 1330, y: 1010, o: 0 }],
      ],
      [27.5],
      1.15,
    );
  };
});

// ================================================================ 4. two languages
scene(29.8, 40.3, (n) => {
  const w = win(n, SITE);
  w.page('home-en.jpg');
  const cs = el('abs', w.view);
  Object.assign(cs.style, { width: '1280px', height: '800px', overflow: 'hidden', zIndex: 5 });
  img('home-cs.jpg', cs, 1280);
  const beam = el('abs', w.view);
  Object.assign(beam.style, {
    width: '420px',
    height: '900px',
    zIndex: 6,
    background:
      'linear-gradient(90deg,rgba(255,240,205,0),rgba(255,240,205,.85) 48%,#fffaf0 50%,rgba(255,240,205,.85) 52%,rgba(255,240,205,0))',
    mixBlendMode: 'screen',
  });
  const cur = pointer(w.view);
  const second = win(n, SITE + '/cs');
  second.page('home-cs.jpg');
  const a = title(n, 'One website. <i>Two languages.</i>', 92);
  const L = B['home.lang'];
  const T = 32.3;
  fx(30.0, 'whoosh', 0.8);
  fx(T, 'click');
  fx(T + 0.1, 'whoosh', 0.9);
  fx(34.7, 'whoosh', 0.7);
  return (t) => {
    w.set('home-en.jpg');
    const k = seg(t, T + 0.1, T + 1.15, io);
    const x = lerp(1500, -220, k);
    cs.style.clipPath = `polygon(${x + 60}px 0,1280px 0,1280px 800px,${x - 60}px 800px)`;
    show(cs, k > 0);
    w.addr.textContent = k > 0.3 && t < 34.5 ? SITE + '/cs' : SITE;
    beam.style.transform = `translate(${x - 210}px,-50px) rotate(8.5deg)`;
    op(beam, Math.sin(clamp(k) * Math.PI) > 0.01 ? Math.min(1, 6 * k * (1 - k)) : 0);
    // the two side by side: the left one turns back into English as the beam returns
    const s = seg(t, 34.5, 35.6, io);
    if (t > 34.5) show(cs, false);
    const z = seg(t, 39.4, 40.2, inn);
    put(w, {
      x: K(t, [
        [30.0, { v: 960 }],
        [34.5, { v: 960 }],
        [35.6, { v: 520 }],
      ]).v,
      y:
        K(t, [
          [29.9, { v: 1700 }],
          [31.1, { v: 550 }, out],
          [34.5, { v: 550 }],
          [35.6, { v: 660 }],
        ]).v +
        z * 1000,
      s: K(t, [
        [29.9, { v: 1.2 }],
        [31.1, { v: 1.2 }, out],
        [32.0, { v: 1.42 }],
        [32.5, { v: 1.42 }],
        [33.6, { v: 1.22 }],
        [34.5, { v: 1.22 }],
        [35.6, { v: 0.66 }],
        [39.4, { v: 0.69 }, soft],
      ]).v,
      rx: 24 * (1 - seg(t, 29.9, 31.1, out)) + 2,
      ry: 12 * s,
      fx: K(t, [
        [31.1, { v: 640 }],
        [32.0, { v: 820 }],
        [32.5, { v: 820 }],
        [33.6, { v: 640 }],
      ]).v,
      fy: K(t, [
        [31.1, { v: 422 }],
        [32.0, { v: 330 }],
        [32.5, { v: 330 }],
        [33.6, { v: 422 }],
      ]).v,
      o: 1,
    });
    put(second, {
      x: lerp(960, 1400, s),
      y: lerp(550, 660, s) + z * 1000,
      z: 1,
      s: lerp(1.22, 0.66, s) + 0.03 * seg(t, 35.6, 39.4, soft),
      ry: -12 * s,
      rx: 2,
      fx: 640,
      fy: 422,
      o: t > 34.5 ? 1 : 0,
    });
    a.at(t, 35.0, 39.3, { x: 960, y: 130, c: 1 });
    cur(
      t,
      [
        [30.9, { x: 760, y: 560, o: 0 }],
        [31.1, { o: 1 }],
        [32.15, { x: L[0] + 70, y: L[1] + 20 }],
        [32.9, {}],
        [33.2, { o: 0 }],
      ],
      [T],
      0.8,
    );
  };
});

// ================================================================ 5. good night
scene(39.6, 48.4, (n) => {
  const sea = island(n, ['dusk', 'night', 'asleep']);
  const dark = shade(n, LEFT);
  const a = title(n, 'The day <i>is over</i>.', 112, { cls: 'w8' });
  const b = title(n, 'You sleep.<br>Your website <i>doesn’t</i>.', 100, { cls: 'w8' });
  const clock = el('clock', n);
  fx(43.9, 'tick', 1);
  return (t) => {
    sea.at(
      t,
      { dusk: 1, night: seg(t, 40.6, 43.6, soft), asleep: seg(t, 43.8, 44.3, soft) },
      0.12 + 0.88 * seg(t, 41, 43.6, soft),
      {
        s: 1.02 + 0.09 * seg(t, 39.6, 48.4, (v) => v),
        o: seg(t, 39.6, 40.4, soft),
        blur: 14 * seg(t, 47.2, 48.0, soft),
      },
    );
    op(dark, 0.5 * seg(t, 40, 41, soft));
    const min = Math.round(lerp(18 * 60 + 30, 23 * 60 + 48, seg(t, 40.4, 46.4, soft)));
    clock.textContent = `${two(Math.floor(min / 60))}:${two(min % 60)}`;
    put(clock, {
      x: 124,
      y: 210,
      o: seg(t, 40.3, 41, soft) * (1 - seg(t, 47.0, 47.6, soft)),
    });
    a.at(t, 40.6, 43.6, { x: 130, y: 440 });
    b.at(t, 44.1, 47.0, { x: 130, y: 440 });
  };
});

// ================================================================ 6. a guest who is awake
scene(47.3, 68.2, (n) => {
  const far = afar(n, 'asleep');
  const dark = shade(n, 'linear-gradient(90deg,rgba(6,11,26,.6),rgba(6,11,26,.25))');
  const lamp = shade(
    n,
    'radial-gradient(circle at 72% 40%,rgba(255,236,200,.6),rgba(255,226,180,0) 55%)',
  );
  const mail = card(n, 'letter-confirm.jpg', ...C['letter-confirm'], { r: 14 });
  const phone = el('phone', n);
  shadow(phone, 390, 780, 90, 60, 0.9);
  const glass = el('glass', phone);
  const g = {};
  for (const p of ['m-full', 'b-0', 'b-1', 'b-2', 'b-3', 'b-4', 'b-5', 'b-6', 'b-8', 'b-9', 'b-10'])
    g[p] = img(`${p}.jpg`, glass, 390);
  const name = [1, 2, 3].map((i) => img(`bn-${two(i)}.jpg`, glass, 390));
  const post = Array.from({ length: 15 }, (_, i) => img(`be-${two(i + 1)}.jpg`, glass, 390));
  const dot = pointer(glass, 'dot');
  const hand = pointer(n, 'dot');
  const a = title(n, '23:48.<br>Someone<br>is <i>still awake</i>.', 116, { cls: 'w8' });
  const b = title(n, 'Two seats.<br>Saturday.<br><i>Seven in<br>the evening.</i>', 112, {
    cls: 'w8',
  });
  const c = title(n, 'Booked.<br><i>And you slept.</i>', 124, { cls: 'w8' });
  const Q = {
    cta: 49.7,
    trip: 51.7,
    plus: 52.4,
    day: 53.9,
    hour: 54.9,
    name: 56.7,
    post: 57.4,
    send: 59.6,
    mail: 62.9,
    yes: 64.2,
  };
  for (const k of ['cta', 'trip', 'plus', 'day', 'hour', 'send', 'mail', 'yes']) fx(Q[k], 'click');
  for (let i = 0; i < 3; i++) fx(Q.name + i * 0.13, 'key', 0.6);
  for (let i = 0; i < 15; i++) fx(Q.post + i * 0.11, 'key', 0.6);
  fx(47.6, 'whoosh', 0.7);
  fx(60.7, 'pop');
  fx(63.0, 'whoosh', 0.6);
  fx(64.5, 'live');
  const mid = (k, dx = 0.5) => [B[k][0] + B[k][2] * dx, B[k][1] + B[k][3] / 2];
  const T1 = mid('m.cta');
  const T2 = mid('b-1.tap');
  const T3 = mid('b-2.tap');
  const T4 = mid('b-4.tap');
  const T5 = mid('b-5.tap');
  const T6 = mid('b-8.tap');
  const T7 = mid('b-10.tap');
  const slide = (e, y) => (e.style.transform = `translateY(${y.toFixed(2)}px)`);
  // how far the page moves between two pictures of it, measured on the same button
  const D1 = 314;
  const D2 = 265;
  const TOP = B['m.book'][1] - 160;
  return (t) => {
    far.at(t, 1, 1.12 + 0.05 * seg(t, 47.3, 68, (v) => v));
    op(far, seg(t, 47.3, 48.0, soft));
    op(dark, 0.8 * seg(t, 47.3, 48.0, soft));
    const fl = (q) => Math.exp(-Math.pow((t - q) / 0.55, 2));
    op(lamp, 0.42 * (fl(52.5) + fl(57.5) + fl(62.5)) + 0.95 * fl(65));
    const s1 = seg(t, Q.cta + 0.15, Q.cta + 1.45, io);
    const s2 = seg(t, 52.75, 53.5, io);
    const s3 = seg(t, 55.35, 56.2, io);
    slide(g['m-full'], -s1 * TOP);
    slide(g['b-2'], -s2 * D1);
    slide(g['b-3'], (1 - s2) * D1);
    slide(g['b-5'], -s3 * D2);
    slide(g['b-6'], (1 - s3) * D2);
    for (const p of ['b-8', 'b-9', 'b-10']) {
      g[p].style.opacity = 1;
      g[p].style.zIndex = 1;
    }
    flip(
      [
        [0, g['m-full']],
        [Q.cta + 1.45, g['b-0']],
        [Q.trip + 0.05, g['b-1']],
        [Q.plus + 0.05, g['b-2']],
        [53.5, g['b-3']],
        [Q.day + 0.05, g['b-4']],
        [Q.hour + 0.05, g['b-5']],
        [56.2, g['b-6']],
        ...name.map((e, i) => [Q.name + i * 0.13, e]),
        ...post.map((e, i) => [Q.post + i * 0.11, e]),
        [Q.send + 0.15, g['b-8']],
        [Q.mail + 0.25, g['b-9']],
        [Q.yes + 0.15, g['b-10']],
      ],
      t,
    );
    // while a page slides, the picture that follows it slides along on top
    const over = (e, s) => {
      if (s > 0 && s < 1) show(e, true);
      e.style.zIndex = s > 0 && s < 1 ? 2 : 1;
    };
    over(g['b-3'], s2);
    over(g['b-6'], s3);
    // a new page comes up through the one before it
    for (const [at, was, now] of [
      [Q.send + 0.15, post.at(-1), g['b-8']],
      [Q.mail + 0.25, g['b-8'], g['b-9']],
      [Q.yes + 0.15, g['b-9'], g['b-10']],
    ]) {
      const k = seg(t, at, at + 0.3, soft);
      if (t < at - 0.001 || k >= 1) continue;
      show(was, true);
      now.style.zIndex = 2;
      op(now, k);
    }
    const p = seg(t, 47.5, 48.6, out);
    const z = seg(t, 67.4, 68.1, inn);
    const m = seg(t, 60.6, 61.4, back);
    const back2 = seg(t, Q.mail + 0.15, Q.mail + 0.75, io);
    put(phone, {
      x: 1370 + 60 * (m - back2),
      y: 545 + (1 - p) * 1000 - z * 1250,
      s: 1.23 + 0.03 * seg(t, 48.6, 60, soft) - 0.05 * (m - back2),
      ry: -13 + 7 * seg(t, 48, 56, soft) - 5 * (m - back2) + z * -20,
      rx: 3 * (1 - p) * 6,
      fx: 195,
      fy: 390,
      o: 1,
    });
    put(mail, {
      x: lerp(1330, 640, m) + 700 * back2,
      y: 545 - 40 * Math.sin(m * Math.PI),
      z: -40 + 120 * m - 120 * back2,
      s: lerp(0.7, 1.72, m) - 1.1 * back2,
      ry: 12 * m,
      fx: C['letter-confirm'][0] / 2,
      fy: C['letter-confirm'][1] / 2,
      o: clamp((t - 60.6) / 0.15) * (1 - seg(back2, 0.6, 0.98)),
    });
    a.at(t, 48.0, 52.3, { x: 130, y: 330 });
    b.at(t, 53.2, 59.5, { x: 130, y: 280 });
    c.at(t, 64.7, 67.2, { x: 130, y: 400 });
    dot(
      t,
      [
        [48.9, { x: 300, y: 620, o: 0 }],
        [49.2, { o: 1 }],
        [Q.cta - 0.05, { x: T1[0], y: T1[1] }],
        [Q.cta + 0.2, {}],
        [Q.cta + 0.4, { o: 0 }],
        [51.2, { x: T2[0] + 60, y: T2[1] + 60 }],
        [51.35, { o: 1 }],
        [Q.trip - 0.05, { x: T2[0], y: T2[1] }],
        [Q.trip + 0.15, {}],
        [Q.plus - 0.08, { x: T3[0], y: T3[1] }],
        [Q.plus + 0.2, {}],
        [Q.plus + 0.35, { o: 0 }],
        [53.4, { x: T4[0] + 60, y: T4[1] + 90 }],
        [53.55, { o: 1 }],
        [Q.day - 0.05, { x: T4[0], y: T4[1] }],
        [Q.day + 0.3, {}],
        [Q.hour - 0.1, { x: T5[0], y: T5[1] }],
        [Q.hour + 0.25, {}],
        [Q.hour + 0.4, { o: 0 }],
        [59.0, { x: T6[0] + 70, y: T6[1] + 90 }],
        [59.15, { o: 1 }],
        [Q.send - 0.05, { x: T6[0], y: T6[1] }],
        [Q.send + 0.2, {}],
        [Q.send + 0.4, { o: 0 }],
        [63.5, { x: T7[0] + 50, y: T7[1] + 120 }],
        [63.7, { o: 1 }],
        [Q.yes - 0.05, { x: T7[0], y: T7[1] }],
        [Q.yes + 0.2, {}],
        [Q.yes + 0.4, { o: 0 }],
      ],
      [Q.cta, Q.trip, Q.plus, Q.day, Q.hour, Q.send, Q.yes],
    );
    hand(
      t,
      [
        [61.7, { x: 760, y: 1010, o: 0 }],
        [61.9, { o: 1 }],
        [Q.mail - 0.1, { x: 505, y: 925 }],
        [Q.mail + 0.1, {}],
        [Q.mail + 0.25, { o: 0 }],
      ],
      [Q.mail],
      1.5,
    );
  };
});

// ================================================================ 7. the last seats
scene(67.3, 75.8, (n) => {
  const far = afar(n, 'asleep');
  const dark = shade(n, 'rgba(6,11,26,.35)');
  const lamp = shade(
    n,
    'radial-gradient(circle at 72% 40%,rgba(255,236,200,.6),rgba(255,226,180,0) 55%)',
  );
  const w = C.when[0] + 26;
  const h = C.when[1] + 24;
  const box = card(n, null, w, h, { r: 16 });
  const lay = (name) => {
    const e = img(`${name}.jpg`, box.face, ...C[name]);
    e.className = 'abs';
    return e;
  };
  const place = (e, x, y, o = 1) => put(e, { x: 13 + x, y: 12 + y, o });
  const after = lay('when-after');
  // the hours are drawn over an empty line, so that they can move
  const line = el('abs', box.face);
  Object.assign(line.style, { width: '260px', height: '56px', background: '#fff' });
  const last = lay('last');
  const gone = lay('gone');
  const a = title(n, 'The last seats <i>sell once</i>.', 118, { cls: 'w8' });
  fx(67.7, 'whoosh', 0.7);
  fx(69.9, 'pop');
  fx(70.3, 'tock');
  return (t) => {
    const come = seg(t, 67.98, 68.18, soft);
    far.at(t, come, 1.17 + 0.03 * seg(t, 67.3, 75.8, (v) => v));
    op(dark, come);
    op(lamp, 0.42 * Math.exp(-Math.pow((t - 72.5) / 0.55, 2)));
    const p = seg(t, 67.6, 68.6, out);
    const z = seg(t, 75.0, 75.7, soft);
    put(box, {
      x: 960,
      y: 655 + (1 - p) * 800,
      s: 4.1 + 0.12 * seg(t, 68.6, 75, soft),
      rx: 34 * (1 - p) + 5,
      ry: K(t, [
        [68, { v: -9 }],
        [75, { v: 6 }, soft],
      ]).v,
      fx: w / 2,
      fy: h / 2,
      o: 1 - z,
    });
    place(after, 0, 0);
    const x0 = C['gone.at'][0] - 4;
    place(line, x0, C['gone.at'][1] - 6);
    const q = seg(t, 69.8, 70.5, inn);
    put(gone, {
      x: 13 + C['gone.at'][0] + 37,
      y: 12 + C['gone.at'][1] + 22 + q * 70,
      rz: q * 26,
      s: 1 + 0.12 * Math.sin(clamp((t - 69.5) / 0.4) * Math.PI),
      fx: 37,
      fy: 22,
      o: 1 - q,
    });
    place(last, lerp(C['last.at'][0], C['gone.at'][0], seg(t, 70.3, 71.0, back)), C['last.at'][1]);
    a.at(t, 67.9, 74.9, { x: 960, y: 170, c: 1 });
  };
});

// ================================================================ 8. morning
scene(75, 88, (n) => {
  const sea = island(n, ['asleep', 'dawn']);
  const far = afar(n, 'dawn');
  const dark = shade(n, LEFT);
  const list = card(n, 'list.jpg', ...C.list, { r: 14, bg: '#f2f4f8' });
  const hits = ['Jonas', 'Lucy', 'Marta', 'Eva', 'Marek'].map((k) => {
    const e = el('abs hit', list);
    const [x, y, w, h] = C.rows[k];
    Object.assign(e.style, { width: w + 20 + 'px', height: h - 6 + 'px' });
    e.p = [x - 10, y - 1];
    return e;
  });
  const a = title(n, 'Good <i>morning</i>.', 140, { cls: 'w8' });
  const b = title(n, 'Five bookings.<br><i>Zero phone calls.</i>', 92);
  fx(79.0, 'whoosh', 0.8);
  hits.forEach((_, i) => fx(80.0 + i * 0.32, 'pop', 0.7));
  return (t) => {
    const f = seg(t, 78.7, 79.6, soft);
    sea.at(t, { asleep: 1, dawn: seg(t, 75.4, 78.2, soft) }, 1 - 0.92 * seg(t, 75.6, 78, soft), {
      s: 1.11 - 0.07 * seg(t, 75, 79.5, soft),
      o: seg(t, 75, 75.6, soft),
      blur: 12 * f,
    });
    if (f >= 1) show(sea, false);
    far.at(t, f * (1 - seg(t, 86.8, 87.6, soft)), 1.06 + 0.04 * seg(t, 79, 88, (v) => v));
    op(dark, 0.6 * seg(t, 75.4, 76.4, soft) * (1 - seg(t, 78.4, 79.3, soft)));
    a.at(t, 76.1, 78.8, { x: 130, y: 330 });
    const p = seg(t, 78.9, 80.0, out);
    const z = seg(t, 86.8, 87.6, inn);
    const e = K(t, [
      [79, { s: 1.32, y: 560, fy: 341 }],
      [82.6, {}],
      [84.0, { s: 1.75, y: 540, fy: 445 }],
      [86.8, { s: 1.8 }, soft],
    ]);
    put(list, {
      x:
        K(t, [
          [79, { v: 1310 }],
          [82.6, { v: 1310 }],
          [84.0, { v: 1190 }],
        ]).v +
        (1 - p) * 1100,
      y: e.y - z * 1300,
      s: e.s,
      ry: -10 - (1 - p) * 30 + 6 * seg(t, 80, 84, soft),
      rx: 2,
      fx: C.list[0] / 2,
      fy: e.fy,
      o: t > 78.9 ? 1 : 0,
    });
    hits.forEach((h, i) => {
      const at = 80.0 + i * 0.32;
      const only = i === 3 ? 1 : 1 - seg(t, 82.7, 83.3, soft);
      const k = seg(t, at, at + 0.35, back);
      put(h, { x: h.p[0], y: h.p[1], o: clamp(k) * only });
    });
    b.at(t, 79.7, 82.6, { x: 110, y: 400 });
  };
});

// ================================================================ 9. a storm
scene(87.2, 98.0, (n) => {
  const shut = card(n, 'close.jpg', ...C.close, { r: 16 });
  const week = card(n, null, 346, 81, { r: 14 });
  const days = ['days-open', 'days-shut'].map((k) => {
    const e = img(`${k}.jpg`, week.face, ...C[k]);
    e.className = 'abs';
    e.style.transform = 'translate(10px,10px)';
    return e;
  });
  const row = card(n, 'cancel.jpg', ...C.cancel, { r: 16 });
  const told = card(n, 'told.jpg', ...C.told, { r: 12, shade: 0.3 });
  const mail = card(n, 'letter-cancelled.jpg', ...C['letter-cancelled'], { r: 14 });
  const a = title(n, 'A storm on Sunday?<br><i>Close the day.</i>', 96);
  const b = title(n, 'Your guest <i>knows</i>.', 104);
  const hand = pointer(n);
  fx(87.5, 'whoosh', 0.8);
  fx(90.0, 'click');
  fx(90.3, 'pop');
  fx(92.0, 'whoosh', 0.7);
  fx(93.6, 'click');
  fx(93.9, 'live', 0.7);
  fx(94.2, 'whoosh', 0.6);
  return (t) => {
    const p = seg(t, 87.5, 88.5, out);
    const q = seg(t, 91.7, 92.4, inn);
    put(shut, {
      x: 480 - (1 - p) * 900 - q * 1100,
      y: 545,
      s: 1.9,
      ry: 12 + (1 - p) * 30,
      fx: C.close[0] / 2,
      fy: C.close[1] / 2,
      o: 1,
    });
    a.at(t, 87.9, 91.6, { x: 990, y: 250 });
    const d = seg(t, 88.5, 89.4, out);
    put(week, {
      x: 1390 + (1 - d) * 900 + q * 1200,
      y: 720,
      s: 2.4,
      ry: -9,
      fx: 173,
      fy: 40,
      o: clamp(d * 2),
    });
    const k = seg(t, 90.2, 90.55, soft);
    op(days[0], 1);
    op(days[1], k);
    const f = seg(t, 92.0, 92.9, out);
    const z = seg(t, 96.8, 97.5, inn);
    const up = seg(t, 94.0, 94.8, io);
    put(row, {
      x: lerp(960, 640, up) - z * 1300,
      y: lerp(600, 520, up) + (1 - f) * 900,
      s: lerp(1.75, 1.3, up),
      ry: 11 * up,
      rx: (1 - f) * 28,
      fx: C.cancel[0] / 2,
      fy: C.cancel[1] / 2,
      o: 1,
    });
    const u = seg(t, 93.75, 94.35, back);
    put(told, {
      x: lerp(960, 610, up) - z * 1300,
      y: lerp(860, 775, up),
      z: 60,
      s: lerp(0.6, 1, clamp(u)) * 1.9,
      ry: 11 * up,
      fx: C.told[0] / 2,
      fy: C.told[1] / 2,
      o: clamp(u * 2),
    });
    const m = seg(t, 94.2, 95.1, out);
    put(mail, {
      x: 1440 + (1 - m) * 1000 + z * 900,
      y: 610 + (1 - m) * 100,
      s: 1.62,
      ry: -10 - (1 - m) * 25,
      fx: C['letter-cancelled'][0] / 2,
      fy: C['letter-cancelled'][1] / 2,
      o: clamp(m * 2),
    });
    b.at(t, 92.5, 96.7, { x: 130, y: 110 });
    const cx = 480 + (C['close.go'][0] + 40 - C.close[0] / 2) * 1.86;
    const cy = 545 + (C['close.go'][1] + 24 - C.close[1] / 2) * 1.9;
    const gx = 960 + (C['cancel.go'][0] + 22 - C.cancel[0] / 2) * 1.75;
    const gy = 600 + (C['cancel.go'][1] + 12 - C.cancel[1] / 2) * 1.75;
    hand(
      t,
      [
        [88.7, { x: 700, y: 1060, o: 0 }],
        [88.9, { o: 1 }],
        [89.9, { x: cx, y: cy }],
        [90.5, {}],
        [90.9, { o: 0 }],
        [92.6, { x: 1250, y: 960 }],
        [92.75, { o: 1 }],
        [93.5, { x: gx, y: gy }],
        [93.9, {}],
        [94.1, { o: 0 }],
      ],
      [90.0, 93.6],
      1.15,
    );
  };
});

// ================================================================ 10. the light stays on
let lens2;
scene(97.1, LENGTH + 0.1, (n) => {
  const sea = island(n, ['asleep']);
  lens2 = img(`loop/${String(window.LOOP[0]).padStart(4, '0')}.jpg`, n, 1920);
  const dark = shade(n, LEFT);
  const air2 = halo(n);
  const a = title(n, 'You don’t have to<br><i>stay awake</i>.', 108, { cls: 'w8' });
  const b = title(n, 'Something just has to<br>keep <i>the light on</i>.', 100, { cls: 'w8' });
  const m = mark(n, 150);
  const w = title(n, '<span style="font-family:Instr;letter-spacing:-.02em">Eolian</span>', 150, {
    cls: 'w8',
  });
  const s = title(n, 'A website that works <i>all night</i>.', 58, { cls: 'w8' });
  const u = el('url', n, 'eolian.app');
  const f = el('', n, 'FREE DURING THE OPEN BETA');
  Object.assign(f.style, {
    font: '500 19px Geist',
    letterSpacing: '.24em',
    color: '#f6f2ea',
    whiteSpace: 'nowrap',
  });
  const w2 = glare(n);
  fx(99.5, 'whoosh', 0.5);
  fx(104.5, 'whoosh', 0.5);
  fx(107.0, 'whoosh', 0.8);
  return (t) => {
    const go = seg(t, 106.7, 107.5, inn);
    lens2.style.transformOrigin = '70% 45%';
    lens2.style.transform = `scale(${1.03 + 0.1 * seg(t, 97, 107.5, (v) => v) + go * 0.35})`;
    op(lens2, seg(t, 97.1, 98.0, soft) * (t < 107.5 ? 1 : 0));
    if (t < 107.5) w2.at(seg(t, 106.8, 107.5, (v) => v * v));
    else w2.at(1 - seg(t, 107.5, 108.5, soft), 75, 27);
    if (t >= 107.4)
      sea.at(t, { asleep: 1 }, 1, { s: 1.12 - 0.09 * seg(t, 107.4, LENGTH, out), o: 1 });
    else show(sea, false);
    op(dark, 0.8 * seg(t, 97.8, 98.6, soft));
    air2.at(t - 92.5, t < 107.5 ? 1 : 0);
    a.at(t, 98.6, 102.0, { x: 130, y: 400 });
    b.at(t, 102.6, 106.4, { x: 130, y: 400 });
    m.at(t, 108.0);
    put(m, { x: 130, y: 250, o: t > 107.9 ? 1 : 0 });
    w.at(t, 108.4, 130, { x: 312, y: 232 });
    s.at(t, 109.5, 130, { x: 134, y: 452 });
    const q = seg(t, 111.0, 111.8, back);
    put(u, { x: 134, y: 610 + (1 - q) * 50, o: clamp(q) });
    put(f, { x: 138, y: 742, o: 0.62 * seg(t, 111.8, 112.6, soft) });
  };
});

const seen = {};
finish({ length: LENGTH, sections: SECTIONS, voice: VOICE }, async (t) => {
  // the loop flashes 2.5 s after it starts: at 2.5, 7.5 and 12.5, and at 100 and 105
  const [e, key] = t < 13.1 ? [lens1, 'a'] : [lens2, 'b'];
  if (t >= 13.1 && (t < 97.1 || t > 107.6)) return;
  const at = Math.floor((t < 13.1 ? t : t - 92.5) * 60 + 0.001) % 300;
  const f = window.LOOP.reduce((a, b) => (b <= at ? b : a), window.LOOP[0]);
  if (f === seen[key]) return;
  e.src = `art/loop/${String(f).padStart(4, '0')}.jpg`;
  await e.decode();
  seen[key] = f;
});
