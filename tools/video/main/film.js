/* eslint-disable no-undef -- a script for a bare page */
// The main film. render(seconds) draws any moment: no timers and no CSS animation. Cuts fall on
// bars of the music (2.4 s). Pictures come from art/ (made by prepare.py from the real screens).
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, k) => a + (b - a) * k;
const io = (v) => (v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2);
const soft = (v) => v * v * (3 - 2 * v);
const out = (v) => 1 - Math.pow(1 - v, 4);
const inn = (v) => v * v * v;
const back = (v) => 1 + 2.2 * Math.pow(v - 1, 3) + 1.2 * Math.pow(v - 1, 2);
const seg = (t, a, b, e = io) => e(clamp((t - a) / (b - a)));
/** Keyframes [time, {values}, ease into it]. Missing values keep the last one. */
function K(t, keys) {
  let prev = keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [at, v, e = io] = keys[i];
    const next = { ...prev, ...v };
    const from = keys[i][3] ?? keys[i - 1][0];
    if (t < at) {
      const k = e(clamp((t - from) / (at - from)));
      return Object.fromEntries(Object.keys(next).map((n) => [n, lerp(prev[n], next[n], k)]));
    }
    prev = next;
  }
  return { ...prev };
}
const el = (cls, parent, html, tag = 'div') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
};
const pics = [];
const img = (name, parent, w, h) => {
  const e = el('', parent, null, 'img');
  e.src = name.startsWith('data:') ? name : `art/${name}`;
  if (w) e.style.width = w + 'px';
  if (h) e.style.height = h + 'px';
  pics.push(e);
  return e;
};
const show = (e, on) => (e.style.visibility = on ? 'visible' : 'hidden');
const op = (e, o) => {
  e.style.opacity = o;
  show(e, o > 0.002);
};
/** Puts point (fx, fy) of an element at (x, y) of the picture, scaled and turned around it. */
function put(e, { x = 960, y = 540, z = 0, s = 1, rx = 0, ry = 0, rz = 0, fx = 0, fy = 0, o = 1 }) {
  e.style.transformOrigin = `${fx}px ${fy}px`;
  e.style.transform = `translate3d(${(x - fx).toFixed(3)}px,${(y - fy).toFixed(3)}px,${z.toFixed(2)}px) rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg) rotateZ(${rz.toFixed(3)}deg) scale(${s.toFixed(5)})`;
  op(e, o);
}
// one soft shadow, drawn once and stretched under everything that floats
const SHADOW = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 300;
  const g = c.getContext('2d');
  g.shadowColor = 'rgba(18,22,40,.55)';
  g.shadowBlur = 56;
  g.shadowOffsetX = 600;
  g.fillStyle = '#000';
  g.beginPath();
  g.roundRect(70 - 600, 70, 160, 160, 26);
  g.fill();
  return c.toDataURL();
})();
function shadow(parent, w, h, spread = 74, drop = 46, o = 0.62) {
  const e = el('shadow', parent);
  Object.assign(e.style, {
    left: -spread + 'px',
    top: -spread + drop + 'px',
    width: w + spread * 2 + 'px',
    height: h + spread * 2 + 'px',
    borderStyle: 'solid',
    borderWidth: '110px',
    borderImage: `url(${SHADOW}) 110 fill stretch`,
    opacity: o,
  });
  parent.prepend(e);
  return e;
}
function win(parent, addr, h = 800) {
  const W = el('win', parent);
  const H = h + (addr ? 44 : 0);
  Object.assign(W.style, { width: '1280px', height: H + 'px' });
  if (!addr) W.classList.add('bare');
  W.sh = shadow(W, 1280, H);
  const face = el('face', W);
  if (addr) W.addr = el('', el('bar', face, '<u></u>'), addr, 'span');
  W.view = el('view', face);
  W.pages = {};
  W.page = (name) => (W.pages[name] ??= img(name, W.view, 1280));
  /** Shows a page (scrolled by y); `mix` lays the next one over it. */
  W.set = (name, y = 0, mix, k = 0, y2 = 0) => {
    for (const [n, p] of Object.entries(W.pages)) {
      const on = n === name || (n === mix && k > 0);
      show(p, on);
      if (!on) continue;
      if (name === mix) k = 1;
      p.style.zIndex = n === mix ? 2 : 1;
      p.style.opacity = n === mix ? k : 1;
      p.style.transform = `translateY(${-(n === mix ? y2 : y)}px)`;
    }
  };
  return W;
}
function card(parent, name, w, h, o = {}) {
  const c = el('', parent);
  Object.assign(c.style, { width: w + 'px', height: h + 'px' });
  shadow(c, w, h, o.spread ?? 60, o.drop ?? 34, o.shade ?? 0.6);
  c.face = el('card', c);
  Object.assign(c.face.style, {
    position: 'absolute',
    inset: 0,
    borderRadius: (o.r ?? 20) + 'px',
    background: o.bg ?? '#fff',
  });
  if (name) c.pic = img(name, c.face, w, h + 1);
  return c;
}
/** A line of large type whose words rise from behind an edge. */
function title(parent, html, size, o = {}) {
  const e = el('t ' + (o.cls ?? ''), parent, html);
  e.style.fontSize = size + 'px';
  if (o.align) e.style.textAlign = o.align;
  const walk = (n) => {
    [...n.childNodes].forEach((c) => {
      if (c.nodeType === 3)
        c.replaceWith(
          ...c.textContent
            .split(/(\s+)/)
            .filter(Boolean)
            .map((w) => {
              if (!w.trim()) return document.createTextNode(' ');
              const m = document.createElement('span');
              m.className = 'm';
              el('', m, w, 'span');
              return m;
            }),
        );
      else if (c.tagName !== 'BR') walk(c);
    });
  };
  walk(e);
  const words = [...e.querySelectorAll('.m > span')];
  /** in at a, out at b */
  e.at = (t, a, b, pos) => {
    const on = t >= a && t < b + 0.5;
    show(e, on);
    if (!on) return;
    words.forEach((w, i) => {
      const k = seg(t, a + i * 0.075, a + i * 0.075 + 0.75, out);
      const q = seg(t, b + i * 0.02, b + i * 0.02 + 0.35, inn);
      w.style.transform = `translateY(${((1 - k) * 118 - q * 118).toFixed(2)}%)`;
    });
    e.style.transform = `translate(${pos.c ? pos.x - e.offsetWidth / 2 : pos.x}px,${pos.y}px)`;
  };
  return e;
}
const ARROW =
  '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.3 3-1.4-2.9-6.2h6.2z" fill="#0e1424" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
