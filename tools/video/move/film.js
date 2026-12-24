/* eslint-disable no-undef -- a script for a bare page, after ../main/stage.js */
// "Bring the website you have": a watch repair shop moves its site from 2012.
// Two beats a second, like the watch; cuts fall on bars of 2 s.
const SECTIONS = {
  open: [0, 5],
  old: [5, 9],
  name: [9, 11],
  paste: [11, 16],
  copy: [16, 21],
  same: [21, 25],
  look: [25, 34],
  fact: [34, 40],
  quote: [40, 49],
  end: [49, 58],
};
const VOICE = {
  open1: 1.3,
  open2: 5.7,
  old1: 10.5,
  old2: 13.7,
  name: 18.7,
  paste1: 23.5,
  paste2: 29.5,
  copy1: 33.7,
  copy2: 37.3,
  same1: 43.3,
  same2: 46.1,
  new1: 50.6,
  new2: 57.3,
  new3: 60.7,
  fact1: 68.7,
  fact2: 75.0,
  quote1: 80.6,
  quote2: 84.4,
  quote3: 88.5,
  quote4: 93.7,
  end1: 99.7,
  end2: 103.3,
  end3: 109.7,
};
const LENGTH = 116;
const NIGHT = [13, 20, 36];
startAir(
  [
    [0, NIGHT],
    [22.3, NIGHT],
    [23.0, [226, 233, 240]],
    [32.3, [226, 233, 240]],
    [33.0, NIGHT],
    [42.1, NIGHT],
    [42.9, [239, 234, 225]],
    [67.7, [239, 234, 225]],
    [68.5, [225, 235, 230]],
    [79.6, [225, 235, 230]],
    [80.4, [240, 230, 219]],
    [97.4, [240, 230, 219]],
    [98.1, NIGHT],
  ],
  [
    [16.5, 1.7],
    [22.0, 1.5],
    [32.0, 1.6],
    [41.8, 1.5],
    [61.9, 1.4],
    [97.1, 1.5],
    [107.1, 1.4],
  ],
);
const OLD = 'www.adler-watches.example';
const NEW = 'adler-watch-repair.eolian.fyi';
const B = window.BOXES;
const C = window.CROPS;
const two = (i) => String(i).padStart(2, '0');
/** Shows one of several pictures lying on each other: the last whose time has come. */
const flip = (list, t) => {
  let on = -1;
  list.forEach(([at], i) => (on = t >= at ? i : on));
  list.forEach(([, e], i) => show(e, i === on));
  return on;
};
/** Keeps the words readable over a picture. */
const shade = (n, css) => {
  const e = el('', n);
  Object.assign(e.style, { width: '1920px', height: '1080px', background: css });
  return e;
};
const LEFT = 'linear-gradient(90deg,rgba(9,13,24,.93),rgba(9,13,24,.72) 32%,rgba(9,13,24,0) 66%)';

// ================================================================ 1. the watch that stopped
/** A still lit by four lamps, each with its own brightness. */
function lit(n, name) {
  const g = el('', n);
  Object.assign(g.style, {
    width: '1920px',
    height: '1080px',
    background: '#04060c',
    isolation: 'isolate',
    overflow: 'hidden',
  });
  const lamps = Object.fromEntries(
    ['key', 'low', 'rim', 'soft'].map((l) => {
      const e = img(`${name}-${l}.jpg`, g, 1920);
      e.className = 'abs lamp';
      return [l, e];
    }),
  );
  g.at = (o, s, x = '60% 50%') => {
    for (const [l, e] of Object.entries(lamps)) {
      e.style.opacity = clamp(o[l] ?? 0);
      e.style.transformOrigin = x;
      e.style.transform = `scale(${s})`;
    }
  };
  return g;
}
scene(0, 10.4, (n) => {
  const one = lit(n, 'wide');
  const two_ = lit(n, 'bal');
  const dark = shade(n, LEFT);
  const a = title(n, 'You fix things<br>that <i>stopped</i>.', 108, { cls: 'w8' });
  const b = title(n, 'Your own website<br>stopped <i>years ago</i>.', 100, { cls: 'w8' });
  return (t) => {
    // a lamp is carried past: warm from below, then the bench light, then the window
    const bell = (c, w) => Math.exp(-Math.pow((t - c) / w, 2));
    one.at(
      {
        low: bell(1.5, 1.2) * 1.0 + 0.12 * seg(t, 1, 3),
        key: seg(t, 1.6, 3.6, soft) * 0.95,
        soft: seg(t, 0.6, 2.6, soft) * 0.55,
        rim: bell(3.9, 1.3) * 0.95,
      },
      1.02 + 0.075 * (t / 5.4),
    );
    op(one, 1 - seg(t, 4.75, 5.35, soft));
    two_.at(
      {
        rim: 0.25 + bell(6.0, 1.1) * 0.75,
        key: seg(t, 5.8, 7.6, soft) * 0.85,
        low: bell(7.9, 1.3),
        soft: 0.25 + seg(t, 6.2, 8, soft) * 0.4,
      },
      1.12 - 0.08 * seg(t, 4.75, 10.4, (v) => v),
      '75% 45%',
    );
    op(two_, seg(t, 4.75, 5.35, soft) * (1 - seg(t, 9.5, 10.3, soft)));
    op(dark, seg(t, 0.6, 1.8, soft) * (1 - seg(t, 9.5, 10.2, soft)));
    a.at(t, 1.2, 4.5, { x: 130, y: 400 });
    b.at(t, 5.6, 9.2, { x: 130, y: 400 });
  };
});

