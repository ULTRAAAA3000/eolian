/* global document */
// "Old site, new home": a flower shop's site of 2009, Eolian Transplant, then a new look.
import {
  clamp,
  cutTo,
  ending,
  film,
  follow,
  glide,
  H,
  lerp,
  picture,
  run,
  spring,
  stage,
  W,
  words,
} from './stage.js';

const END = 17.1;
const PACK = 7.75; // pages and pictures leave the old window
const HOME = 10.15; // the window turns and stands at its new address
const WIPE = 14.1; // the new look
const FLOWERS = [
  // where each picture is on the old page
  ['peony', 176, 402],
  ['dahlia', 400, 402],
  ['daisy', 624, 402],
  ['anemone', 232, 755],
  ['ranunculus', 568, 755],
];

run({
  fps: 60,
  length: 20.2,
  cues: {
    voice: { a: 0.12, b: 2.15, c: 4.6, d: 6.6, e: 7.8, f: 10.35, g: 11.8, h: 12.98, i: 15.5 },
    sounds: [
      ['pop', 0.05],
      ['whoosh', 1.75],
      ['pop', 2.15],
      ['pop', 3.35],
      ['whoosh', 4.3],
      ...Array.from({ length: 12 }, (_, i) => ['key', 4.98 + i * 0.062]),
      ['tap', 5.95],
      ['tick', 6.15, 0],
      ['swipe', 6.3],
      ['tap', 7.5],
      ...Array.from({ length: 9 }, (_, i) => ['swipe', PACK + 0.1 + i * 0.17]),
      ...Array.from({ length: 6 }, (_, i) => ['tick', PACK + 0.85 + i * 0.25, i]),
      ['chime', 9.75],
      ['whip', HOME - 0.1],
      ['boom', HOME + 0.55],
      ['pop', 11.78],
      ...Array.from({ length: 14 }, (_, i) => ['key', 13.0 + i * 0.06]),
      ['whip', WIPE - 0.35],
      ['boom', WIPE + 0.1],
      ...Array.from({ length: 5 }, (_, i) => ['pop', WIPE + 0.35 + i * 0.11]),
      ['birds', 15.0],
      ['whoosh', END],
      ['warm', END + 0.35],
    ],
  },
  async setup() {
    const s = stage({
      ambient: 0.18,
      lights: [
        { color: '#fff3e2', power: 8, size: [6, 26], at: [-16, 5, 8] },
        { color: '#dcebff', power: 6, size: [4, 22], at: [17, 1, 4] },
        { color: '#ffffff', power: 3, size: [22, 5], at: [0, 19, 9] },
      ],
    });
    const { T } = s;
    const phone = s.phone(0x6a6d72);
    const pane = s.device({
      w: 800,
      h: 1200,
      r: 26,
      depth: 0.34,
      rim: 0.09,
      color: 0x8b8d92,
      bar: 60,
      res: 2.4,
      face: 0xf1f0ec,
    });
    const [old, move, same, fresh, freshPhone] = await Promise.all(
      ['move-old', 'move-phone', 'move-same', 'move-new', 'move-new-phone'].map(film),
    );
    const m = move.marks;
    const cut = [
      [4.3, 0],
      [4.75, m.address],
      [5.72, m.typed],
      [5.95, move.taps[1]],
      [6.15, m.found],
      [6.3, m.found + 0.3],
      [7.05, m.proof - 0.2],
      [7.12, m.check - 0.35],
      [7.5, move.taps.at(-1)],
      [PACK, m.copying],
      [9.7, m.ready],
      [10.6, m.ready + 0.6],
    ];

    // every page and every picture, as cards that fly from the old window into the phone
    const cards = [];
    const card = async (img, w, h, x, y, i) => {
      const c = Object.assign(document.createElement('canvas'), {
        width: w * 2.2,
        height: h * 2.2,
      });
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, c.width, (img.height / img.width) * c.width);
      const map = new T.CanvasTexture(c);
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = 8;
      const mesh = new T.Mesh(
        new T.PlaneGeometry(w / 100, h / 100),
        new T.MeshBasicMaterial({ map, toneMapped: false, side: T.DoubleSide, transparent: true }),
      );
      const rim = new T.Mesh(
        new T.PlaneGeometry(w / 100 + 0.14, h / 100 + 0.14),
        new T.MeshBasicMaterial({
          color: '#ffffff',
          toneMapped: false,
          side: T.DoubleSide,
          transparent: true,
        }),
      );
      rim.position.z = -0.01;
      mesh.add(rim);
      s.scene.add(mesh);
      cards.push({ mesh, rim, x, y, i, at: PACK + 0.05 + i * 0.17 });
    };
    const pages = [];
    for (const n of [0, 1, 2, 3]) pages.push((await old.at(n / 60)).img);
    let i = 0;
    for (const [name, x, y] of FLOWERS) {
      await card(await picture(`../out/reels/flowers/${name}.jpg`), 200, 200, x, y, i++);
      if (pages[i]) await card(pages[i], 340, 310, 400, 560, i++ + 0.01);
    }
    const sameImg = (await same.at(0)).img;

    const turn = Math.PI * 2;
    // the window
    const paneAt = [
      { t: 0, x: 0, y: 0, z: 0, rx: -0.12, ry: 0.3, rz: -0.04 },
      { t: 0.0, over: 2.4, ry: -0.14, rx: -0.03, rz: 0.015 },
      { t: 1.9, over: 1.2, rx: 0.14, ry: 0.16, rz: -0.02 },
      { t: 3.2, over: 1.2, ry: -0.1, rz: 0.03 },
      { t: 4.2, over: 1.1, x: -0.4, y: 2.2, z: -11, rx: 0, ry: 0.24, rz: 0 },
      { t: 7.45, over: 0.9, x: -1.9, y: 3.6, z: -7, ry: 0.42 },
      { t: HOME - 0.1, over: 1.15, x: 0, y: 0, z: 0, ry: turn - 0.12, rx: -0.02 },
      { t: 11.5, over: 1.6, ry: turn + 0.14, rx: 0.03 },
      { t: 13.2, over: 1.6, ry: turn - 0.06, rx: 0 },
      { t: 14.95, over: 1.2, x: -1.1, y: 1.2, z: -5, ry: turn + 0.36 },
    ];
    const phoneAt = [
      { t: 0, x: 0.3, y: -19, z: 4, rx: -0.6, ry: -0.5, rz: 0.1 },
      { t: 4.15, over: 1.05, x: 0, y: 0, rx: -0.05, ry: 0.24, rz: -0.03 },
      { t: 5.6, over: 1.3, ry: -0.2, rz: 0.02, rx: 0.06 },
      { t: 7.45, over: 0.9, x: 1.55, y: -2.7, z: 3, ry: -0.3, rx: 0.02, rz: 0 },
      { t: HOME - 0.2, over: 0.8, y: -19, rx: 0.5, rz: -0.2 },
      { t: 14.85, over: 1.15, x: 1.75, y: -2.5, z: 3.4, rx: 0, ry: -0.3, rz: 0.02 },
      { t: 16, over: 1.6, ry: -0.12 },
    ];
    // the camera: a point of the world, or (on: 1) a point of the phone's screen
    const eye = [
      { t: 0, x: 0.1, y: 2.9, far: 21, on: 0, fx: 195, fy: 330, px: 0.5, py: 0.5 },
      { t: 0.25, over: 1.6, x: 0, y: 1.9, far: 36 },
      { t: 1.8, over: 1.15, x: 0, y: -2.2, far: 21 },
      { t: 3.1, over: 1.4, x: 0.2, y: -2.7, far: 18.6 },
      { t: 4.2, over: 1.1, on: 1, far: 15.6, py: 0.6 },
      { t: 6.05, over: 0.9, fy: 360, far: 15.2 },
      { t: 7.4, over: 1.0, on: 0, x: 0, y: 0.9, far: 35, py: 0.5 },
      { t: HOME - 0.1, over: 1.2, y: 2.5, far: 38 },
      { t: 12.6, over: 1.5, y: 1.5, far: 35 },
      { t: 14.9, over: 1.3, y: 0.5, far: 34.5 },
      { t: 16, over: 1.5, far: 33 },
    ];
    const CREAM = '#fff9e8';
    const say = words([
      {
        t: -0.62,
        until: 1.95,
        text: 'This website|is from <i>2009.</i>',
        y: 190,
        cls: 'sticker',
        color: CREAM,
        size: 126,
      },
      {
        t: 2.12,
        until: 3.25,
        text: 'The password|is <i>lost.</i>',
        y: 190,
        cls: 'sticker',
        color: CREAM,
        size: 126,
      },
      {
        t: 3.32,
        until: 4.42,
        text: 'The developer|is <i>gone.</i>',
        y: 190,
        cls: 'sticker',
        tilt: 2.5,
        color: CREAM,
        size: 126,
      },
      {
        t: 4.55,
        until: 6.3,
        text: 'Paste the <i>address.</i>',
        y: 250,
        cls: 'sticker',
        color: CREAM,
        size: 112,
      },
      {
        t: 6.5,
        until: 7.62,
        text: 'Prove it’s <i>yours.</i>',
        y: 250,
        cls: 'sticker',
        tilt: 2.5,
        color: CREAM,
        size: 118,
      },
      {
        t: 7.8,
        until: 10.05,
        text: 'Every page.|Every <i>picture.</i>',
        y: 180,
        cls: 'sticker',
        color: CREAM,
        size: 118,
        gap: 0.18,
      },
      {
        t: 10.4,
        until: 11.6,
        text: 'Same site.|New <i>home.</i>',
        y: 140,
        cls: 'sticker',
        tilt: 2.5,
        color: CREAM,
        size: 132,
      },
      {
        t: 11.75,
        until: 12.85,
        text: 'Now you|just <i>ask.</i>',
        y: 140,
        cls: 'sticker',
        color: CREAM,
        size: 132,
      },
      {
        t: 15.45,
        until: END + 0.3,
        text: 'Old site.|New <i>life.</i>',
        y: 140,
        cls: 'sticker',
        tilt: 2.5,
        color: CREAM,
        size: 132,
      },
    ]);
    const end = ending(END, {
      line: 'Move your old website<br>to a new home.',
      url: 'eolian.app',
      small: 'Free open beta',
    });
    document.body.style.setProperty('--sticker', '#d6246e');
    // what the owner says, letter by letter
    const ask = document.createElement('div');
    ask.style.cssText =
      'position:absolute;left:90px;right:90px;top:190px;background:#fff;color:#14201a;border-radius:70px 70px 14px 70px;padding:48px 60px 54px;font:500 78px/1.12 Geist;letter-spacing:-.03em;box-shadow:0 40px 90px rgba(10,30,20,.35);transform-origin:100% 100%';
    document.getElementById('words').appendChild(ask);
    const ASK = 'Make it feel like today.';

    const wave = (x, t, from, a, b, cx = W / 2, cy = H * 0.6) => {
      const k = clamp((t - from) / 0.7);
      if (k <= 0) return;
      const e = x.createRadialGradient(W * 0.5, H * 0.5, 60, W * 0.5, H * 0.5, H * 0.75);
      e.addColorStop(0, a);
      e.addColorStop(1, b);
      x.fillStyle = e;
      x.beginPath();
      x.arc(cx, cy, glide(k) * 1700, 0, 7);
      x.fill();
    };
    const paint = (t) => {
      const x = s.back;
      const g = x.createRadialGradient(W * 0.5, H * 0.45, 60, W * 0.5, H * 0.5, H * 0.75);
      g.addColorStop(0, '#d9d3c6');
      g.addColorStop(1, '#a29a8a');
      x.fillStyle = g;
      x.fillRect(0, 0, W, H);
      wave(x, t, PACK - 0.35, '#fbe3ea', '#efb3c8', W * 0.7, H * 0.7);
      wave(x, t, HOME + 0.3, '#dff0de', '#a3cfae');
      wave(x, t, WIPE, '#2a6147', '#0f2a1d', W * 0.5, H * 0.3);
      s.backDone();
    };
    const at = new T.Vector3();
    return {
      stage: s,
      async draw(t) {
        paint(t);
        const c = follow(eye, t);
        const [a, b] = [follow(paneAt, t), follow(phoneAt, t)];
        const sway = Math.sin(t * 0.8) * 0.014;
        pane.pose({ ...a, ry: a.ry + sway, rx: a.rx + Math.sin(t * 1.1) * 0.008 });
        phone.pose({ ...b, ry: b.ry - sway, y: b.y + Math.sin(t * 1.3) * 0.03 });
        phone.group.visible = (t > 4.1 && t < HOME + 0.8) || t > 14.8;

        // the window
        const turned = t >= HOME + 0.42;
        const url = turned ? same.note : 'rosalinda.example';
        const k = clamp((t - WIPE) / 0.75);
        const bar = turned ? { top: '#eef1ee', ink: '#14201a' } : { top: '#d4d0c8', ink: '#222' };
        if (k > 0) {
          const f = await fresh.at(clamp((t - WIPE - 0.05) * 1.0, 0, fresh.length));
          pane.show(`wipe${k}${f.img.src}`, k < 1 ? sameImg : f.img, {
            ...bar,
            url,
            paint(x) {
              if (k >= 1) return;
              x.save();
              x.beginPath();
              x.arc(400, 60, glide(k) * 1500, 0, 7);
              x.clip();
              x.drawImage(f.img, 0, 60, 800, (f.img.height / f.img.width) * 800);
              x.restore();
            },
          });
        } else {
          const img = turned ? sameImg : pages[0];
          pane.show(url, img, { ...bar, url });
        }
        pane.point({ x: 0, y: 0, up: 1, seen: 0, t: 0 });
        pane.shadow.material.opacity = 0.42;

        // the phone
        if (t < 14) {
          const f = await move.at(cutTo(cut, t));
          phone.show(f.img.src, f.img, { top: '#ffffff', ink: '#0e1424' });
          phone.point({ ...f, seen: f.seen * (1 - clamp((t - 7.7) * 6)) }, move.taps);
        } else {
          const f = await freshPhone.at(clamp(t - 15.05, 0, freshPhone.length));
          phone.show(`new${f.img.src}`, f.img, { top: '#f4eee2', ink: '#17392a' });
          phone.point({ ...f, seen: 0 });
        }
        phone.shadow.material.opacity = 0.5;

        // the cards on their way
        const goal = phone.spot(195, 470);
        for (const q of cards) {
          const l = (t - q.at) / 1.15;
          q.mesh.visible = l > 0 && l < 1;
          if (!q.mesh.visible) continue;
          const f = pane.spot(q.x, q.y + 60);
          const u = glide(l);
          const side = Math.sin(q.i * 2.4);
          const lift = Math.sin(Math.PI * Math.pow(u, 0.8));
          q.mesh.position.set(
            lerp(f.x, goal.x, u) + side * 2.6 * lift,
            lerp(f.y, goal.y, u) + (1.5 + Math.cos(q.i * 1.7) * 1.6) * lift,
            lerp(f.z + 0.1, goal.z + 0.2, u) + 5.5 * lift,
          );
          q.mesh.rotation.set(
            lift * 0.5 * Math.cos(q.i * 3),
            lerp(a.ry, b.ry, u) + side * 0.9 * lift,
            side * 0.35 * lift,
          );
          q.mesh.scale.setScalar(lerp(1, 0.32, Math.pow(u, 2.2)) * (1 + 0.12 * lift));
          q.mesh.material.opacity = q.rim.material.opacity = clamp((1 - l) * 9);
        }

        at.set(c.x, c.y, 0).lerp(phone.spot(c.fx, c.fy), c.on);
        s.look(at, c.far, c.px, c.py);
      },
      overlay(t) {
        say(t);
        const l = t - 12.9;
        const gone = glide((t - WIPE + 0.12) / 0.45);
        ask.style.display = l > 0 && gone < 1 ? 'block' : 'none';
        ask.style.transform = `translateY(${-gone * 700}px) scale(${lerp(0.5, 1, spring(l, 15, 0.6))}) rotate(${gone * -8}deg)`;
        ask.style.opacity = clamp(l * 12);
        const n = Math.floor(clamp((l - 0.08) / 0.85) * ASK.length);
        ask.innerHTML = `${ASK.slice(0, n)}<span style="color:transparent">${ASK.slice(n)}</span>`;
        end(t);
      },
      probe: () => [
        ...[pane.spot(0, 0), pane.spot(800, 1200)].map(s.project),
        ...[phone.spot(0, 0), phone.spot(390, 844)].map((v) =>
          phone.group.visible ? s.project(v) : [0, 0],
        ),
      ],
    };
  },
});
