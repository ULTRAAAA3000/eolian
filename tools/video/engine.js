/* eslint-disable no-undef, @typescript-eslint/no-explicit-any -- a script for Node and a bare page */
// Renders one video script (window.VIDEO) at any moment: render(seconds). No timers, no CSS animation.
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (v) => (v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2);
const out = (v) => 1 - Math.pow(1 - clamp(v), 3);
const lerp = (a, b, k) => a + (b - a) * k;
const el = (tag, cls, parent, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
};
/** Value of keyframes [{t, ...numbers}] at time t, eased between neighbours. */
function track(keys, t) {
  if (t <= keys[0].t) return keys[0];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1],
      b = keys[i];
    if (t <= b.t) {
      const k = ease((t - a.t) / (b.t - a.t));
      return Object.fromEntries(Object.keys(b).map((n) => [n, lerp(a[n], b[n], k)]));
    }
  }
  return keys[keys.length - 1];
}
/** The newest entry of [{t, ...}] that has started. */
const at = (list, t) => list.reduce((found, e) => (e.t <= t ? e : found), list[0]);

/** w, h: the screen in CSS px of the captured page; width: its width in the video; cy: where the camera aims. */
const DEVICES = {
  phone: { w: 390, h: 780, width: 690, cy: 1220 },
  window: { w: 900, h: 900, width: 1040, cy: 1120 },
  full: { w: 390, h: 693, width: 1080, cy: 960 },
};
const ARROW =
  '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.3 3-1.4-2.9-6.2h6.2z" fill="#0e1424" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const NS = 'http://www.w3.org/2000/svg';
function flow(parent) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'flow');
  svg.setAttribute('viewBox', '0 0 1080 1920');
  const lines = Array.from({ length: 16 }, () => {
    const p = svg.appendChild(document.createElementNS(NS, 'path'));
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', '#00a6ff');
    p.setAttribute('stroke-width', '2');
    return p;
  });
  parent.appendChild(svg);
  return (t) =>
    lines.forEach((p, i) => {
      let d = '';
      for (let x = -40; x <= 1120; x += 40) {
        const y =
          1120 +
          i * 34 +
          Math.sin(x / 230 + t * 0.7 + i * 0.22) * 130 +
          Math.sin(x / 97 - t * 0.4 + i * 0.5) * 24;
        d += (d ? 'L' : 'M') + x + ' ' + y.toFixed(1);
      }
      p.setAttribute('d', d);
      p.setAttribute('opacity', (0.07 + 0.2 * Math.sin((i / 15) * Math.PI)).toFixed(3));
    });
}