// ================================================================ 2. the old site
scene(9.4, 18.2, (n) => {
  const w = win(n, OLD);
  w.page('old-0.jpg');
  const dark = shade(n, LEFT);
  const a = title(n, 'Nobody dares<br>to <i>touch it</i>.', 112, { cls: 'w8' });
  const cur = pointer(w.view);
  const U = B['old.update'];
  fx(9.7, 'whoosh', 0.8);
  return (t) => {
    w.set('old-0.jpg');
    const c = K(t, [
      [9.5, { x: 960, y: 1500, fx: 640, fy: 422, s: 0.95, rx: 30, ry: 0, rz: 0, o: 1 }],
      [10.7, { y: 548, rx: 4, s: 1.1 }, out],
      [12.6, { s: 1.14, rx: 2 }, soft],
      [14.2, { x: 1380, y: 520, fx: U[0] + 80, fy: U[1], s: 2.5, ry: -13, rx: 3 }, io],
      [16.9, { s: 2.62, ry: -10 }, soft],
      [17.7, { x: 2900, y: 300, ry: 60, rz: 24, o: 1 }, inn],
    ]);
    put(w, c);
    op(dark, seg(t, 13.1, 14.2, soft) * (1 - seg(t, 16.8, 17.5, soft)));
    a.at(t, 13.6, 16.7, { x: 130, y: 400 });
    // a hand that comes close and thinks better of it
    cur(
      t,
      [
        [10.8, { x: 1180, y: 700, o: 0 }],
        [11.1, { o: 1 }],
        [12.0, { x: 560, y: 260 }],
        [12.5, {}],
        [13.3, { x: 760, y: 420 }],
        [14.6, { x: U[0] + 150, y: U[1] + 60 }],
        [15.2, { x: U[0] + 142, y: U[1] + 30 }],
        [15.5, {}],
        [16.1, { x: U[0] + 190, y: U[1] + 110 }, out],
        [16.6, { o: 0 }],
      ],
      [],
      0.7,
    );
  };
});

// ================================================================ 3. the name
scene(
  17.3,
  23.2,
  (n) => {
    const m = mark(n, 250);
    const w = title(n, '<span style="font-family:Instr;letter-spacing:-.02em">Eolian</span>', 176);
    const s = title(n, 'Bring the website <i>you have</i>.', 60);
    fx(17.7, 'whoosh');
    return (t) => {
      m.at(t, 17.45);
      const q = seg(t, 22.0, 22.5, inn);
      put(m, {
        x: 960,
        y: 330 - q * 60,
        s: 1 + 0.02 * (t - 17.5) + q * 0.1,
        fx: 125,
        fy: 125,
        o: 1 - q,
      });
      w.at(t, 18.1, 22.0, { x: 960, y: 480, c: 1 });
      s.at(t, 19.3, 22.1, { x: 960, y: 712, c: 1 });
    };
  },
  'dark',
);

