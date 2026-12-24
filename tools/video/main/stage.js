/* eslint-disable no-undef, @typescript-eslint/no-unused-vars -- a script for a bare page */
// What the films share: easing, windows, cards, titles, the pointer, the wind. Everything is drawn
// for a given second; a film adds its scenes with scene() and ends with finish().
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

// ---------------------------------------------------------------- the air: ground colour and wind
const root = document.getElementById('root');
let GROUND = [];
let GUSTS = [];
/** Ground colours [second, rgb] and gusts of wind [second, length]. */
function startAir(ground, gusts) {
  GROUND = ground;
  GUSTS = gusts;
  GUSTS.forEach(([t]) => fx(t - 0.15, 'gust'));
}
const air = el('air', root, null, 'canvas');
air.width = 1920;
air.height = 1080;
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

/** Call after the last scene. `each(t)` may load what a moment needs, such as a frame. */
function finish(cues, each) {
  window.CUES = { ...cues, fx: FX.sort((a, b) => a[0] - b[0]) };
  window.render = async (t) => {
    drawAir(t);
    for (const s of scenes) {
      const live = t >= s.from && t < s.to;
      s.node.style.display = live ? 'block' : 'none';
      if (live) s.draw(t);
    }
    await each?.(t);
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
}
