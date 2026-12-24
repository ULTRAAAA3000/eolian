/* global document, window, Image, Path2D, fetch */
// The stage of the reels: a real 3D phone (or a slab with a web page) under studio light, a finger
// above the glass, words in front. Everything is a function of time, so any frame can be drawn on
// its own; fast moves are drawn several times per frame and averaged, like a camera shutter.
import * as T from 'three';

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, k) => a + (b - a) * k;
/** 0..1 with a soft start and a long soft landing. */
export const glide = (k) => {
  const x = clamp(k);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
export const out = (k, p = 3) => 1 - Math.pow(1 - clamp(k), p);
/** A spring that has been let go at 0 and settles at 1, with a little overshoot. */
export const spring = (t, speed = 13, damping = 0.62) => {
  if (t <= 0) return 0;
  const d = speed * Math.sqrt(1 - damping * damping);
  return (
    1 -
    Math.exp(-damping * speed * t) * (Math.cos(d * t) + ((damping * speed) / d) * Math.sin(d * t))
  );
};
/**
 * Values that change in steps: [{ t, over, ...values }]. Each step glides in its own time and
 * steps may overlap, so the camera never stops dead between two of them.
 */
export function follow(keys, t) {
  const v = { ...keys[0] };
  for (let i = 1; i < keys.length; i++) {
    const { t: at, over = 1, ...to } = keys[i];
    const k = glide((t - at) / over);
    for (const n of Object.keys(to)) {
      let from = keys[0][n] ?? 0;
      for (let j = 1; j < i; j++) if (n in keys[j]) from = keys[j][n];
      v[n] += (to[n] - from) * k;
    }
  }
  return v;
}

export const W = 1080;
export const H = 1920;
const FOV = 26;
/** World units: 1 is 100 CSS px of the filmed page. */
const TALL = 2 * Math.tan((FOV / 2) * (Math.PI / 180));

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
function rounded(w, h, r) {
  const p = new T.Shape();
  const [x, y] = [-w / 2, -h / 2];
  p.moveTo(x + r, y);
  p.lineTo(x + w - r, y);
  p.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
  p.lineTo(x + w, y + h - r);
  p.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  p.lineTo(x + r, y + h);
  p.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  p.lineTo(x, y + r);
  p.absarc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
  return p;
}
/** A flat rounded sheet whose texture covers it exactly once. */
function sheet(w, h, r, material) {
  const g = new T.ShapeGeometry(rounded(w, h, r), 32);
  const at = g.attributes.position;
  const uv = new Float32Array(at.count * 2);
  for (let i = 0; i < at.count; i++) {
    uv[i * 2] = at.getX(i) / w + 0.5;
    uv[i * 2 + 1] = at.getY(i) / h + 0.5;
  }
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
  return new T.Mesh(g, material);
}
function block(w, h, r, depth, bevel, material) {
  const g = new T.ExtrudeGeometry(rounded(w - 2 * bevel, h - 2 * bevel, r - bevel), {
    depth: depth - 2 * bevel,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 8,
    curveSegments: 32,
  });
  g.translate(0, 0, bevel - depth);
  return new T.Mesh(g, material);
}
const flat = (o) =>
  new T.MeshBasicMaterial({ toneMapped: false, transparent: true, depthWrite: false, ...o });
function texture(c) {
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}
/** A soft dark (or bright) rounded spot, for shadows and glows. */
function soft(w, h, blur, color) {
  const c = canvas(w + blur * 4, h + blur * 4);
  const x = c.getContext('2d');
  x.filter = `blur(${blur}px)`;
  x.fillStyle = color;
  x.beginPath();
  x.roundRect(blur * 2, blur * 2, w, h, Math.min(w, h) * 0.16);
  x.fill();
  return texture(c);
}

// ---- pictures of the filmed pages
const kept = new Map();
export async function picture(src) {
  let img = kept.get(src);
  if (!img) {
    img = new Image();
    img.src = src;
    await img.decode();
    if (kept.size > 60) kept.delete(kept.keys().next().value);
    kept.set(src, img);
  }
  return img;
}
/** A film made by recorder.ts. */
export async function film(name) {
  const f = await (await fetch(`../out/reels/${name}/film.json`)).json();
  const taps = [];
  f.frames.forEach((q, i) => {
    if (q[3] === 0 && i && f.frames[i - 1][3] > 0) taps.push(i / f.fps);
  });
  return {
    ...f,
    taps,
    length: f.frames.length / f.fps,
    async at(t) {
      const [n, x, y, up, seen] = f.frames[clamp(Math.round(t * f.fps), 0, f.frames.length - 1)];
      return { img: await picture(`../out/reels/${name}/pictures/${n}.jpg`), x, y, up, seen, t };
    },
  };
}
/** Film time for stage time: [[stage, film], ...], straight between the points. */
export function cutTo(points, t) {
  let i = points.findIndex((p) => p[0] > t);
  if (i < 0) return points.at(-1)[1];
  if (i === 0) return points[0][1];
  const [a, b] = [points[i - 1], points[i]];
  return lerp(a[1], b[1], (t - a[0]) / (b[0] - a[0]));
}

// ---- the stage
export function stage({ lights = [], ambient = 0.1 }) {
  const gl = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  gl.setSize(W, H, false);
  gl.toneMapping = T.ACESFilmicToneMapping;
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(FOV, W / H, 0.5, 200);

  // studio light: bright panels in a dark room, seen only as reflections on metal and glass
  const room = new T.Scene();
  room.background = new T.Color(ambient, ambient, ambient * 1.1);
  for (const { color, power, size, at } of lights) {
    const m = new T.Mesh(
      new T.PlaneGeometry(...size),
      new T.MeshBasicMaterial({
        color: new T.Color(color).multiplyScalar(power),
        side: T.DoubleSide,
      }),
    );
    m.position.set(...at);
    m.lookAt(0, 0, 0);
    room.add(m);
  }
  scene.environment = new T.PMREMGenerator(gl).fromScene(room, 0.015).texture;

  // what is behind everything: painted by the reel, always filling the frame
  const back = canvas(W, H);
  const backTexture = texture(back);
  backTexture.anisotropy = 1;
  scene.background = backTexture;

  const film2d = canvas(W, H);
  film2d.style.cssText = 'position:absolute;left:0;top:0';
  document.body.prepend(film2d);
  const shot = film2d.getContext('2d', { alpha: false });

  const glass = (w, h, r) =>
    sheet(
      w,
      h,
      r,
      new T.MeshPhysicalMaterial({
        color: 0,
        roughness: 0.06,
        metalness: 0,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
        envMapIntensity: 0.4,
      }),
    );

  /** A thing with a screen. Its pose: rotation, and where on it the camera looks (CSS px). */
  function device({ w, h, r, depth, rim, color, bar = 0, res = 3, face: border = 0x030406 }) {
    const group = new T.Group();
    const [sw, sh] = [w / 100, h / 100];
    const metal = new T.MeshPhysicalMaterial({
      color,
      metalness: 1,
      roughness: 0.28,
      clearcoat: 0.4,
      clearcoatRoughness: 0.2,
    });
    const body = block(sw + 2 * rim, sh + 2 * rim, r / 100 + rim, depth, 0.05, metal);
    const face = sheet(
      sw + 2 * rim - 0.06,
      sh + 2 * rim - 0.06,
      r / 100 + rim - 0.03,
      new T.MeshBasicMaterial({ color: border }),
    );
    face.position.z = 0.002;
    const c = canvas(w * res, h * res);
    const tex = texture(c);
    const screen = sheet(sw, sh, r / 100, new T.MeshBasicMaterial({ map: tex, toneMapped: false }));
    screen.position.z = 0.006;
    const shine = glass(sw + 2 * rim - 0.06, sh + 2 * rim - 0.06, r / 100 + rim - 0.03);
    shine.position.z = 0.012;
    // the light of the screen on whatever is behind, and the shadow
    const tiny = canvas(96, Math.round((96 * h) / w) + 0);
    const glowTex = texture(tiny);
    const glow = new T.Mesh(
      new T.PlaneGeometry(sw * 2.1, sh * 1.65),
      flat({ map: glowTex, blending: T.AdditiveBlending, opacity: 0 }),
    );
    glow.position.z = -1.6;
    const shadow = new T.Mesh(
      new T.PlaneGeometry((sw + 0.4) * 1.55, (sh + 0.4) * 1.3),
      flat({ map: soft(200, Math.round((200 * h) / w), 34, '#000'), opacity: 0.45 }),
    );
    shadow.position.set(0, -0.9, -1.5);
    group.add(glow, shadow, body, face, screen, shine);
    {
      const mark = canvas(512, 512);
      const m = mark.getContext('2d');
      m.scale(8, 8);
      for (const q of document.querySelectorAll('#end path')) {
        m.fillStyle = q.getAttribute('fill');
        m.fill(new Path2D(q.getAttribute('d')));
      }
      const badge = new T.Mesh(
        new T.PlaneGeometry(sw * 0.38, sw * 0.38),
        flat({ map: texture(mark) }),
      );
      badge.position.set(0, 0.6, -depth - 0.01);
      badge.rotation.y = Math.PI;
      group.add(badge);
    }
    if (w < 500) {
      for (const [side, y, long] of [
        [-1, 1.9, 0.5],
        [-1, 1.15, 0.8],
        [1, 1.5, 1.1],
      ]) {
        const key = block(0.07, long, 0.034, 0.16, 0.03, metal);
        key.position.set(side * (sw / 2 + rim + 0.012), y, -depth / 2 + 0.08);
        group.add(key);
      }
    }
    // the finger: a drop of light above the glass, with its shadow and a ring where it lands
    const drop = canvas(256, 256);
    const dx = drop.getContext('2d');
    const g = dx.createRadialGradient(128, 128, 0, 128, 128, 120);
    g.addColorStop(0, 'rgba(255,255,255,.5)');
    g.addColorStop(0.6, 'rgba(255,255,255,.55)');
    g.addColorStop(0.74, 'rgba(255,255,255,.9)');
    g.addColorStop(0.8, 'rgba(0,166,255,.95)');
    g.addColorStop(0.92, 'rgba(0,166,255,.9)');
    g.addColorStop(1, 'rgba(0,166,255,0)');
    dx.fillStyle = g;
    dx.fillRect(0, 0, 256, 256);
    const finger = new T.Mesh(new T.PlaneGeometry(0.5, 0.5), flat({ map: texture(drop) }));
    const under = new T.Mesh(
      new T.PlaneGeometry(1.1, 1.1),
      flat({ map: soft(90, 90, 26, '#000') }),
    );
    const ring = new T.Mesh(
      new T.RingGeometry(0.36, 0.4, 64),
      flat({ color: 0x00a6ff, side: T.DoubleSide }),
    );
    finger.renderOrder = 5;
    under.renderOrder = 3;
    ring.renderOrder = 4;
    group.add(under, ring, finger);
    scene.add(group);

    let shown = '';
    const self = {
      group,
      w,
      h,
      shadow,
      glow,
      canvas: c,
      /** Puts a picture on the screen; `paint` may draw over it. `key` says when it changed. */
      show(key, img, { top = '#000', ink = '#fff', time = '9:41', paint, url } = {}) {
        if (key === shown) return;
        shown = key;
        const x = c.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.fillStyle = top;
        x.fillRect(0, 0, c.width, c.height);
        x.scale(res, res);
        if (img) x.drawImage(img, 0, bar, w, (img.height / img.width) * w);
        paint?.(x);
        if (bar) {
          x.fillStyle = top;
          x.fillRect(0, 0, w, bar);
          if (url) address(x, w, bar, ink, url);
          else status(x, w, ink, time);
        }
        tex.needsUpdate = true;
        const y = tiny.getContext('2d');
        y.clearRect(0, 0, tiny.width, tiny.height);
        y.filter = 'blur(9px) saturate(1.5)';
        y.drawImage(c, tiny.width * 0.27, tiny.height * 0.2, tiny.width * 0.46, tiny.height * 0.6);
        y.filter = 'none';
        glowTex.needsUpdate = true;
      },
      point(f, taps = []) {
        const [x, y] = [(f.x - w / 2) / 100, (h / 2 - f.y - bar) / 100];
        const seen = f.seen ?? 0;
        finger.visible = under.visible = seen > 0.01;
        finger.position.set(x, y, 0.06 + f.up * 0.75);
        finger.scale.setScalar(lerp(0.84, 1.06, f.up));
        finger.material.opacity = seen * lerp(0.92, 0.8, f.up);
        under.position.set(x + 0.05 + f.up * 0.16, y - 0.07 - f.up * 0.32, 0.016);
        under.scale.setScalar(lerp(0.8, 1.25, f.up));
        under.material.opacity = seen * lerp(0.55, 0.25, f.up);
        const last = taps.filter((q) => q <= f.t).at(-1);
        const k = last == null ? 1 : (f.t - last) / 0.5;
        ring.visible = k < 1;
        ring.position.set(x, y, 0.02);
        ring.scale.setScalar(0.6 + out(k) * 1.2);
        ring.material.opacity = (1 - k) * 0.9;
      },
      pose({ x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, scale = 1 }) {
        group.position.set(x, y, z);
        group.rotation.set(rx, ry, rz);
        group.scale.setScalar(scale);
      },
      /** The world position of a point of the screen. */
      spot(px, py) {
        group.updateMatrixWorld();
        return new T.Vector3((px - w / 2) / 100, (h / 2 - py) / 100, 0).applyMatrix4(
          group.matrixWorld,
        );
      },
    };
    return self;
  }

  return {
    T,
    scene,
    camera,
    back: back.getContext('2d'),
    device,
    phone: (color = 0x5d6068) =>
      device({ w: 390, h: 844, r: 50, depth: 0.42, rim: 0.13, color, bar: 50 }),
    /** Looks at a point from `far`; (px, py) is where in the frame that point is, 0..1. */
    look(at, far, px = 0.5, py = 0.5) {
      const tall = TALL * far;
      camera.position.set(at.x - (px - 0.5) * tall * (W / H), at.y + (py - 0.5) * tall, at.z + far);
      camera.updateMatrixWorld();
    },
    render(pass) {
      gl.render(scene, camera);
      shot.globalAlpha = 1 / (pass + 1);
      shot.drawImage(gl.domElement, 0, 0);
    },
    backDone() {
      backTexture.needsUpdate = true;
    },
    /** Where a world point is in the frame, in px. */
    project(v) {
      const q = v.clone().project(camera);
      return [((q.x + 1) / 2) * W, ((1 - q.y) / 2) * H];
    },
  };
}

/** The top of a browser window. */
function address(x, w, bar, ink, url) {
  ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => {
    x.fillStyle = c;
    x.beginPath();
    x.arc(28 + i * 22, bar / 2, 7, 0, 7);
    x.fill();
  });
  x.fillStyle = ink;
  x.globalAlpha = 0.09;
  x.beginPath();
  x.roundRect(110, 11, w - 220, bar - 22, (bar - 22) / 2);
  x.fill();
  x.globalAlpha = 0.85;
  x.font = '500 21px Geist';
  x.textAlign = 'center';
  x.fillText(url, w / 2, bar / 2 + 7);
  x.globalAlpha = 1;
}
function status(x, w, ink, time) {
  x.fillStyle = ink;
  x.font = '600 16px Geist';
  x.textAlign = 'center';
  x.fillText(time, 52, 33);
  x.fillStyle = '#000';
  x.beginPath();
  x.roundRect(w / 2 - 46, 11, 92, 27, 14);
  x.fill();
  x.fillStyle = ink;
  for (let i = 0; i < 4; i++) x.fillRect(w - 88 + i * 5, 32 - (4 + i * 2.6), 3.2, 4 + i * 2.6);
  x.strokeStyle = ink;
  x.lineWidth = 1.2;
  x.beginPath();
  x.roundRect(w - 60, 20.5, 25, 12, 4);
  x.stroke();
  x.beginPath();
  x.roundRect(w - 58, 22.5, 17, 8, 2.4);
  x.fill();
}