// ================================================================ 4. paste the address
scene(22.5, 33.2, (n) => {
  const w = win(n, 'eolian.app');
  w.page('tp-0.jpg');
  const [bx, by, bw, bh] = C.type;
  const typed = Array.from({ length: OLD.length }, (_, i) => {
    const e = img(`type/${two(i + 1)}.jpg`, w.view, bw, bh);
    Object.assign(e.style, { left: bx + 'px', top: by + 'px', zIndex: 3 });
    return e;
  });
  const cur = pointer(w.view);
  const T0 = 24.4;
  const T1 = 26.0;
  for (let i = 0; i < OLD.length; i += 1) fx(T0 + (i / OLD.length) * (T1 - T0), 'key', 0.6);
  fx(24.1, 'click');
  fx(26.75, 'click');
  const found = card(n, 'found.jpg', C.found[0], C.found[1], { r: 18 });
  const six = [0, 1, 2, 3, 4, 5].map((i) => card(n, `old-${i}.jpg`, 1280, 800, { r: 26 }));
  const proof = card(n, 'proof.jpg', C.proof[0], C.proof[1], { r: 18 });
  const hand = pointer(n);
  const a = title(n, 'Six pages. <i>Found.</i>', 92);
  const b = title(n, 'Show that<br>it is <i>yours</i>.', 104);
  six.forEach((_, i) => fx(27.35 + i * 0.13, 'paper', 1.2));
  fx(29.3, 'whoosh', 0.8);
  fx(32.0, 'click');
  fx(32.1, 'live', 0.8);
  const F = B['tp.field'];
  const L = B['tp.look'];
  return (t) => {
    w.set('tp-0.jpg');
    typed.forEach((e, i) =>
      show(
        e,
        t >= T0 && i === Math.min(OLD.length - 1, Math.floor(((t - T0) / (T1 - T0)) * OLD.length)),
      ),
    );
    put(
      w,
      K(t, [
        [22.6, { x: 960, y: 1650, fx: 640, fy: 422, s: 0.98, rx: 26, o: 1 }],
        [23.6, { y: 600, rx: 5 }, out],
        [24.4, { fx: 430, fy: 400, s: 2.0, y: 520, rx: 0 }, io, 23.5],
        [26.6, { s: 2.08 }, soft],
        [27.5, { fy: 300, s: 1.5, y: 330, o: 0 }, io, 26.85],
      ]),
    );
    cur(
      t,
      [
        [23.2, { x: 760, y: 620, o: 0 }],
        [23.4, { o: 1 }],
        [24.05, { x: F[0] + 120, y: F[1] + 24 }],
        [24.5, {}],
        [25.0, { x: F[0] + 260, y: F[1] + 90 }],
        [26.1, {}],
        [26.7, { x: L[0] + 60, y: L[1] + 24 }],
        [27.0, {}],
        [27.2, { o: 0 }],
      ],
      [24.1, 26.75],
      0.72,
    );
    // what was found: the list, and the pages themselves fanned out like cards
    const f = seg(t, 27.1, 28.0, out);
    const g = seg(t, 29.1, 29.9, inn);
    put(found, {
      x: 440 - (1 - f) * 260 - g * 900,
      y: 610,
      z: 40,
      s: 1.28,
      ry: 9 + (1 - f) * 40,
      fx: C.found[0] / 2,
      fy: C.found[1] / 2,
      o: clamp(f * 2) * (1 - g),
    });
    a.at(t, 27.3, 29.0, { x: 960, y: 90, c: 1 });
    six.forEach((c, i) => {
      const k = seg(t, 27.25 + i * 0.13, 28.15 + i * 0.13, back);
      const d = i - 2.5;
      put(c, {
        x: 1300 + d * 78 * k + g * 1100,
        y: 1180 - g * 200,
        z: i * 9,
        s: 0.46,
        rz: d * 8.5 * k + (1 - k) * 30 + g * 26,
        fx: 640,
        fy: 1480,
        o: clamp(k * 2) * (1 - g),
      });
    });
    const p = seg(t, 29.4, 30.3, out);
    const q = seg(t, 32.25, 32.85, inn);
    put(proof, {
      x: 1310 + (1 - p) * 700,
      y: 575 - q * 900,
      s: 1.24,
      ry: -11 + (1 - p) * -40 + 5 * seg(t, 30, 32.4, soft),
      fx: C.proof[0] / 2,
      fy: C.proof[1] / 2,
      o: clamp(p * 2),
    });
    b.at(t, 29.6, 32.2, { x: 140, y: 400 });
    const gx = 1310 + (C.go[0] + 90 - C.proof[0] / 2) * 1.24;
    const gy = 575 + (C.go[1] + 24 - C.proof[1] / 2) * 1.24;
    hand(
      t,
      [
        [30.6, { x: 1000, y: 1000, o: 0 }],
        [30.9, { o: 1 }],
        [31.9, { x: gx, y: gy }],
        [32.2, {}],
        [32.4, { o: 0 }],
      ],
      [32.0],
      1.1,
    );
  };
});