/** A cursor inside a window. path: K() keys of x, y, o; taps: times. */
function pointer(parent, kind = 'cur') {
  const ring = el('ring', parent);
  const c = el(kind, parent, kind === 'cur' ? ARROW : null);
  ring.style.zIndex = c.style.zIndex = 9;
  return (t, path, taps = [], size = 1) => {
    const p = K(t, path);
    const tap = taps.find((q) => t >= q - 0.1 && t < q + 0.5);
    const press = tap == null ? 0 : Math.sin(clamp((t - tap + 0.1) / 0.28) * Math.PI);
    c.style.transform = `translate(${p.x}px,${p.y}px) scale(${size * (1 - 0.2 * press)})`;
    op(c, clamp(p.o));
    const k = tap == null ? 1 : clamp((t - tap) / 0.5);
    ring.style.transform = `translate(${p.x}px,${p.y}px) scale(${size * (0.3 + out(k) * 1.2)})`;
    op(ring, tap == null || t < tap ? 0 : 1 - k);
  };
}
const FX = [];
const fx = (t, name, g) => FX.push(g == null ? [t, name] : [t, name, g]);

// ---------------------------------------------------------------- time
const SECTIONS = {
  open: [0, 4],
  mess: [4, 6],
  name: [6, 8],
  ask: [8, 10],
  build: [10, 14],
  ask2: [14, 17],
  draft: [17, 22],
  touch: [22, 27],
  rules: [27, 33],
  book: [33, 39],
  safe: [39, 44],
  end: [44, 50],
};
const VOICE = {
  open1: 1.3,
  open2: 5.0,
  mess: 9.9,
  name: 14.7,
  ask1: 19.5,
  build1: 24.7,
  build2: 29.4,
  ask2: 33.9,
  draft1: 41.1,
  draft2: 44.9,
  draft3: 48.2,
  touch1: 53.1,
  touch2: 57.6,
  rule1: 65.1,
  rule2: 68.5,
  rule3: 73.0,
  book1: 79.5,
  book2: 82.9,
  book3: 90.0,
  safe1: 94.0,
  safe2: 99.4,
  end1: 106.3,
  end2: 109.7,
  end3: 114.4,
};
const LENGTH = 120;

// ---------------------------------------------------------------- the air: ground colour and wind
const root = document.getElementById('root');
const GROUND = [
  [0, [13, 20, 36]],
  [18.7, [13, 20, 36]],
  [19.3, [239, 234, 225]],
  [33.6, [239, 234, 225]],
  [34.4, [226, 233, 240]],
  [52.8, [226, 233, 240]],
  [53.6, [240, 230, 219]],
  [64.35, [240, 230, 219]],
  [65.05, [13, 20, 36]],
  [78.8, [13, 20, 36]],
  [79.6, [236, 226, 212]],
  [93.4, [236, 226, 212]],
  [94.2, [225, 231, 236]],
  [104.75, [225, 231, 236]],
  [105.4, [13, 20, 36]],
];
const air = el('air', root, null, 'canvas');
air.width = 1920;
air.height = 1080;
const GUSTS = [
  [12.75, 1.7],
  [23.3, 1.8],
  [39.45, 1.5],
  [50.6, 1.6],
  [62.6, 1.4],
  [78.4, 1.5],
  [104.8, 1.4],
];
GUSTS.forEach(([t]) => fx(t - 0.15, 'gust'));
let S = 11;
const rnd = (a = 0, b = 1) => {
  S = (S * 16807) % 2147483647;
  return a + (b - a) * (S / 2147483647);
};
const STREAKS = Array.from({ length: 46 }, () => ({
  y: rnd(40, 1040),
  a: rnd(20, 90),
  w: rnd(0.8, 3.4),
  p: rnd(0, 6),
  v: rnd(0.75, 1.35),
  d: rnd(0, 0.3),
  l: rnd(0.22, 0.6),
}));
const wave = (x, i, t) =>
  Math.sin(x / 330 + t * 0.6 + i * 0.2) * 84 + Math.sin(x / 140 - t * 0.35 + i * 0.5) * 16;
const front = el('air', root, null, 'canvas');
front.width = 1920;
front.height = 1080;
front.style.zIndex = 50;
function drawAir(t) {
  let i = GROUND.findIndex(([a]) => a > t);
  if (i < 0) i = GROUND.length - 1;
  const [a, c] = GROUND[Math.max(0, i - 1)];
  const [b, d] = GROUND[i];
  const k = soft(clamp((t - a) / (b - a || 1)));
  const g = air.getContext('2d');
  const paint = (rgb) => {
    const light = rgb[0] > 120;
    const grad = g.createRadialGradient(900, 380, 100, 960, 540, 1300);
    grad.addColorStop(0, `rgb(${rgb.map((v) => Math.min(255, v + 12))})`);
    grad.addColorStop(1, `rgb(${rgb.map((v) => Math.max(0, v - (light ? 14 : 5)))})`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 1920, 1080);
    g.lineWidth = 1.6;
    for (let n = 0; n < 18; n++) {
      g.strokeStyle = light
        ? `rgba(0,110,190,${0.03 + 0.085 * Math.sin((n / 17) * Math.PI)})`
        : `rgba(0,166,255,${0.05 + 0.17 * Math.sin((n / 17) * Math.PI)})`;
      g.beginPath();
      for (let x = -20; x <= 1940; x += 24) g.lineTo(x, 700 + n * 21 + wave(x, n, t));
      g.stroke();
    }
  };
  let light;
  if (Math.abs(c[0] - d[0]) > 100) {
    // night and day do not mix into grey: the wind carries the new one across
    light = d[0] > 120;
    paint(c);
    if (k > 0) {
      g.save();
      g.beginPath();
      g.moveTo(-10, -10);
      for (let y = -10; y <= 1100; y += 30)
        g.lineTo(lerp(-700, 2300, k) + (1080 - y) * 0.42 + Math.sin(y / 190 + t * 5) * 46, y);
      g.lineTo(-10, 1100);
      g.clip();
      paint(d);
      g.restore();
    }
  } else {
    const rgb = c.map((v, n) => Math.round(lerp(v, d[n], k)));
    light = rgb[0] > 120;
    paint(rgb);
  }
  const f = front.getContext('2d');
  f.clearRect(0, 0, 1920, 1080);
  f.lineCap = 'round';
  for (const [t0, len] of GUSTS) {
    if (t < t0 || t > t0 + len) continue;
    const p = (t - t0) / len;
    STREAKS.forEach((s) => {
      const h = clamp((p - s.d) / (1 - s.d)) * s.v * 1.75;
      const tail = h - s.l;
      f.beginPath();
      let first = true;
      for (let q = Math.max(0, tail); q <= Math.min(1.05, h); q += 0.012) {
        const x = -60 + q * 2060;
        const y = s.y + Math.sin(q * 4.2 + s.p) * s.a - q * 60;
        if (first) f.moveTo(x, y);
        else f.lineTo(x, y);
        first = false;
      }
      f.lineWidth = s.w;
      f.strokeStyle = light
        ? `rgba(0,140,225,${0.42 * Math.sin(p * Math.PI)})`
        : `rgba(120,205,255,${0.5 * Math.sin(p * Math.PI)})`;
      f.stroke();
    });
  }
}

