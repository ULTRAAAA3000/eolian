/* global window */
// The flowers of the flower shop, grown from petals by a rule and lit in a studio. No stock photos.
import * as T from 'three';

const GOLD = Math.PI * (3 - Math.sqrt(5));
const S = 1100;
function dice(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

/** One petal: a strip that leaves the middle at `lean` and bends by `bend` on its way out. */
function petal({ long, wide, lean, bend, cup, tip, base, edge, wave = 0, seed = 0, round = 0.62 }) {
  const [N, M] = [22, 12];
  const pos = [];
  const col = [];
  const [a, b] = [new T.Color(base), new T.Color(edge)];
  let [r, y] = [0, 0];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const angle = lean + bend * u;
    if (i) {
      r += (Math.sin(angle) * long) / N;
      y += (Math.cos(angle) * long) / N;
    }
    const w =
      wide *
      Math.pow(
        Math.sin(Math.PI * Math.min(0.999, 0.06 + (round < 0.5 ? 0.9 : 0.94) * Math.pow(u, tip))),
        round,
      );
    for (let j = 0; j <= M; j++) {
      const v = (j / M) * 2 - 1;
      const up =
        cup * w * v * v +
        wave * Math.sin(v * 5 + u * 6 + seed) * u * u -
        0.05 * w * Math.exp(-v * v * 60);
      pos.push(r - Math.cos(angle) * up, y + Math.sin(angle) * up, (v * w) / 2);
      const c = a.clone().lerp(b, Math.min(1, Math.pow(u, 1.3) * 0.9 + v * v * 0.14));
      c.multiplyScalar(1 - 0.09 * Math.pow(Math.abs(Math.sin(v * 11)), 8));
      col.push(c.r, c.g, c.b);
    }
  }
  const index = [];
  for (let i = 0; i < N; i++)
    for (let j = 0; j < M; j++) {
      const p = i * (M + 1) + j;
      index.push(p, p + 1, p + M + 1, p + 1, p + M + 2, p + M + 1);
    }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
const skin = new T.MeshPhysicalMaterial({
  vertexColors: true,
  side: T.DoubleSide,
  roughness: 0.7,
  sheen: 0.12,
  sheenRoughness: 0.5,
  sheenColor: new T.Color('#fff'),
});

function flower(kind) {
  const f = new T.Group();
  const rnd = dice(kind.seed ?? 5);
  for (let i = 0; i < kind.count; i++) {
    const k = i / (kind.count - 1 || 1);
    const at = (p) => (Array.isArray(p) ? p[0] + (p[1] - p[0]) * Math.pow(k, kind.pow ?? 1) : p);
    const m = new T.Mesh(
      petal({
        long: at(kind.long) * (0.94 + rnd() * 0.12),
        wide: at(kind.wide),
        lean: at(kind.lean) + (rnd() - 0.5) * 0.1,
        bend: at(kind.bend) + (rnd() - 0.5) * 0.15,
        cup: at(kind.cup),
        tip: kind.tip ?? 0.8,
        base: kind.base,
        edge: kind.edge,
        wave: kind.wave ?? 0,
        round: kind.round,
        seed: rnd() * 9,
      }),
      skin,
    );
    m.rotation.y = kind.ring
      ? (i / kind.ring) * Math.PI * 2 + Math.floor(i / kind.ring) * (Math.PI / kind.ring)
      : i * GOLD;
    m.position.y = -at(kind.drop ?? 0);
    f.add(m);
  }
  if (kind.seeds) {
    const { n, r, size, color, inner, high } = kind.seeds;
    const g = new T.SphereGeometry(size, 10, 8);
    for (let i = 0; i < n; i++) {
      const q = Math.sqrt(i / n);
      const c = new T.Color(inner).lerp(new T.Color(color), q);
      const b = new T.Mesh(g, new T.MeshPhysicalMaterial({ color: c, roughness: 0.6 }));
      b.position.set(
        Math.cos(i * GOLD) * q * r,
        high * (1 - q * q) + 0.05,
        Math.sin(i * GOLD) * q * r,
      );
      b.scale.y = 1.5;
      f.add(b);
    }
  }
  for (let i = 0; i < (kind.leaves ?? 5); i++) {
    const m = new T.Mesh(
      petal({
        long: kind.leaf ?? 1.9,
        wide: 0.62,
        lean: 1.75,
        bend: -0.35,
        cup: 0.35,
        tip: 0.8,
        base: '#1f4a2b',
        edge: '#5b9150',
        wave: 0.05,
        seed: i,
      }),
      skin,
    );
    m.position.y = -0.2;
    m.rotation.y = (i / (kind.leaves ?? 5)) * Math.PI * 2 + 0.4;
    f.add(m);
  }
  f.traverse((m) => (m.castShadow = m.receiveShadow = true));
  return f;
}

export const KINDS = {
  dahlia: {
    count: 210,
    pow: 0.7,
    long: [0.3, 1.7],
    wide: [0.2, 0.52],
    lean: [0.05, 1.6],
    bend: [0.6, 0.1],
    cup: [0.9, 0.6],
    drop: [0, 0.35],
    tip: 0.95,
    base: '#8e0f22',
    edge: '#ff6a45',
  },
  peony: {
    count: 95,
    pow: 0.85,
    long: [0.5, 1.7],
    wide: [0.6, 1.7],
    lean: [0.25, 1.75],
    bend: [-0.7, -0.75],
    cup: [0.32, 0.22],
    drop: [0, 0.4],
    tip: 1.35,
    round: 0.32,
    wave: 0.07,
    base: '#c81f63',
    edge: '#ff9fb8',
  },
  daisy: {
    count: 34,
    ring: 17,
    long: 1.5,
    wide: 0.44,
    lean: 1.3,
    bend: 0.25,
    cup: 0.18,
    tip: 1.05,
    base: '#fff4c9',
    edge: '#ffffff',
    seeds: { n: 330, r: 0.52, size: 0.036, color: '#e8920c', inner: '#ffd34a', high: 0.24 },
  },
  anemone: {
    count: 14,
    ring: 7,
    long: 1.5,
    wide: 1.25,
    lean: 1.0,
    bend: 0.35,
    cup: 0.2,
    tip: 1.25,
    wave: 0.04,
    round: 0.36,
    base: '#d9ccff',
    edge: '#3a22b8',
    seeds: { n: 240, r: 0.36, size: 0.034, color: '#191430', inner: '#2b2450', high: 0.26 },
  },
  ranunculus: {
    count: 110,
    pow: 0.9,
    long: [0.35, 1.6],
    wide: [0.5, 1.6],
    lean: [0.15, 1.55],
    bend: [-0.6, -0.9],
    cup: [0.34, 0.24],
    drop: [0, 0.35],
    tip: 1.4,
    round: 0.3,
    wave: 0.03,
    base: '#e06a00',
    edge: '#ffc22e',
  },
};

window.ready = (async () => {
  const gl = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  gl.setSize(S, S, false);
  gl.toneMapping = T.ACESFilmicToneMapping;
  gl.toneMappingExposure = 0.92;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = T.PCFSoftShadowMap;
  const room = new T.Scene();
  room.background = new T.Color(0.34, 0.35, 0.4);
  for (const [color, power, w, h, x, y, z] of [
    ['#fff3e0', 6, 9, 9, -8, 9, 5],
    ['#cfe0ff', 2.4, 6, 12, 11, 3, 2],
  ]) {
    const m = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({
        color: new T.Color(color).multiplyScalar(power),
        side: T.DoubleSide,
      }),
    );
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    room.add(m);
  }
  const scene = new T.Scene();
  scene.environment = new T.PMREMGenerator(gl).fromScene(room, 0.03).texture;
  scene.environmentIntensity = 0.55;
  const sun = new T.DirectionalLight('#fff0dc', 3.1);
  sun.position.set(-4, 7, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 });
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 5;
  scene.add(sun);
  const cam = new T.PerspectiveCamera(24, 1, 0.1, 60);
  window.grow = (name) => {
    const f = flower(KINDS[name]);
    scene.add(f);
    cam.position.set(0, 8.6, 5.4);
    cam.lookAt(0, 0.05, 0);
    gl.render(scene, cam);
    scene.remove(f);
    return gl.domElement.toDataURL('image/png');
  };
  return Object.keys(KINDS);
})();