// ================================================================ 5. the pages come over
scene(
  32.6,
  43,
  (n) => {
    const h = title(n, 'One <i>by one</i>.', 92);
    const from = win(n, OLD);
    from.page('old-0.jpg');
    const slots = [0, 1, 2, 3, 4, 5].map((i) => {
      const s = el('', n);
      Object.assign(s.style, {
        width: '1280px',
        height: '800px',
        borderRadius: '30px',
        border: '6px dashed rgba(120,205,255,.75)',
        background: 'rgba(120,205,255,.06)',
      });
      return { s, x: 1086 + (i % 3) * 328, y: 430 + Math.floor(i / 3) * 214 };
    });
    const pages = [0, 1, 2, 3, 4, 5].map((i) =>
      card(n, `old-${i}.jpg`, 1280, 800, { r: 30, shade: 1 }),
    );
    const m = mark(n, 70);
    const run = el('', n);
    const [rw, rh] = C.run;
    Object.assign(run.style, { width: rw + 'px', height: rh + 'px' });
    shadow(run, rw, rh, 60, 34, 0.9);
    const face = el('card', run);
    Object.assign(face.style, { position: 'absolute', inset: 0 });
    // the real progress, a little faster than it was
    const leave = (i) => 33.9 + i * 0.95;
    const steps = [0, 1, 2, 3, 4, 5].map((i) => [
      leave(i) - 0.35,
      img(`run/${two(i)}.jpg`, face, rw),
    ]);
    [6, 7, 8, 9].forEach((i) =>
      steps.push([39.75 + (i - 6) * 0.45, img(`run/${two(i)}.jpg`, face, rw)]),
    );
    steps[0][0] = 0;
    steps.forEach(([, e]) => (e.className = 'abs'));
    pages.forEach((_, i) => {
      fx(leave(i), 'whoosh', 0.55);
      fx(leave(i) + 1.2, 'pop', 1);
    });
    fx(41.3, 'live');
    return (t) => {
      h.at(t, 33.4, 41.4, { x: 960, y: 66, c: 1 });
      const k = seg(t, 32.8, 33.8, out);
      const q = seg(t, 41.8, 42.6, inn);
      from.set('old-0.jpg');
      put(from, {
        x: 440 - (1 - k) * 700 - q * 900,
        y: 535,
        s: 0.53,
        ry: 17 - 4 * seg(t, 33, 42, soft),
        fx: 640,
        fy: 422,
        o: clamp(k * 2),
      });
      put(m, { x: 1414, y: 262, s: 1, fx: 35, fy: 35, o: seg(t, 33.2, 34, soft) * (1 - q) });
      m.at(t, 33.1);
      slots.forEach(({ s, x, y }, i) =>
        put(s, {
          x: x + q * 900,
          y,
          s: 0.24,
          fx: 640,
          fy: 400,
          o: 0.8 * seg(t, 33.2 + i * 0.05, 33.9 + i * 0.05, soft) * (1 - q),
        }),
      );
      pages.forEach((c, i) => {
        const a = leave(i);
        const v = seg(t, a, a + 1.25);
        const land = seg(t, a + 1.15, a + 1.6, (p) => Math.sin(p * Math.PI));
        const arc = Math.sin(v * Math.PI);
        put(c, {
          x: lerp(450, slots[i].x, v) + q * 900,
          y: lerp(543, slots[i].y, v) - arc * (130 + (i % 3) * 40),
          z: arc * 620 + 10 + i,
          s: lerp(0.5, 0.24, v) * (1 + land * 0.05),
          ry: 17 * (1 - v) - arc * 24,
          rz: arc * (i % 2 ? 9 : -9),
          rx: arc * 14,
          fx: 640,
          fy: 400,
          o: clamp((t - a) / 0.12),
        });
      });
      const r = seg(t, 33.1, 34.0, out);
      flip(steps, t);
      put(run, {
        x: 960,
        y: 905 + (1 - r) * 260 + q * 300,
        z: 60,
        s: 1.12,
        rx: (1 - r) * -30,
        fx: rw / 2,
        fy: rh / 2,
        o: clamp(r * 2) * (1 - q),
      });
    };
  },
  'dark',
);

// ================================================================ 6. the same site
scene(42.2, 50.8, (n) => {
  const [cw, ch] = C.same;
  const a = card(n, 'same-old.jpg', cw, ch, { r: 12 });
  const b = card(n, 'same-new.jpg', cw, ch, { r: 12 });
  const la = title(n, 'Old', 72);
  const lb = title(n, '<i>New</i>', 80);
  const h = title(n, 'Same pages. <i>Same words.</i>', 92);
  const tag = el(
    'tag',
    n,
    '<span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:#1f9d61;margin-right:14px"></span>The old site is still online',
  );
  Object.assign(tag.style, { background: '#0e1424', color: '#fff' });
  fx(42.7, 'whoosh', 0.8);
  fx(45.75, 'pop', 1.2);
  fx(46.6, 'live', 0.8);
  return (t) => {
    const k = seg(t, 42.5, 43.5, out);
    const m = seg(t, 44.7, 45.8);
    const g = seg(t, 49.7, 50.5, inn);
    const z = 1.5 + 0.1 * m + 0.01 * (t - 43);
    la.at(t, 42.9, 44.6, { x: 505, y: 140, c: 1 });
    lb.at(t, 43.1, 44.6, { x: 1415, y: 134, c: 1 });
    put(a, {
      x: lerp(505, 960, m) - (1 - k) * 700,
      y: 565,
      s: z,
      ry: lerp(11, 0, m) + (1 - k) * 40,
      fx: cw / 2,
      fy: ch / 2,
      o: clamp(k * 2) * (1 - g),
    });
    // the copy slides over the original and nothing moves
    put(b, {
      x: lerp(1415, 960, m) + (1 - k) * 700,
      y: 565 - g * 1100,
      z: 2 + 60 * Math.sin(m * Math.PI),
      s: z,
      ry: lerp(-11, 0, m) - (1 - k) * 40,
      fx: cw / 2,
      fy: ch / 2,
      o: clamp(k * 2),
    });
    b.face.style.boxShadow = `0 0 0 ${3 * seg(t, 45.6, 46, soft)}px #00a6ff`;
    h.at(t, 45.0, 49.5, { x: 960, y: 96, c: 1 });
    const q = seg(t, 46.5, 47.2, back);
    put(tag, {
      x: 960,
      y: 955 + (1 - q) * 60,
      s: 1.25,
      z: 80,
      fx: tag.offsetWidth / 2,
      fy: 28,
      o: clamp(q) * (1 - seg(t, 49.4, 49.8, soft)),
    });
  };
});