const scenes = [];
/** A scene lives between two moments; build() returns its draw(t). */
const scene = (from, to, build, cls = '') => {
  const node = el('scene ' + cls, root);
  scenes.push({ from, to, node, draw: build(node) });
};
const LOGO =
  '<path d="M6 24C8 12 26 7 58 5C52 15 36 21 16 24C11 25 8 25 6 24Z"/><path fill="#00a6ff" d="M6 25C14 17 30 14 46 13C52 11 56 8 58 5C56 18 42 25 26 26C14 27 9 28 6 25Z"/><path d="M14 31H42C30 36 22 38 16 44C12 48 14 54 20 58C10 55 6 46 10 40C12 36 14 33 14 31Z"/><path fill="#00a6ff" d="M42 31L38 41C30 41 22 44 20 50C20 54 22 57 24 58C16 54 14 46 22 40C28 35 36 32 42 31Z"/><path d="M60 44C58 54 46 61 32 61C28 61 24 60 20 58C36 58 52 54 60 44Z"/><path fill="#00a6ff" d="M60 44C52 52 40 54 28 54C24 54 22 52 22 50C34 52 50 50 60 44Z"/>';
function mark(parent, size) {
  const e = el(
    '',
    parent,
    `<svg viewBox="0 0 64 64" fill="#f6f2ea" style="width:${size}px;height:${size}px;overflow:visible">${LOGO}</svg>`,
  );
  const p = [...e.querySelectorAll('path')];
  /** the ribbons blow in and settle */
  e.at = (t, a) =>
    p.forEach((q, i) => {
      const k = seg(t, a + i * 0.09, a + i * 0.09 + 1.1, out);
      q.setAttribute(
        'transform',
        `translate(${(1 - k) * -(70 + i * 16)} ${(1 - k) * (i - 2.5) * 12}) rotate(${(1 - k) * (i % 2 ? 22 : -18)} 32 32)`,
      );
      q.setAttribute('opacity', clamp(k * 1.4));
    });
  return e;
}

// ================================================================ 1. the wheel
let pot;
scene(0, 14.4, (n) => {
  pot = img('wheel/0001.jpg', n, 1920);
  const blur = img('pot-blur.jpg', n, 1920);
  const dim = el('', n);
  Object.assign(dim.style, { width: '1920px', height: '1080px', background: '#0d1424' });
  const a = title(n, 'You make<br>beautiful <i>things</i>.', 112, { cls: 'w8' });
  const b = title(n, 'Running a website<br>was never <i>the plan</i>.', 92, { cls: 'w8' });
  return (t) => {
    show(pot, t < 10.4);
    op(blur, seg(t, 9.5, 10.3, soft));
    blur.style.transform = pot.style.transform = `scale(${1 + 0.05 * seg(t, 8, 14.4, soft)})`;
    op(dim, Math.max(1 - seg(t, 0, 1.4, soft), seg(t, 13.2, 14.3, soft)));
    a.at(t, 1.2, 4.3, { x: 130, y: 390 });
    b.at(t, 4.95, 8.9, { x: 130, y: 400 });
  };
});

// ================================================================ 2. everything a website used to ask of you
const JUNK = [
  [
    'Updates',
    [
      ['37 plugins', '14'],
      ['Theme', '1'],
      ['Core', '1'],
    ],
  ],
  [
    'Settings',
    [
      ['General', ''],
      ['Permalinks', ''],
      ['Media', ''],
    ],
  ],
  [
    'Security',
    [
      ['Password expired', '!'],
      ['Two failed logins', '2'],
    ],
  ],
  [
    'Appearance',
    [
      ['Widgets', ''],
      ['Menus', ''],
      ['Theme options', ''],
    ],
  ],
  ['Backup', [['Last backup failed', '!']]],
  [
    'License',
    [
      ['Expires in 3 days', '!'],
      ['Renew now', ''],
    ],
  ],
  [
    'Page builder',
    [
      ['Section', ''],
      ['Row', ''],
      ['Column', ''],
      ['Module', ''],
    ],
  ],
  [
    'Cache',
    [
      ['Clear all caches', ''],
      ['Clear again', ''],
    ],
  ],
  [
    'Users',
    [
      ['Roles', ''],
      ['Capabilities', ''],
    ],
  ],
  [
    'Notices',
    [
      ['Please rate us', '9'],
      ['Upgrade to Pro', '1'],
    ],
  ],
  [
    'Forms',
    [
      ['Spam', '212'],
      ['Entries', '3'],
    ],
  ],
  [
    'Database',
    [
      ['Optimize tables', ''],
      ['Repair', '!'],
    ],
  ],
  [
    'Shortcodes',
    [
      ['[gallery id=3]', ''],
      ['[slider]', ''],
    ],
  ],
  [
    'Tools',
    [
      ['Import', ''],
      ['Export', ''],
      ['Site health', '6'],
    ],
  ],
];
scene(9.6, 15, (n) => {
  const cards = Array.from({ length: 30 }, (_, i) => {
    const [h, rows] = JUNK[i % JUNK.length];
    const c = el('', n);
    const w = 350 + (i % 3) * 40;
    c.style.width = w + 'px';
    const f = el(
      'junk',
      c,
      `<h6>${h}</h6>${rows.map(([a, b]) => `<p>${a}${b ? `<b>${b}</b>` : '<s></s>'}</p>`).join('')}`,
    );
    f.style.position = 'relative';
    shadow(c, w, f.offsetHeight, 50, 24, 0.7);
    const ring = i / 30;
    const t0 = 9.75 + Math.pow(ring, 0.72) * 2.35;
    if (i % 2 === 0) fx(t0, 'paper', 0.5 + ring);
    return {
      c,
      w,
      h: f.offsetHeight,
      x: 960 + Math.cos(i * 2.4) * (40 + 760 * Math.sqrt(rnd())),
      y: 540 + Math.sin(i * 2.4) * (20 + 400 * Math.sqrt(rnd())),
      z: -500 + i * 26,
      rz: rnd(-9, 9),
      ry: rnd(-14, 14),
      t0,
    };
  });
  return (t) =>
    cards.forEach((q) => {
      const k = seg(t, q.t0, q.t0 + 0.5, back);
      const a = 12.75 + ((q.x + 200) / 2300) * 0.5;
      const g = seg(t, a, a + 0.95, inn);
      const shake = seg(t, 12.1, 12.8) * (1 - g) * Math.sin(t * 34 + q.x) * 2.4;
      put(q.c, {
        x: q.x + g * 2600 + shake * 2,
        y: q.y - g * (200 + q.z * 0.4) + (1 - k) * 90,
        z: q.z + g * 500,
        s: 0.86 + 0.14 * k,
        rz: q.rz + shake + g * 70,
        ry: q.ry + g * 90,
        fx: q.w / 2,
        fy: q.h / 2,
        o: clamp(k * 2) * (g < 1 ? 1 : 0),
      });
    });
});