const root = document.getElementById('root');
let scenes = [];
function build(video) {
  scenes = video.scenes.map((s, n) => {
    const node = el('div', 'layer scene' + (s.night ? ' night' : ''), root);
    node.style.zIndex = n + 1;
    const scene = { ...s, node, flow: flow(node) };
    if (s.end) return Object.assign(scene, endCard(node, video));
    if (s.big) {
      const box = el('div', 'big', node);
      scene.lines = s.big.map((b) => ({
        ...b,
        node: el('div', 'line ' + (b.cls ?? ''), box, b.text),
      }));
      return scene;
    }
    const kind = s.device ?? 'phone';
    const device = (scene.dev = DEVICES[kind]);
    scene.kind = kind;
    scene.phone = el('div', 'phone ' + kind, node);
    Object.assign(scene.phone.style, { width: device.w + 'px', height: device.h + 'px' });
    if (kind !== 'full') el('div', 'body', scene.phone);
    if (kind === 'window')
      el(
        'div',
        'bar',
        scene.phone,
        `<b></b><b></b><b></b><span>${s.address ?? 'eolian.app'}</span>`,
      );
    const screen = el('div', 'screen', scene.phone);
    scene.images = s.screens.map((sc) => {
      const img = el('img', null, screen);
      img.src = `shots/${sc.img}.png`;
      img.style.width = device.w + 'px';
      return img;
    });
    scene.ring = el('div', 'ring', screen);
    scene.finger = el(
      'div',
      kind === 'window' ? 'arrow' : 'finger',
      screen,
      kind === 'window' ? ARROW : null,
    );
    if (kind !== 'full') el('div', 'fade', node);
    const head = el('div', 'head' + (kind === 'full' ? ' over' : ''), node);
    scene.prompts = (s.prompts ?? []).map((q) => {
      const n = el('div', 'prompt', node);
      return { ...q, node: n, words: el('span', null, n), send: el('b', null, n, '↑') };
    });
    scene.titles = s.titles.map((h) => {
      const t = el('div', 'title', head, h.text);
      // words rise one after another; an <i>accent</i> stays one word
      [...t.childNodes].forEach((c) => {
        if (c.nodeType === 3)
          c.replaceWith(
            ...c.textContent
              .split(/(\s+)/)
              .filter(Boolean)
              .map((w) => (w.trim() ? el('span', 'w', null, w) : document.createTextNode(w))),
          );
        else if (c.tagName === 'I') c.classList.add('w');
      });
      return { ...h, node: t, words: [...t.querySelectorAll('.w')] };
    });
    // a piece of a real screen, lifted out and shown large
    scene.callouts = (s.callouts ?? []).map((c) => {
      const n = el('div', 'callout', node);
      n.style.top = c.top + 'px';
      el('img', null, n).src = `shots/${c.img}.png`;
      return { ...c, node: n };
    });
    scene.chips = (s.chips ?? []).map((c) => ({ ...c, node: el('div', 'chip', node, c.text) }));
    return scene;
  });
}

function endCard(node, video) {
  const box = el('div', 'layer end', node);
  const mark = document.createElementNS(NS, 'svg');
  mark.setAttribute('viewBox', '0 0 64 64');
  mark.innerHTML = video.logo;
  box.appendChild(mark);
  return {
    mark: [...mark.querySelectorAll('path')],
    items: [
      el('h1', null, box, 'Eolian'),
      el('p', null, box, video.end.line),
      el('div', 'url', box, video.end.url),
      el('small', null, box, video.end.small),
    ],
  };
}