// ================================================================ 7. a new look
const WISH = 47;
scene(49.9, 68.6, (n) => {
  const w = win(n, 'eolian.app');
  w.page('dash.jpg');
  const [bx, by, bw, bh] = C.ask;
  const typed = Array.from({ length: WISH }, (_, i) => {
    const e = img(`ask/${two(i + 1)}.jpg`, w.view, bw, bh);
    Object.assign(e.style, { left: bx + 'px', top: by + 'px', zIndex: 3 });
    return e;
  });
  const cur = pointer(w.view);
  const T0 = 52.2;
  const T1 = 55.0;
  for (let i = 0; i < WISH; i++) fx(T0 + (i / WISH) * (T1 - T0), 'key', 0.6);
  fx(51.85, 'click');
  fx(55.75, 'click');
  const h = title(n, 'Now ask for <i>anything</i>.', 92);
  const before = card(n, 'before.jpg', 390, 576, { r: 26 });
  const after = card(n, 'after.jpg', 390, 576, { r: 26 });
  const la = title(n, 'Before', 64);
  const lb = title(n, '<i>After</i>', 72);
  const okay = card(n, 'call.jpg', 399, 172, { r: 16 });
  const hand = pointer(n);
  fx(56.9, 'whoosh');
  fx(60.0, 'whoosh', 0.7);
  fx(61.75, 'click');
  fx(61.9, 'live');
  // the live site: a hand of a clock goes round once, and behind it is this year
  const was = win(n, NEW);
  was.page('moved-live.jpg');
  const now = win(n, NEW);
  now.page('new-full-0.jpg');
  const line = el('', n);
  Object.assign(line.style, {
    width: '8px',
    height: '1500px',
    borderRadius: '4px',
    background: 'linear-gradient(#e3b873,#e3b87322)',
  });
  const hub = el('', n);
  Object.assign(hub.style, {
    width: '44px',
    height: '44px',
    borderRadius: '50%',
    background: 'radial-gradient(circle at 35% 30%,#ffe3ae,#b98436)',
  });
  fx(62.95, 'whoosh', 0.8);
  for (let i = 0; i < 6; i++) fx(63.0 + i * 0.25, 'tock', 0.8);
  fx(64.6, 'pop', 1.2);
  const A = B['dash.ask'];
  const S = B['dash.send'];
  return (t) => {
    h.at(t, 50.4, 51.15, { x: 960, y: 54, c: 1 });
    w.set('dash.jpg');
    const i = Math.floor(((t - T0) / (T1 - T0)) * WISH);
    typed.forEach((e, k) => show(e, t >= T0 && k === Math.min(WISH - 1, i)));
    put(
      w,
      K(t, [
        [50.0, { x: 960, y: 1660, fx: 640, fy: 422, s: 0.98, rx: 26, o: 1 }],
        [51.0, { y: 640, rx: 6 }, out],
        [52.0, { fx: 640, fy: 700, s: 2.05, y: 600, rx: 0 }, io, 51.05],
        [55.4, { s: 2.14 }, soft],
        [57.0, { fy: 422, s: 1.1, y: 700, o: 0 }, io, 55.95],
      ]),
    );
    cur(
      t,
      [
        [50.9, { x: 900, y: 560, o: 0 }],
        [51.1, { o: 1 }],
        [51.8, { x: A[0] + 90, y: A[1] + 26 }],
        [52.1, {}],
        [52.7, { x: A[0] + 180, y: A[1] + 66 }],
        [55.1, {}],
        [55.65, { x: S[0] + 20, y: S[1] + 20 }],
        [56.2, {}],
        [56.5, { o: 0 }],
      ],
      [51.85, 55.75],
      0.72,
    );
    const o = seg(t, 56.8, 57.9, out);
    const lead = seg(t, 58.2, 58.9);
    const go = seg(t, 59.8, 60.8);
    const done = seg(t, 61.9, 62.4, inn);
    la.at(t, 57.4, 59.5, { x: 610, y: 62, c: 1 });
    lb.at(t, 58.2, 59.5, { x: 1310, y: 54, c: 1 });
    put(before, {
      x: 610 - (1 - o) * 300 - go * 520,
      y: 580 + (1 - o) * 700,
      z: 40 - lead * 120 - go * 300,
      s: 1.38 - 0.05 * lead,
      ry: 14,
      rz: (1 - o) * -14,
      fx: 195,
      fy: 288,
      o: clamp(o * 2) * (1 - 0.35 * lead) * (1 - go),
    });
    put(after, {
      x: 1310 + (1 - o) * 300 - go * 610 + done * 130,
      y: 580 + (1 - o) * 900,
      z: -60 + lead * 140,
      s: 1.38,
      ry: -14 + go * 26 + done * 78,
      rz: (1 - o) * 14,
      fx: 195,
      fy: 288,
      o: clamp(o * 2) * (done < 1 ? 1 : 0),
    });
    const a = seg(t, 60.0, 60.8, out);
    const b = seg(t, 61.9, 62.4, inn);
    put(okay, {
      x: 1290 + (1 - a) * 500,
      y: 560,
      z: 80,
      s: 1.9 * (1 - 0.2 * b),
      ry: (1 - a) * -40 - 6,
      fx: 199,
      fy: 86,
      o: a * (1 - b),
    });
    hand(
      t,
      [
        [60.4, { x: 1760, y: 980, o: 0 }],
        [60.7, { o: 1 }],
        [61.6, { x: 1430, y: 655 }],
        [62.1, {}],
        [62.3, { o: 0 }],
      ],
      [61.75],
      1.15,
    );
    const q = seg(t, 62.0, 62.9, out);
    const place = {
      x: 960,
      y: 560 + (1 - q) * 1150,
      s: 1.12 + 0.05 * q + 0.008 * (t - 62),
      rx: (1 - q) * -24,
      fx: 640,
      fy: 422,
    };
    const leave = 1 - seg(t, 67.7, 68.2, soft);
    const turn = seg(t, 63.0, 64.6) * 360;
    was.set('moved-live.jpg');
    put(was, { ...place, o: (t >= 62 && turn < 360 ? 1 : 0) * leave });
    now.set('new-full-0.jpg', seg(t, 65.1, 67.6) * 800);
    now.style.maskImage =
      turn >= 360
        ? 'none'
        : `conic-gradient(from 0deg at 640px 422px,#000 ${turn}deg,transparent ${turn + 0.4}deg)`;
    // one shadow at a time: the old page's until it is gone
    show(now.sh, turn >= 360);
    put(now, { ...place, o: (turn > 0 ? 1 : 0) * leave });
    const e = seg(t, 62.7, 63.0, soft) * (1 - seg(t, 64.6, 64.95, soft));
    // the hand only shows over the window
    line.style.clipPath = 'none';
    line.style.transformOrigin = '4px 520px';
    line.style.height = '520px';
    line.style.transform = `translate(956px,${place.y - 520}px) rotate(${turn}deg)`;
    op(line, e);
    hub.style.transform = `translate(938px,${place.y - 22}px)`;
    op(hub, e);
  };
});