// ================================================================ 3. the name
scene(
  13.9,
  19.6,
  (n) => {
    const m = mark(n, 250);
    const w = title(n, '<span style="font-family:Instr;letter-spacing:-.02em">Eolian</span>', 176);
    const s = title(n, 'A website with <i>no admin panel</i>.', 58);
    fx(14.2, 'whoosh');
    return (t) => {
      m.at(t, 13.95);
      const q = seg(t, 18.35, 18.8, inn);
      put(m, {
        x: 960,
        y: 330 - q * 60,
        s: 1 + 0.02 * (t - 14) + q * 0.1,
        fx: 125,
        fy: 125,
        o: 1 - q,
      });
      w.at(t, 14.6, 18.4, { x: 960, y: 480, c: 1 });
      s.at(t, 15.6, 18.6, { x: 960, y: 712, c: 1 });
    };
  },
  'dark',
);

// ================================================================ 4. the request
const SEND =
  '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V4M5 11l7-7 7 7"/></svg>';
const ASK =
  'Make a website for my pottery studio. A small shop, my classes, and the opening hours.';
scene(19, 24.9, (n) => {
  const h = title(n, 'Say what you <i>need</i>.', 104);
  const c = el('', n);
  Object.assign(c.style, { width: '1240px', height: '230px' });
  shadow(c, 1240, 230, 74, 40, 0.42);
  const p = el('pill abs', c, `<span></span><em></em><b>${SEND}</b>`);
  const words = p.querySelector('span');
  const cur = pointer(n);
  const T0 = 20.1;
  const T1 = 22.75;
  for (let i = 0; i < ASK.length; i += 2) fx(T0 + (i / ASK.length) * (T1 - T0), 'key', 0.6);
  fx(23.15, 'click');
  return (t) => {
    h.at(t, 19.35, 23.1, { x: 960, y: 268, c: 1 });
    words.textContent = ASK.slice(0, Math.floor(clamp((t - T0) / (T1 - T0)) * ASK.length));
    p.querySelector('em').style.opacity = t > T0 && t < T1 ? 1 : Math.floor(t * 2) % 2;
    const a = seg(t, 19.4, 20.3, out);
    const g = seg(t, 23.3, 24.2, inn);
    p.querySelector('b').style.transform =
      `scale(${1 - 0.14 * Math.sin(clamp((t - 23.05) / 0.3) * Math.PI)})`;
    put(c, {
      x: 960 + g * 200,
      y: 570 + (1 - a) * 160 - g * 40,
      z: g * 1500,
      s: 1 + 0.008 * (t - 20),
      rx: (1 - a) * -24,
      ry: g * -28,
      rz: g * -5,
      fx: 620,
      fy: 115,
      o: a * (1 - seg(t, 23.75, 24.15, soft)),
    });
    cur(
      t,
      [
        [22.2, { x: 1750, y: 960, o: 0 }],
        [22.5, { o: 1 }],
        [23.0, { x: 1512, y: 622 }],
        [23.3, {}],
        [23.6, { o: 0 }],
      ],
      [23.15],
    );
  };
});

// ================================================================ 5. the page puts itself together
const BOX = window.BOXES;
scene(23.9, 34.4, (n) => {
  const sheet = el('', n);
  sheet.style.transformStyle = 'preserve-3d';
  const H = 1720;
  Object.assign(sheet.style, { width: '1280px', height: H + 'px' });
  const base = el('abs', sheet);
  shadow(base, 1280, H, 90, 60, 0.5);
  Object.assign(el('abs', base).style, {
    width: '1280px',
    height: H + 'px',
    background: '#f3ede3',
    borderRadius: '16px',
  });
  const pieces = [];
  const piece = (name, src, t0, o = {}) => {
    const [x, y, w, h] = BOX['site.' + name];
    const e = el('abs', sheet);
    Object.assign(e.style, {
      left: x + 'px',
      top: y + 'px',
      width: w + 'px',
      height: Math.min(h, H - y) + 'px',
      borderRadius: (o.r ?? 0) + 'px',
      overflow: 'hidden',
    });
    if (o.whole) img(src, e, w);
    else
      Object.assign(img(src, e, 1280).style, {
        position: 'absolute',
        left: -x + 'px',
        top: -y + 'px',
      });
    pieces.push({
      e,
      t0,
      dx: o.dx ?? 0,
      dy: o.dy ?? 0,
      z: o.z ?? 700,
      ry: o.ry ?? 0,
      rx: o.rx ?? 0,
      cx: w / 2,
      cy: h / 2,
    });
    fx(t0 + 0.42, o.big ? 'pop' : 'tick', o.big ? 0.9 : 1);
  };
  const N = 'site-notext.jpg';
  piece('hero', N, 24.35, { r: 22, z: 1100, dx: -300, ry: 50, rx: -20, big: 1 });
  piece('nav', N, 24.75, { z: 500, dy: -260, rx: 60 });
  piece('h1', 'piece-h1.png', 25.0, { whole: 1, dx: -640, z: 600, ry: 40 });
  piece('sub', 'piece-herop.png', 25.3, { whole: 1, dx: -500, z: 420 });
  piece('cta', 'piece-go.png', 25.55, { whole: 1, z: 800, big: 1 });
  piece('shopTitle', N, 25.85, { dx: -500, z: 300 });
  piece('card1', N, 26.1, { r: 18, dx: -500, dy: 300, z: 700, ry: 60, big: 1 });
  piece('card2', N, 26.4, { r: 18, dy: 500, z: 900, rx: -60, big: 1 });
  piece('card3', N, 26.7, { r: 18, dx: 500, dy: 300, z: 700, ry: -60, big: 1 });
  piece('classTitle', N, 27.0, { dx: -500, z: 300 });
  piece('row1', N, 27.2, { dx: -600, z: 240 });
  piece('row2', N, 27.4, { dx: -600, z: 240 });
  piece('book', N, 27.45, { r: 22, dx: 600, z: 500, ry: -40, big: 1 });
  piece('row3', N, 27.6, { dx: -600, z: 240 });
  const w = win(n, 'nora-clay-1612ce.eolian.fyi');
  w.page('site-full.jpg');
  const lamp = el('', w.addr.parentNode);
  const okay = card(n, 'your-call.png', 399, 172, { r: 16 });
  const tag = el(
    'tag',
    n,
    '<span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:#1f9d61;margin-right:14px"></span>Your studio is online',
  );
  tag.style.background = '#0e1424';
  tag.style.color = '#fff';
  const cur = pointer(n);
  fx(29.9, 'whoosh', 0.7);
  fx(31.3, 'click');
  fx(31.45, 'live');
  void lamp;
  return (t) => {
    const c = K(t, [
      [23.9, { fx: 640, fy: 330, s: 0.86, rx: 34, rz: -11, ry: 0, y: 560 }],
      [25.9, { fy: 420, s: 0.8, rx: 30, rz: -9 }, soft],
      [27.7, { fy: 1080, s: 0.74, rx: 26, rz: -6 }, soft],
      [28.0, {}],
      [29.5, { fy: 400, s: 1.12, rx: 0, rz: 0, y: 562 }, io],
    ]);
    const docked = t >= 29.5;
    put(sheet, { x: 960, ...c, o: docked ? 0 : 1 });
    if (!docked) {
      op(base, seg(t, 24.1, 24.7, soft));
      pieces.forEach((p) => {
        const k = seg(t, p.t0, p.t0 + 0.95, out);
        const q = 1 - k;
        p.e.style.transform = `translate3d(${p.dx * q}px,${p.dy * q}px,${p.z * q + 1}px) rotateX(${p.rx * q}deg) rotateY(${p.ry * q}deg)`;
        op(p.e, clamp(k * 1.7));
      });
    }
    // the same page, now inside a browser window
    const f = seg(t, 28.9, 29.2, soft);
    const e = K(t, [
      [29.5, { s: 1.12, fy: 444, y: 562 }],
      [33.4, { s: 1.17 }, soft],
      [34.25, { y: -700 }, inn],
    ]);
    w.set('site-full.jpg', 0);
    put(w, {
      x: 960,
      y: docked ? e.y : c.y,
      s: docked ? e.s : c.s,
      fx: 640,
      fy: docked ? 444 : c.fy + 44,
      rx: docked ? 0 : c.rx,
      rz: docked ? 0 : c.rz,
      o: f,
    });
    w.addr.style.background = t > 31.4 ? '#d9f0e3' : '#f0ede7';
    const a = seg(t, 29.7, 30.4, out);
    const b = seg(t, 31.45, 32.0, inn);
    put(okay, {
      x: 1420 + (1 - a) * 500,
      y: 760 - b * 120,
      z: 120,
      s: 1.45 * (1 - b * 0.3),
      ry: (1 - a) * -40,
      fx: 199,
      fy: 86,
      o: a * (1 - b),
    });
    cur(
      t,
      [
        [30.2, { x: 1800, y: 1040, o: 0 }],
        [30.5, { o: 1 }],
        [31.1, { x: 1560, y: 838 }],
        [31.6, {}],
        [31.9, { o: 0 }],
      ],
      [31.3],
      1.1,
    );
    const k = seg(t, 31.6, 32.3, back);
    put(tag, {
      x: 960,
      y: 1000 + (1 - k) * 60,
      s: 1.15,
      fx: tag.offsetWidth / 2,
      fy: 28,
      o: clamp(k) * (1 - seg(t, 33.4, 33.8, soft)),
    });
  };
});