// ---- words in front
/** [{ t, until, text, y, size, color, cls }]: words spring up one after another. */
export function words(list) {
  const layer = document.getElementById('words');
  const all = list.map((l) => {
    const node = document.createElement('div');
    node.className = `say ${l.cls ?? ''}`;
    node.style.top = `${l.y ?? 250}px`;
    if (l.size) node.style.fontSize = `${l.size}px`;
    if (l.color) node.style.color = l.color;
    const inner = document.createElement('div');
    inner.className = 'block';
    node.appendChild(inner);
    inner.innerHTML = l.text
      .split('|')
      .map(
        (row) =>
          `<div>${row
            .trim()
            .split(/\s+(?![^<]*>)/)
            .map((v) => `<span class="w"><span>${v}</span></span>`)
            .join(' ')}</div>`,
      )
      .join('');
    layer.appendChild(node);
    return { ...l, node, inner, parts: [...node.querySelectorAll('.w > span')] };
  });
  return (t) => {
    for (const l of all) {
      const live = t >= l.t && t < l.until + 0.25;
      l.node.style.display = live ? 'block' : 'none';
      if (!live) continue;
      const gone = clamp((t - l.until) / 0.22);
      l.node.style.opacity = 1 - gone;
      l.node.style.transform = `translateY(${-gone * gone * 60}px)`;
      if (l.cls === 'sticker') {
        const k = spring(t - l.t, 17, 0.55);
        l.inner.style.transform = `scale(${lerp(0.6, 1, k)}) rotate(${(l.tilt ?? -3) * lerp(-2, 1, k)}deg)`;
        l.inner.style.opacity = clamp((t - l.t) * 14);
      }
      l.parts.forEach((p, i) => {
        const k = spring(t - l.t - i * (l.gap ?? 0.07));
        p.style.transform = `translateY(${(1 - k) * 112}%) rotate(${(1 - k) * 5}deg)`;
      });
    }
  };
}