// ================================================================ 8. say it once
scene(67.9, 80.6, (n) => {
  const [hw, hh] = C.hours;
  const h = title(n, 'Say it<br><i>once</i>.', 132);
  const h2 = title(n, 'Every page <i>knows</i>.', 96);
  const form = card(n, null, hw, hh, { r: 18 });
  const T0 = 70.7;
  const T1 = 72.0;
  const steps = [];
  for (let i = 0; i <= 11; i++)
    steps.push([i ? T0 + (i / 11) * (T1 - T0) : 0, img(`hours/${two(i)}.jpg`, form.face, hw)]);
  steps.push([73.25, img('hours/saved.jpg', form.face, hw)]);
  steps.forEach(([t], i) => {
    if (i && i < 12) fx(t, 'key', 0.7);
  });
  steps.forEach(([, e]) => (e.className = 'abs'));
  fx(70.45, 'click');
  fx(73.1, 'click');
  fx(68.3, 'whoosh', 0.8);
  const cur = pointer(form.face);
  // the foot of three pages, before and after
  const NAMES = [
    '/',
    '/services.html',
    '/prices.html',
    '/about.html',
    '/questions.html',
    '/contact.html',
  ];
  const feet = [0, 2, 5].map((p, i) => {
    // the piece of the page that holds the opening hours, large enough to read
    const o = B[`sat.open-${p}`];
    const x0 = 640;
    const y0 = o[1] - 52;
    const c = card(n, null, 620, 166, { r: 18 });
    const pic = (name) => {
      const box = el('abs', c.face);
      Object.assign(box.style, {
        width: '620px',
        height: '122px',
        top: '44px',
        overflow: 'hidden',
      });
      const e = img(name, box, 1280);
      Object.assign(e.style, { position: 'absolute', left: -x0 + 'px', top: -y0 + 'px' });
      return box;
    };
    const a = pic(`new-full-${p}.jpg`);
    const b = pic(`sat-full-${p}.jpg`);
    const tab = el('abs', c.face, NAMES[p]);
    Object.assign(tab.style, {
      width: '620px',
      height: '44px',
      padding: '10px 24px',
      background: '#fbfaf8',
      font: '500 18px Geist',
      color: '#49505f',
    });
    const glow = el('abs', c.face);
    Object.assign(glow.style, {
      left: o[0] - x0 - 12 + 'px',
      top: 44 + 52 - 5 + 'px',
      width: o[2] + 24 + 'px',
      height: o[3] + 10 + 'px',
      borderRadius: '8px',
      border: '3px solid #38b6ff',
    });
    const at = 75.0 + i * 0.3;
    fx(at, 'tock', 1.1);
    fx(at + 0.05, 'pop', 0.9);
    return { c, a, b, glow, at, i };
  });
  fx(76.0, 'live', 0.8);
  const S = C.sat;
  const V = C.save;
  return (t) => {
    h.at(t, 68.6, 72.7, { x: 150, y: 390 });
    h2.at(t, 74.4, 79.0, { x: 960, y: 56, c: 1 });
    const k = seg(t, 68.2, 69.2, out);
    const g = seg(t, 79.3, 80.1, inn);
    flip(steps, t);
    const c = K(t, [
      [68.2, { x: 1290, y: 560, s: 1.4, ry: -12 }],
      [69.6, {}],
      [70.5, { x: 1270, y: 545, s: 1.56, ry: -3 }],
      [73.2, {}],
      [74.3, { x: 505, y: 625, s: 1.16, ry: 9 }],
      [79.2, { ry: 6 }, soft],
    ]);
    put(form, {
      ...c,
      x: c.x - g * 1000,
      y: c.y + (1 - k) * 800,
      rx: (1 - k) * -26,
      fx: hw / 2,
      fy: hh / 2,
      o: clamp(k * 2),
    });
    cur(
      t,
      [
        [69.4, { x: 560, y: 480, o: 0 }],
        [69.7, { o: 1 }],
        [70.4, { x: S[0] + 70, y: S[1] + 26 }],
        [70.8, {}],
        [71.3, { x: S[0] + 160, y: S[1] + 70 }],
        [72.2, {}],
        [73.05, { x: V[0] + 80, y: V[1] + 24 }],
        [73.4, {}],
        [73.7, { o: 0 }],
      ],
      [70.45, 73.1],
      0.85,
    );
    feet.forEach(({ c: f, a, b, glow, at, i }) => {
      const q = seg(t, 73.7 + i * 0.12, 74.6 + i * 0.12, out);
      const turn = seg(t, at, at + 0.4);
      const flipping = Math.sin(turn * Math.PI);
      put(f, {
        x: 1395 + (1 - q) * 900 + g * 1000,
        y: 365 + i * 245 + 8 * flipping,
        z: flipping * 70,
        s: 1.36,
        ry: -8,
        rx: flipping * -16,
        fx: 310,
        fy: 83,
        o: clamp(q * 2),
      });
      show(a, turn < 0.5);
      show(b, turn >= 0.5);
      op(glow, seg(t, at + 0.2, at + 0.45, soft) * (1 - 0.5 * seg(t, 77, 78, soft)));
    });
  };
});