// ================================================================ 6. a week later: ask again, see the draft, publish
const CHANGE = 28;
scene(33.7, 53.6, (n) => {
  const w = win(n, 'eolian.app');
  for (const p of ['dash.jpg', 'waiting.jpg', 'review.jpg']) w.page(p);
  const [bx, by, bw, bh] = window.CROPS.ask;
  const typed = Array.from({ length: CHANGE }, (_, i) => {
    const e = img(`ask/${String(i + 1).padStart(2, '0')}.jpg`, w.view, bw, bh);
    Object.assign(e.style, { left: bx + 'px', top: by + 'px', zIndex: 3 });
    return e;
  });
  const cur = pointer(w.view);
  const week = title(n, 'Next <i>week</i>…', 96);
  const before = card(n, 'before.jpg', 390, 576, { r: 26 });
  const after = card(n, 'after.jpg', 390, 576, { r: 26 });
  const glow = el('abs', after);
  Object.assign(glow.style, {
    left: '22px',
    top: '82px',
    width: '218px',
    height: '50px',
    borderRadius: '30px',
    border: '4px solid #00a6ff',
  });
  const la = title(n, 'Before', 64);
  const lb = title(n, '<i>After</i>', 72);
  const okay = card(n, 'your-call.png', 399, 172, { r: 16 });
  const hand = pointer(n);
  const site = win(n, 'nora-clay-1612ce.eolian.fyi');
  site.page('site-sunday.jpg');
  const T0 = 36.1;
  const T1 = 38.5;
  for (let i = 0; i < CHANGE; i++) fx(T0 + (i / CHANGE) * (T1 - T0), 'key', 0.7);
  fx(35.75, 'click');
  fx(39.25, 'click');
  fx(43.55, 'click');
  fx(44.0, 'whoosh');
  fx(48.4, 'whoosh', 0.7);
  fx(50.45, 'click');
  fx(50.6, 'live');
  const A = window.BOXES['dash.ask'];
  const B = window.BOXES['dash.send'];
  const R = window.BOXES['waiting.review'];
  return (t) => {
    week.at(t, 34.2, 35.2, { x: 960, y: 60, c: 1 });
    const banner = seg(t, 40.7, 41.1, soft);
    w.set(
      t < 41.2 ? 'dash.jpg' : 'waiting.jpg',
      0,
      t < 41.2 ? 'waiting.jpg' : 'review.jpg',
      t < 41.2 ? banner : seg(t, 43.65, 43.9, soft),
    );
    const i = Math.floor(((t - T0) / (T1 - T0)) * CHANGE);
    typed.forEach((e, k) => show(e, t < 40.75 && k === Math.min(CHANGE - 1, i)));
    const c = K(t, [
      [33.8, { fx: 640, fy: 422, s: 0.98, y: 1660, ry: 0, rx: 26, o: 1 }],
      [34.9, { y: 640, rx: 6 }, out],
      [35.05, {}],
      [35.9, { fx: 640, fy: 700, s: 2.05, y: 600, rx: 0 }, io],
      [38.7, { s: 2.14 }, soft],
      [39.4, {}],
      [40.4, { fy: 422, s: 1.12, y: 545 }, io],
      [41.0, {}],
      [41.9, { fx: 640, fy: 160, s: 1.45, y: 400 }, io],
      [43.6, { s: 1.48 }, soft],
      [44.7, { fy: 200, s: 1.3, y: 470, rx: 8, o: 0 }, io, 43.95],
    ]);
    put(w, { x: 960, ...c });
    cur(
      t,
      [
        [34.9, { x: 900, y: 560, o: 0 }],
        [35.1, { o: 1 }],
        [35.7, { x: A[0] + 90, y: A[1] + 26 }],
        [36.0, {}],
        [36.6, { x: A[0] + 180, y: A[1] + 66 }],
        [38.6, {}],
        [39.15, { x: B[0] + 20, y: B[1] + 20 }],
        [40.6, {}],
        [41.4, { x: 900, y: 300 }],
        [42.3, {}],
        [43.4, { x: R[0] + 44, y: R[1] + 24 }],
        [43.8, {}],
        [44, { o: 0 }],
      ],
      [35.75, 39.25, 43.55],
      0.72,
    );
    // before and after come out of the screen
    const o = seg(t, 44.0, 45.1, out);
    const lead = seg(t, 45.75, 46.4);
    const go = seg(t, 48.2, 49.3);
    const done = seg(t, 50.62, 51.0, inn);
    // they start exactly where the review screen shows them
    const from = (b) => ({
      x: 960 + (b[0] + b[2] / 2 - c.fx) * c.s,
      y: c.y + (b[1] + b[3] / 2 + 44 - c.fy) * c.s,
    });
    const p0 = from(window.BOXES['review.before']);
    const p1 = from(window.BOXES['review.after']);
    const lift = clamp((t - 43.95) / 0.05);
    put(before, {
      x: lerp(p0.x, 610, o) - go * 520,
      y: lerp(p0.y, 580, o),
      z: (-80 + (1 - lead) * 120) * o - go * 300,
      s: lerp(c.s, 1.4 - 0.05 * lead, o),
      ry: 14 * o,
      rx: c.rx * (1 - o),
      fx: 195,
      fy: 288,
      o: lift * (1 - 0.45 * lead) * (1 - go),
    });
    put(after, {
      x: lerp(p1.x, 1310, o) - go * 610 + done * 130,
      y: lerp(p1.y, 580, o),
      z: (-80 + lead * 150) * o,
      s: lerp(c.s, 1.4 - 0.06 * (1 - lead), o),
      ry: -14 * o + go * 26 + done * 78,
      rx: c.rx * (1 - o),
      fx: 195,
      fy: 288,
      o: lift * lerp(1, 0.55 + 0.45 * lead, seg(t, 44.75, 45.3)) * (done < 1 ? 1 : 0),
    });
    op(glow, lead * (1 - seg(t, 47.7, 48.2)) * (0.65 + 0.35 * Math.sin(t * 7)));
    la.at(t, 45.0, 47.9, { x: 610, y: 62, c: 1 });
    lb.at(t, 46.0, 47.9, { x: 1310, y: 54, c: 1 });
    const a = seg(t, 48.4, 49.2, out);
    const b = seg(t, 50.6, 51.1, inn);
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
        [49.0, { x: 1760, y: 980, o: 0 }],
        [49.3, { o: 1 }],
        [50.2, { x: 1430, y: 655 }],
        [50.8, {}],
        [51, { o: 0 }],
      ],
      [50.45],
      1.15,
    );
    site.set('site-sunday.jpg');
    const q = seg(t, 51.0, 51.95, out);
    put(site, {
      x: 830 + 130 * q,
      y: 560,
      s: 0.86 + 0.3 * q + 0.012 * (t - 51),
      ry: (1 - q) * -88,
      fx: 640,
      fy: 422,
      o: (t >= 51 ? 1 : 0) * (1 - seg(t, 52.9, 53.4, soft)),
    });
  };
});