function drawScene(s, t) {
  s.flow(t);
  const local = t - s.from;
  if (s.big) {
    s.lines.forEach((l) => {
      const k = out((t - l.t) / 0.55);
      l.node.style.display = l.until && t >= l.until ? 'none' : 'block';
      l.node.style.opacity = k;
      l.node.style.transform = `translateY(${(1 - k) * 70}px)`;
    });
    return;
  }
  if (s.end) {
    s.mark.forEach((p, i) => {
      const k = out((local - 0.15 - i * 0.09) / 0.8);
      p.setAttribute(
        'transform',
        `translate(${(i % 2 ? 1 : -1) * (1 - k) * 46} ${(1 - k) * (i - 2.5) * 3})`,
      );
      p.setAttribute('opacity', k);
      if (p.getAttribute('fill') === '#1b2433') p.setAttribute('fill', '#f5f3ee');
    });
    s.items.forEach((n, i) => {
      const k = out((local - 0.7 - i * 0.22) / 0.6);
      n.style.opacity = i === 3 ? k * 0.65 : k;
      n.style.transform = `translateY(${(1 - k) * 46}px)`;
    });
    return;
  }
  // camera: (fx, fy) of the screen goes to the middle of the free area, at zoom z
  const c = track(s.camera, t);
  const enter = out(local / 0.8);
  const scale = (s.dev.width / s.dev.w) * c.z;
  const x = 540 - c.fx * scale;
  const y = s.dev.cy + (c.dy ?? 0) - c.fy * scale + (s.kind === 'full' ? 0 : (1 - enter) * 420);
  s.phone.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
  s.images.forEach((img, i) => {
    const sc = s.screens[i];
    const next = s.screens[i + 1];
    const on = t >= sc.t || i === 0;
    const k = i === 0 ? 1 : clamp((t - sc.t) / (sc.fade ?? 0.001));
    const hidden = next && t >= next.t + (next.fade ?? 0.001);
    img.style.display = on && !hidden ? 'block' : 'none';
    img.style.opacity = sc.wipe ? 1 : k;
    const scroll = sc.scroll ? track(sc.scroll, t).y : 0;
    img.style.transform = `translateY(${-scroll}px)`;
    // a new version of a page opens as a growing circle from the send button
    img.style.clipPath =
      sc.wipe && k < 1
        ? `circle(${out(k) * 900}px at ${s.dev.w / 2}px ${s.dev.h - 150}px)`
        : 'none';
  });
  const f = s.fingers ? track(s.fingers, t) : null;
  s.finger.style.display = f && f.o > 0.01 ? 'block' : 'none';
  s.ring.style.display = 'none';
  if (f) {
    const tap = (s.taps ?? []).find((q) => t >= q && t < q + 0.45);
    const press = tap != null ? 1 - 0.3 * Math.sin(clamp((t - tap) / 0.25) * Math.PI) : 1;
    Object.assign(s.finger.style, {
      left: f.x + 'px',
      top: f.y + 'px',
      opacity: f.o,
      transform: `scale(${press})`,
    });
    if (tap != null) {
      const k = (t - tap) / 0.45;
      Object.assign(s.ring.style, {
        display: 'block',
        left: f.x + 'px',
        top: f.y + 'px',
        opacity: 1 - k,
        transform: `scale(${1 + out(k) * 1.8})`,
      });
    }
  }
  s.prompts.forEach((q) => {
    const k = out((t - q.t) / 0.35) * (1 - clamp((t - q.until) / 0.2));
    q.node.style.opacity = k;
    q.node.style.transform = `translateY(${(1 - k) * 80}px)`;
    const typed = Math.floor(clamp((t - q.t - 0.25) / (q.text.length * 0.045)) * q.text.length);
    q.words.textContent = q.text.slice(0, typed);
    q.send.style.transform = `scale(${1 - 0.18 * Math.sin(clamp((t - q.until + 0.35) / 0.3) * Math.PI)})`;
  });
  const title = at(s.titles, t);
  s.titles.forEach((h) => {
    const cur = h === title;
    h.node.style.display = cur && t >= h.t ? 'block' : 'none';
    if (!cur) return;
    h.node.style.top = (330 - h.node.offsetHeight) / 2 + 'px';
    h.words.forEach((w, i) => {
      const k = out((t - h.t - 0.05 - i * 0.07) / 0.45);
      w.style.opacity = k;
      w.style.transform = `translateY(${(1 - k) * 40}px)`;
    });
  });
  s.callouts.forEach((c) => {
    const k = out((t - c.t) / 0.45) * (1 - clamp((t - c.until) / 0.25));
    c.node.style.opacity = k;
    c.node.style.transform = `translateY(${(1 - k) * 90}px) scale(${0.94 + 0.06 * k})`;
  });
  (s.chips ?? []).forEach((c) => {
    const k = out((t - c.t) / 0.4) * (1 - clamp((t - c.until) / 0.25));
    c.node.style.opacity = k;
    c.node.style.transform = `translateX(-50%) translateY(${(1 - k) * 60}px)`;
  });
}

window.render = (t) => {
  scenes.forEach((s, i) => {
    const next = scenes[i + 1];
    const live = t >= s.from && (!next || t < next.from + 0.5);
    s.node.style.display = live ? 'block' : 'none';
    if (!live) return;
    // each new scene sweeps up from below with a slanted edge, like the ribbons of the logo
    if (i > 0) {
      const k = ease(clamp((t - s.from) / 0.5));
      const y = lerp(2200, -280, k);
      s.node.style.clipPath =
        k >= 1 ? 'none' : `polygon(0 ${y + 260}px, 100% ${y}px, 100% 100%, 0 100%)`;
    }
    drawScene(s, t);
  });
};

window.load = async (video) => {
  build(video);
  await document.fonts.load('300 96px Geist');
  await document.fonts.load('400 100px Instr');
  await document.fonts.load('italic 400 100px Instr');
  await Promise.all([...document.images].map((i) => i.decode()));
  window.render(0);
};