// ================================================================ 9. how much?
scene(79.8, 98.2, (n) => {
  const a = title(n, 'How <i>much</i>?', 150);
  const b = title(n, 'Your website<br><i>answers</i>.', 112);
  const c = title(n, 'You send<br>the <i>exact price</i>.', 84);
  const d = title(n, 'And they<br><i>say yes</i>.', 120);
  const O = B['owner.line'];
  const box = [256, O[1] - 88, 768, 520];
  const own = card(n, null, box[2], box[3], { r: 18 });
  Object.assign(img('owner-quote.jpg', own.face, 1280).style, {
    position: 'absolute',
    left: -box[0] + 'px',
    top: -box[1] + 'px',
  });
  const ph = el('phone', n);
  shadow(ph, 390, 780, 80, 60, 0.75);
  const g = el('glass', ph);
  const top = img('m-full.jpg', g, 390);
  const S = [
    [83.05, 'q-0'],
    [84.0, 'q-1'],
    [85.2, 'q-2'],
    [86.4, 'q-3'],
    [91.6, 'c-1'],
    [93.1, 'c-2'],
    [93.75, 'c-3'],
  ].map(([t, p]) => [t, img(p + '.jpg', g, 390)]);
  const tap = pointer(g, 'dot');
  const hand = pointer(n);
  const X = {
    scroll: 565,
    job: { x: 195, y: 178 },
    glass: { x: 26, y: 353 },
    accept: { x: 65, y: 390 },
  };
  [84.0, 85.2, 93.1, 93.7].forEach((t) => fx(t - 0.05, 'click', 0.9));
  fx(80.2, 'whoosh', 0.8);
  fx(85.5, 'live', 0.9);
  fx(88.3, 'whoosh', 0.7);
  fx(91.0, 'click');
  fx(91.2, 'whoosh', 0.6);
  fx(91.6, 'pop');
  fx(93.85, 'live');
  const send = B['owner.send'];
  const os = 1.12;
  return (t) => {
    a.at(t, 80.4, 83.4, { x: 170, y: 420 });
    b.at(t, 84.2, 87.9, { x: 170, y: 400 });
    c.at(t, 88.4, 91.5, { x: 150, y: 90 });
    d.at(t, 93.6, 97.0, { x: 170, y: 400 });
    const k = seg(t, 80.3, 81.4, out);
    const go = seg(t, 97.2, 97.9, inn);
    const p = K(t, [
      [80.0, { ry: -26, s: 1.12, y: 560 }],
      [83.0, { ry: -14, s: 1.14 }, soft],
      [84.0, { ry: -5, s: 1.2, y: 548 }, io],
      [88.2, { ry: -3, s: 1.22 }, soft],
      [89.2, { ry: -16, s: 1.06, y: 555 }, io],
      [91.4, {}],
      [92.4, { ry: -5, s: 1.2, y: 548 }, io],
      [97.2, { ry: -9 }, soft],
    ]);
    put(ph, {
      x: 1400 + (1 - k) * 600,
      ...p,
      y: p.y - go * 1120,
      rz: 1.2,
      fx: 195,
      fy: 390,
      o: clamp(k * 2),
    });
    const y = seg(t, 81.2, 83.0) * X.scroll;
    show(top, t < 83.05);
    top.style.transform = `translateY(${-y}px)`;
    flip(S, t);
    // the page scrolls on to the rest of the form, and the quote slides in over it
    const down = seg(t, 86.4, 87.3);
    const over = seg(t, 91.6, 92.0, out);
    if (down < 1) show(S[2][1], t >= 85.2);
    if (over < 1) show(S[3][1], t >= 86.4);
    S[2][1].style.transform = `translateY(${-down * 180.0}px)`;
    S[3][1].style.transform = `translateY(${(1 - down) * 180.0}px)`;
    S[4][1].style.transform = `translateY(${(1 - over) * 780}px)`;
    tap(
      t,
      [
        [83.2, { x: 300, y: 640, o: 0 }],
        [83.45, { o: 1 }],
        [83.95, X.job],
        [84.3, {}],
        [85.1, X.glass],
        [85.4, {}],
        [85.8, { o: 0 }],
        [92.3, { x: 280, y: 640 }],
        [92.6, { o: 1 }],
        [93.0, X.accept],
        [93.75, {}],
        [94.1, { o: 0 }],
      ],
      [84.0, 85.2, 93.1, 93.7],
    );
    const e = seg(t, 88.2, 89.1, out);
    const q = seg(t, 91.15, 91.8, inn);
    put(own, {
      x: 570 - (1 - e) * 800 + q * 700,
      y: 640,
      z: 60 - q * 300,
      s: os * (1 - 0.6 * q),
      ry: 8 + (1 - e) * 30 - q * 30,
      fx: box[2] / 2,
      fy: box[3] / 2,
      o: clamp(e * 2) * (1 - q),
    });
    hand(
      t,
      [
        [89.6, { x: 1000, y: 1040, o: 0 }],
        [89.8, { o: 1 }],
        [
          90.85,
          {
            x: 570 + (send[0] + 90 - box[0] - box[2] / 2) * os,
            y: 640 + (send[1] + 24 - box[1] - box[3] / 2) * os,
          },
        ],
        [91.2, {}],
        [91.4, { o: 0 }],
      ],
      [91.0],
      1.05,
    );
  };
});