// ================================================================ 7. touch
scene(52.7, 65.3, (n) => {
  const w = win(n, 'eolian.app');
  const steps = [
    [0, 'touch-0.jpg'],
    [55.05, 'touch-1.jpg'],
    [58.2, 'touch-2.jpg'],
    [58.8, 'touch-3.jpg'],
    [59.4, 'touch-4.jpg'],
    [60.6, 'touch-c1.jpg'],
    [61.2, 'touch-c2.jpg'],
    [61.8, 'touch-c3.jpg'],
  ];
  steps.forEach(([, p]) => w.page(p));
  const live = win(n, 'nora-clay-1612ce.eolian.fyi');
  live.page('final-live.jpg');
  const cur = pointer(w.view);
  const h = title(n, 'Or just <i>touch</i> it.', 96);
  const H1 = window.BOXES['touch.h1'];
  const P = window.BOXES['touch.bigger'];
  const C = window.BOXES['touch.colour'];
  const taps = steps.slice(1).map(([t]) => t - 0.06);
  taps.forEach((t) => fx(t, 'click', 0.9));
  [58.2, 58.8, 59.4].forEach((t) => fx(t, 'pop', 0.7));
  [60.6, 61.2, 61.8].forEach((t) => fx(t, 'tick', 1.2));
  return (t) => {
    h.at(t, 53.1, 55.6, { x: 960, y: 44, c: 1 });
    const i = steps.findLastIndex(([a]) => t >= a);
    w.set(
      steps[Math.max(0, i - 1)][1],
      0,
      steps[i][1],
      i ? seg(t, steps[i][0], steps[i][0] + 0.16, soft) : 0,
    );
    const c = K(t, [
      [52.8, { fx: 640, fy: 422, s: 0.96, y: 1000, rx: 24, o: 0, ry: 0 }],
      [53.7, { o: 1, y: 660, rx: 8 }, out],
      [55.4, { s: 1.0, rx: 6 }, soft],
      [56.8, { fx: 660, fy: 350, s: 1.46, y: 500, rx: 0 }, io],
      [62.2, { s: 1.5, fx: 655 }, soft],
      [63.2, { s: 1.2, y: 330, o: 0 }, io, 62.45],
    ]);
    put(w, { x: 960, ...c });
    cur(
      t,
      [
        [53.6, { x: 980, y: 640, o: 0 }],
        [53.9, { o: 1 }],
        [54.9, { x: H1[0] + 200, y: H1[1] + 70 }],
        [55.6, {}],
        [57.8, { x: P[0] + 20, y: P[1] + 22 }],
        [59.5, {}],
        [60.35, { x: C[0] + 16, y: C[1] + 16 }],
        [61.9, {}],
        [62.5, { x: C[0] - 60, y: C[1] + 90, o: 0 }],
      ],
      taps,
      0.85,
    );
    live.set('final-live.jpg');
    const q = seg(t, 62.6, 63.6, out);
    put(live, {
      x: 960,
      y: 560 + (1 - q) * 1150,
      s: 1.05 + 0.13 * q + 0.012 * (t - 63),
      rx: (1 - q) * -26,
      fx: 640,
      fy: 422,
      o: (q > 0 ? 1 : 0) * (1 - seg(t, 64.35, 64.75, soft)),
    });
  };
});