/** The ending every video shares: the ribbons of the logo fly together. */
export function ending(from, { line, url, small }) {
  const node = document.getElementById('end');
  node.querySelector('p').innerHTML = line;
  node.querySelector('.url').textContent = url;
  node.querySelector('small').textContent = small;
  const ribbons = [...node.querySelectorAll('path')];
  const items = ['h1', 'p', '.url', 'small'].map((q) => node.querySelector(q));
  return (t) => {
    const l = t - from;
    node.style.display = l >= 0 ? 'flex' : 'none';
    if (l < 0) return;
    const y = lerp(2250, -330, glide(l / 0.6));
    node.style.clipPath = l > 0.6 ? 'none' : `polygon(0 ${y + 300}px,100% ${y}px,100% 100%,0 100%)`;
    ribbons.forEach((p, i) => {
      const k = spring(l - 0.3 - i * 0.05, 9, 0.7);
      p.setAttribute(
        'transform',
        `translate(${(i % 2 ? 1 : -1) * (1 - k) * 60} ${(1 - k) * (i - 2.5) * 7}) rotate(${(1 - k) * (i % 2 ? 26 : -26)} 32 32)`,
      );
      p.setAttribute('opacity', clamp((l - 0.3 - i * 0.05) * 5));
    });
    items.forEach((n, i) => {
      const k = spring(l - 0.75 - i * 0.12, 11, 0.8);
      n.style.opacity = clamp((l - 0.75 - i * 0.12) * 5) * (i === 3 ? 0.65 : 1);
      n.style.transform = `translateY(${(1 - k) * 60}px)`;
    });
  };
}

/** Runs a reel: { length, setup(): { draw(t), overlay(t), probe(): [x, y][] }, cues }. */
export function run(reel) {
  window.ready = (async () => {
    await Promise.all(
      ['600 100px Geist', 'italic 400 100px Instr', '400 100px Instr'].map((f) =>
        document.fonts.load(f),
      ),
    );
    const { stage: s, draw, overlay, probe } = await reel.setup();
    const step = 1 / reel.fps;
    window.render = async (t) => {
      // how far things travel during this frame decides how finely the shutter is drawn
      await draw(t + step * 0.5);
      const b = probe();
      await draw(t);
      const a = probe();
      const far = Math.max(...a.map((q, i) => Math.hypot(q[0] - b[i][0], q[1] - b[i][1])));
      const n = Math.round(clamp(far / 5, 1, 14));
      for (let i = 0; i < n; i++) {
        if (i) await draw(t + (step * 0.55 * i) / n);
        s.render(i);
      }
      overlay(t);
    };
    return { length: reel.length, fps: reel.fps, cues: reel.cues };
  })();
}