// ================================================================ 10. running again
let run;
const START = 99.4;
scene(98.1, 116.1, (n) => {
  run = img(`loop/${String(window.LOOP[0]).padStart(4, '0')}.jpg`, n, 1920);
  const dim = shade(n, '#0d1424');
  const dark = shade(n, LEFT);
  const a = title(n, 'Your website was<br>never <i>broken</i>.', 104, { cls: 'w8' });
  const b = title(n, 'It only needed<br><i>winding</i>.', 112, { cls: 'w8' });
  const m = mark(n, 230);
  const w = title(n, '<span style="font-family:Instr;letter-spacing:-.02em">Eolian</span>', 160, {
    cls: 'w8',
  });
  const s = title(n, 'Bring the website <i>you have</i>.', 58, { cls: 'w8' });
  const u = el('url', n, 'eolian.app');
  const f = el('', n, 'FREE DURING THE OPEN BETA');
  Object.assign(f.style, {
    font: '500 19px Geist',
    letterSpacing: '.24em',
    color: '#f6f2ea',
    whiteSpace: 'nowrap',
  });
  for (let t = START; t < 108; t += 0.5) fx(t, 'tock', t > 107 ? 0.5 : 1);
  fx(START, 'live', 0.7);
  fx(107.6, 'whoosh', 0.8);
  return (t) => {
    run.style.transformOrigin = '72% 45%';
    run.style.transform = `scale(${1.03 + 0.07 * seg(t, 98, 108.5, (v) => v)})`;
    run.style.filter = `brightness(${0.42 + 0.6 * seg(t, START - 0.1, START + 1.2, soft)})`;
    const away = seg(t, 107.2, 108.1, soft);
    const come = seg(t, 98.1, 99.0, soft);
    op(run, t < 108.2 ? come : 0);
    op(dark, come * (1 - away) * 0.95);
    op(dim, away);
    a.at(t, 99.6, 102.7, { x: 130, y: 400 });
    b.at(t, 103.1, 106.9, { x: 130, y: 400 });
    m.at(t, 107.8);
    put(m, { x: 960, y: 262, s: 1 + 0.008 * (t - 108), fx: 115, fy: 115, o: t > 107.7 ? 1 : 0 });
    w.at(t, 108.3, 130, { x: 960, y: 392, c: 1 });
    s.at(t, 109.3, 130, { x: 960, y: 604, c: 1 });
    const q = seg(t, 110.6, 111.4, back);
    put(u, { x: 960, y: 790 + (1 - q) * 50, fx: u.offsetWidth / 2, fy: 46, o: clamp(q) });
    put(f, { x: 960, y: 900, fx: f.offsetWidth / 2, fy: 12, o: 0.62 * seg(t, 111.4, 112.2, soft) });
  };
});

let last = -1;
finish({ length: LENGTH, sections: SECTIONS, voice: VOICE }, async (t) => {
  if (t < 97.6 || t > 108.3) return;
  const at = Math.floor(Math.max(0, t - START) * 60 + 0.001) % 120;
  const f = window.LOOP.reduce((a, b) => (b <= at ? b : a), window.LOOP[0]);
  if (f === last) return;
  run.src = `art/loop/${String(f).padStart(4, '0')}.jpg`;
  await run.decode();
  last = f;
});