// ================================================================ 8. the rules
scene(
  64.7,
  79.7,
  (n) => {
    const a = title(n, 'AI can get<br>carried <i>away</i>.', 104);
    const b = title(n, 'So you set<br>the <i>rules</i>.', 104);
    const c = title(n, 'Eolian says <i>no</i>.', 104);
    const draft = card(n, 'draft-ship.jpg', 390, 576, { r: 26, shade: 1 });
    const hi = el('abs', draft);
    const [hx, hy, hw, hh] = window.CROPS.ship;
    Object.assign(hi.style, {
      left: hx + 'px',
      top: hy + 'px',
      width: hw + 'px',
      height: hh + 'px',
      background: '#ff5a3c',
      mixBlendMode: 'multiply',
      opacity: 0.5,
      borderRadius: '6px',
      transformOrigin: '0 0',
    });
    const [rw, rh] = window.CROPS.rule;
    const rule = card(n, 'rule.png', rw, rh, { r: 16, shade: 1 });
    const [fw, fh] = window.CROPS.finding;
    const find = card(n, 'finding.png', fw, fh, { r: 14, shade: 1 });
    const off = card(n, 'publish-off.png', 399, 173, { r: 16, shade: 1 });
    const flash = el('', n);
    Object.assign(flash.style, {
      width: '1920px',
      height: '1080px',
      background: 'radial-gradient(circle at 62% 50%,rgba(255,90,60,.5),rgba(255,90,60,0) 62%)',
    });
    fx(65.3, 'whoosh', 0.8);
    fx(69.55, 'pop', 1.3);
    fx(69.5, 'whoosh', 0.7);
    fx(73.75, 'thud');
    fx(74.6, 'pop', 0.8);
    fx(76.0, 'tick', 1.4);
    return (t) => {
      a.at(t, 65.2, 68.2, { x: 150, y: 400 });
      b.at(t, 68.5, 72.6, { x: 150, y: 250 });
      c.at(t, 73.7, 78.3, { x: 130, y: 210 });
      const k = seg(t, 65.2, 66.3, out);
      const hit = seg(t, 73.7, 74.0, out);
      const jolt =
        t > 73.72 && t < 74.5 ? Math.sin((t - 73.72) * 46) * Math.exp(-(t - 73.72) * 6) : 0;
      const go = seg(t, 78.4, 79.1, inn);
      const lunge = K(t, [
        [72.9, { v: 0 }],
        [73.4, { v: -0.25 }, soft],
        [73.72, { v: 1 }, inn],
        [74.3, { v: 0.25 }, out],
      ]).v;
      put(draft, {
        x: 1370 + (1 - k) * 700 + jolt * 26 + go * 900,
        y: 550 - (t - 66) * 1.4,
        z: lunge * 260,
        s: 1.55,
        ry: -13 + 0.5 * (t - 66) + (1 - k) * -40,
        rz: jolt * 1.6,
        fx: 195,
        fy: 288,
        o: clamp(k * 2) * (1 - go),
      });
      hi.style.transform = `scaleX(${seg(t, 66.7, 67.5)})`;
      const r = seg(t, 69.3, 70.2, out);
      const away = seg(t, 74.0, 74.7, inn);
      put(rule, {
        x: 150 + (1 - r) * -700,
        y: 600 - away * 30,
        z: 60,
        s: 2.35,
        ry: 10 * (1 - r) + 3,
        fx: 0,
        fy: rh / 2,
        o: clamp(r * 2) * (1 - away),
      });
      const f = seg(t, 74.5, 75.3, out);
      put(find, {
        x: 130,
        y: 450 + (1 - f) * 90,
        z: 40,
        s: 900 / fw,
        fx: 0,
        fy: 0,
        o: clamp(f * 2) * (1 - go),
      });
      const p = seg(t, 75.8, 76.6, out);
      put(off, {
        x: 130,
        y: 610 + (1 - p) * 90,
        z: 40,
        s: 1.55,
        fx: 0,
        fy: 0,
        o: clamp(p * 2) * (1 - go),
      });
      op(flash, hit * (1 - seg(t, 73.9, 75.2, soft)));
    };
  },
  'dark',
);

// ================================================================ 9. a visitor books a class
scene(79.1, 94.3, (n) => {
  const a = title(n, 'Then it works<br>for <i>you</i>.', 112);
  const b = title(n, 'Pick a class.<br>Book <i>a seat</i>.', 112);
  const c = title(n, 'And there <i>it is</i>.', 112);
  const ph = el('phone', n);
  shadow(ph, 390, 780, 80, 60, 0.75);
  const g = el('glass', ph);
  const at_ = (p, x) => [x, p];
  const S = [at_('b-0.jpg', 80), at_('b-1.jpg', 84.0), at_('b-2.jpg', 85.0), at_('b-3.jpg', 85.75)];
  for (let i = 1; i <= 3; i++) S.push([86.0 + i * 0.09, `bn-0${i}.jpg`]);
  for (let i = 1; i <= 15; i++) S.push([86.5 + i * 0.055, `be-${String(i).padStart(2, '0')}.jpg`]);
  S.push([88.05, 'b-4.jpg'], [88.75, 'b-5.jpg'], [89.45, 'b-6.jpg']);
  const top = img('m-full.jpg', g, 390);
  const im = S.map(([, p]) => img(p, g, 390));
  S.slice(4, 22).forEach(([t]) => fx(t, 'key', 0.6));
  const tap = pointer(g, 'dot');
  const B = window.BOXES;
  const mid = (q) => ({ x: B[q][0] + B[q][2] / 2, y: B[q][1] + B[q][3] / 2 });
  const [sw, sh] = window.CROPS.eva;
  const eva = card(n, 'eva.png', sw, sh, { r: 18 });
  [84.0, 85.0, 88.0, 89.4].forEach((t) => fx(t - 0.05, 'click', 0.9));
  fx(79.6, 'whoosh', 0.8);
  fx(90.0, 'live');
  const full = B['m.book'][1] - 70;
  return (t) => {
    a.at(t, 79.6, 82.4, { x: 170, y: 390 });
    b.at(t, 82.8, 89.4, { x: 170, y: 390 });
    c.at(t, 89.9, 93.3, { x: 170, y: 250 });
    const k = seg(t, 79.3, 80.4, out);
    const go = seg(t, 93.4, 94.1, inn);
    const p = K(t, [
      [79.2, { ry: -26, s: 1.12, y: 560 }],
      [82.8, { ry: -16, s: 1.14 }, soft],
      [84, { ry: -5, s: 1.2, y: 548 }, io],
      [89.4, { s: 1.22, ry: -3 }, soft],
      [90.4, { ry: -14, s: 1.12, y: 555 }, io],
      [93.4, { ry: -11 }, soft],
    ]);
    put(ph, {
      x: 1390 + (1 - k) * 600,
      ...p,
      y: p.y - go * 900,
      rz: 1.2,
      fx: 195,
      fy: 390,
      o: clamp(k * 2),
    });
    const y = seg(t, 80.8, 83.0) * full;
    show(top, t < 83.05);
    top.style.transform = `translateY(${-y}px)`;
    const i =
      t < 83.05
        ? -1
        : Math.max(
            0,
            S.findLastIndex(([x]) => t >= x),
          );
    im.forEach((e, q) => show(e, q === i));
    tap(
      t,
      [
        [83.2, { x: 250, y: 640, o: 0 }],
        [83.5, { o: 1 }],
        [83.95, mid('b-1.tap')],
        [84.2, {}],
        [84.95, mid('b-2.tap')],
        [85.2, {}],
        [85.45, { o: 0 }],
        [87.35, { x: 300, y: 700 }],
        [87.55, { o: 1 }],
        [87.95, mid('b-4.tap')],
        [88.15, {}],
        [88.35, { o: 0 }],
        [88.9, mid('b-6.tap')],
        [89.1, { o: 1 }],
        [89.5, {}],
        [89.7, { o: 0 }],
      ],
      [84.0, 85.0, 88.0, 89.4],
    );
    const e = seg(t, 89.95, 90.8, out);
    put(eva, {
      x: 170 - (1 - e) * 300,
      y: 520 - go * 900,
      z: 60,
      s: 800 / sw,
      ry: (1 - e) * 40 + 4,
      fx: 0,
      fy: 0,
      o: clamp(e * 2),
    });
  };
});

// ================================================================ 10. any version, and a check-up
scene(93.6, 106, (n) => {
  const a = title(n, 'Go back to<br>any <i>version</i>.', 100);
  const V = ['final-live.jpg', 'site-sunday.jpg', 'site-full.jpg'].map((p) => {
    const w = win(n, 'nora-clay-1612ce.eolian.fyi');
    w.page(p);
    w.set(p);
    return w;
  });
  const [hw, hh] = window.CROPS.history;
  const his = card(n, 'history.png', hw, hh, { r: 18 });
  const hand = pointer(n);
  const doc = win(n, 'eolian.app/site-doctor');
  doc.page('doctor-full.jpg');
  const b = title(n, 'Found by people<br><i>and by AI</i>.', 92);
  fx(94.1, 'whoosh', 0.8);
  fx(96.9, 'click');
  fx(97.05, 'whoosh');
  fx(99.0, 'whoosh', 0.8);
  [101.0, 101.3, 101.6, 101.9, 102.2, 102.5].forEach((t) => fx(t, 'tick'));
  return (t) => {
    a.at(t, 94.0, 98.4, { x: 130, y: 150 });
    const k = seg(t, 93.9, 95.0, out);
    const step = seg(t, 97.0, 98.0) * 2;
    const go = seg(t, 98.5, 99.2, inn);
    V.forEach((w, i) => {
      const d = i - step;
      const f = clamp(-d);
      put(w, {
        x: 1290 + Math.max(0, d) * 130 + (1 - k) * 500 + f * 1300,
        y: 640 - Math.max(0, d) * 118 + f * 160 - go * 900,
        z: -Math.max(0, d) * 330 + 40 + f * 200,
        s: 0.86,
        ry: -17 + f * 30,
        rx: 3,
        rz: f * 9,
        fx: 640,
        fy: 422,
        o: clamp(k * 2 - i * 0.2) * (1 - clamp(f * 2 - 1)) * (1 - go),
      });
      w.style.zIndex = 5 - i;
    });
    const h = seg(t, 94.8, 95.6, out);
    put(his, {
      x: 130 - (1 - h) * 400 - go * 500,
      y: 430,
      z: 120,
      s: 640 / hw,
      ry: 5 + (1 - h) * 30,
      fx: 0,
      fy: 0,
      o: clamp(h * 2) * (1 - go),
    });
    his.style.zIndex = 8;
    const [rx, ry] = window.CROPS.restore;
    const tx = 130 + rx * (640 / hw) * 1.05;
    const ty = 430 + ry * (640 / hw) * 1.04;
    hand(
      t,
      [
        [95.7, { x: tx - 260, y: 1020, o: 0 }],
        [96, { o: 1 }],
        [96.8, { x: tx, y: ty }],
        [97.2, {}],
        [97.5, { o: 0 }],
      ],
      [96.9],
      1.1,
    );
    const e = seg(t, 98.9, 99.9, out);
    const c = K(t, [
      [99, { fx: 640, fy: 420, s: 1.0, y: 640, x: 1180, ry: -16 }],
      [100.6, { ry: -12 }, soft],
      [105.4, { ry: -7, s: 1.05, x: 1150 }, soft],
    ]);
    doc.set('doctor-full.jpg', seg(t, 101.6, 103.8) * 250);
    put(doc, { ...c, y: c.y + (1 - e) * 600, o: clamp(e * 2) * (1 - seg(t, 104.8, 105.2, soft)) });
    b.at(t, 99.3, 104.5, { x: 120, y: 64 });
  };
});

// ================================================================ 11. the finished vase
scene(105.4, 120.1, (n) => {
  const clay = img('wheel-last.jpg', n, 1920);
  const done = img('end.jpg', n, 1920);
  const dim = el('', n);
  Object.assign(dim.style, { width: '1920px', height: '1080px', background: '#0d1424' });
  const a = title(n, 'Go make<br>beautiful <i>things</i>.', 108, { cls: 'w8' });
  const b = title(n, 'When something<br>changes, <i>say it</i>.', 100, { cls: 'w8' });
  const m = mark(n, 230);
  const w = title(n, '<span style="font-family:Instr;letter-spacing:-.02em">Eolian</span>', 160, {
    cls: 'w8',
  });
  const s = title(n, 'Your website, run by <i>talking</i>.', 56, { cls: 'w8' });
  const u = el('url', n, 'eolian.app');
  const f = el('', n, 'FREE DURING THE OPEN BETA');
  Object.assign(f.style, {
    font: '500 19px Geist',
    letterSpacing: '.24em',
    color: '#f6f2ea',
    whiteSpace: 'nowrap',
  });
  fx(107.0, 'live', 0.8);
  fx(113.5, 'whoosh', 0.8);
  return (t) => {
    const z = 1 + 0.07 * seg(t, 105.4, 113.6, (v) => v);
    for (const e of [clay, done]) {
      e.style.transformOrigin = '70% 55%';
      e.style.transform = `scale(${z})`;
    }
    // the glaze comes down over the clay
    const k = seg(t, 106.9, 108.7, soft);
    show(clay, t < 109);
    const edge = lerp(-22, 112, k);
    done.style.maskImage =
      k >= 1 ? 'none' : `linear-gradient(172deg,#000 ${edge}%,transparent ${edge + 20}%)`;
    op(done, (k > 0 ? 1 : 0) * (1 - seg(t, 112.9, 113.8, soft)));
    op(dim, 1 - seg(t, 105.4, 106.4, soft));
    a.at(t, 106.2, 109.2, { x: 130, y: 390 });
    b.at(t, 109.6, 112.8, { x: 130, y: 390 });
    m.at(t, 113.5);
    put(m, { x: 960, y: 262, s: 1 + 0.008 * (t - 114), fx: 115, fy: 115, o: t > 113.4 ? 1 : 0 });
    w.at(t, 114.0, 130, { x: 960, y: 392, c: 1 });
    s.at(t, 114.8, 130, { x: 960, y: 604, c: 1 });
    const q = seg(t, 115.8, 116.6, back);
    put(u, { x: 960, y: 790 + (1 - q) * 50, fx: u.offsetWidth / 2, fy: 46, o: clamp(q) });
    put(f, { x: 960, y: 900, fx: f.offsetWidth / 2, fy: 12, o: 0.62 * seg(t, 116.6, 117.4, soft) });
  };
});

window.CUES = {
  length: LENGTH,
  sections: SECTIONS,
  voice: VOICE,
  fx: FX.sort((a, b) => a[0] - b[0]),
};
let last = -1;
window.render = async (t) => {
  drawAir(t);
  for (const s of scenes) {
    const live = t >= s.from && t < s.to;
    s.node.style.display = live ? 'block' : 'none';
    if (live) s.draw(t);
  }
  if (t < 10.5) {
    const f = Math.min(window.WHEEL, Math.floor(t * 60 + 0.001) + 1);
    if (f !== last) {
      pot.src = `art/wheel/${String(f).padStart(4, '0')}.jpg`;
      await pot.decode();
      last = f;
    }
  }
};
window.ready = async () => {
  await Promise.all(
    ['300 90px Geist', '500 20px Geist', '400 90px Instr', 'italic 400 90px Instr'].map((f) =>
      document.fonts.load(f),
    ),
  );
  await Promise.all(
    pics.map((p) => p.decode().catch(() => Promise.reject(new Error('no picture ' + p.src)))),
  );
};
