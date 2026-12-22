export {};

/** Design mode: draws the controls over the editing frame and saves every gesture to the draft. */
interface Picked {
  target: string;
  tag: string;
  label: string;
  rect: { x: number; y: number; w: number; h: number };
  parentWidth: number;
  styles: Record<string, string>;
  values: { all?: Record<string, string>; phone?: Record<string, string> };
  crumbs: { target: string; label: string }[];
  around: unknown[];
  canUp: boolean;
  canDown: boolean;
}
interface Rule {
  target: string;
  phone?: boolean;
  set: Record<string, string | null>;
}

const root = document.querySelector<HTMLElement>('[data-editor]')!;
const layer = root.querySelector<HTMLElement>('[data-touch]')!;
const canvas = document.getElementById('canvas')!;
const frame = canvas.querySelector('iframe')!;
const $ = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!;

const box = $('[data-touch-box]');
const dock = $('[data-touch-dock]');
const note = $('[data-touch-note]');
const crumbs = $('[data-touch-crumbs]');
const swatches = $('[data-touch-swatches]');
const askForm = $<HTMLFormElement>('[data-touch-ask]');
const askInput = askForm.querySelector('input')!;
const scope = $<HTMLButtonElement>('[data-touch-scope]');
const undoButton = $<HTMLButtonElement>('[data-touch-undo]');

let picked: Picked | null = null;
let viewport = 1280;
let palette: string[] = [];
let designing = false;
let allScreens = false;
const history: Rule[][] = [];

const post = (type: string, data: object = {}) =>
  frame.contentWindow!.postMessage({ touch: true, type, ...data }, '*');

/** Frame pixels to canvas pixels. */
const scale = () => frame.getBoundingClientRect().width / (frame.offsetWidth || 1);
const narrow = () => viewport <= 640;
const phoneOnly = () => narrow() && !allScreens;

let noteTimer = 0;
function say(text: string, tone: 'ok' | 'bad' | 'busy' = 'ok') {
  note.textContent = text;
  note.dataset.tone = tone;
  note.hidden = !text;
  clearTimeout(noteTimer);
  if (tone !== 'busy') noteTimer = window.setTimeout(() => (note.hidden = true), 3500);
}

/* ---------- Saving: one request at a time, in the order of the gestures. ---------- */
let queue: Promise<unknown> = Promise.resolve();
function send(fields: Record<string, string>): Promise<Record<string, unknown>> {
  const run = async () => {
    const form = new FormData();
    form.set('path', root.dataset.path!);
    form.set('hash', root.dataset.hash!);
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    try {
      const res = await fetch(root.dataset.action!, { method: 'POST', body: form });
      return (await res.json()) as Record<string, unknown>;
    } catch {
      return { ok: false, error: 'Could not save. Check the connection and try again.' };
    }
  };
  const next = queue.then(run);
  queue = next;
  return next;
}

async function store(rules: Rule[]) {
  const r = await send({ action: 'touch-save', rules: JSON.stringify(rules) });
  if (!r.ok) return say(String(r.error), 'bad');
  root.dataset.hash = String(r.hash);
  const publish = root.querySelector<HTMLButtonElement>('[data-publish]');
  if (publish) publish.disabled = false;
  const state = root.querySelector<HTMLElement>('[data-state]');
  if (state) state.textContent = 'Saved to the draft. Visitors see it after you publish.';
}

/** Show now, save in the background, remember how to take it back. */
function change(set: Record<string, string>, target = picked!.target, values = picked?.values) {
  const phone = phoneOnly();
  const before = (phone ? values?.phone : values?.all) ?? {};
  const rules: Rule[] = [{ target, phone, set }];
  const undo: Rule[] = [
    { target, phone, set: Object.fromEntries(Object.keys(set).map((p) => [p, before[p] ?? null])) },
  ];
  // Sizes for wide screens stay off phones, so "All screens" on a phone writes both.
  if (narrow() && allScreens) {
    rules.push({ target, phone: true, set });
    undo.push({
      target,
      phone: true,
      set: Object.fromEntries(Object.keys(set).map((p) => [p, values?.phone?.[p] ?? null])),
    });
  }
  history.push(undo);
  undoButton.disabled = false;
  post('apply', { rules });
  void store(rules);
}

/* ---------- Gestures ---------- */
const px = (name: string) => parseFloat(picked!.styles[name] ?? '') || 0;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

const actions: Record<string, () => void> = {
  'size-down': () => change({ 'font-size': `${clamp(px('font-size') / 1.12, 10, 160)}px` }),
  'size-up': () => change({ 'font-size': `${clamp(px('font-size') * 1.12, 11, 160)}px` }),
  'space-down': () => space(-8),
  'space-up': () => space(8),
  round: () => {
    const steps = [0, 8, 16, 28, 999];
    const now = px('border-radius');
    change({ 'border-radius': `${steps.find((s) => s > now) ?? 0}px` });
  },
  align: () => {
    const order = ['left', 'center', 'right'];
    const now = picked!.styles['text-align'] === 'start' ? 'left' : picked!.styles['text-align']!;
    change({ 'text-align': order[(order.indexOf(now) + 1) % 3]! });
  },
  up: () => move('up'),
  down: () => move('down'),
};

function space(step: number) {
  const top = clamp(px('padding-top') + step, 0, 200);
  const bottom = clamp(px('padding-bottom') + step, 0, 200);
  change({ 'padding-top': `${top}px`, 'padding-bottom': `${bottom}px` });
}

/** Moving changes the source of the page, so the frame is loaded again afterwards. */
async function move(direction: 'up' | 'down') {
  if (!(root.querySelector<HTMLButtonElement>('[data-save]')?.disabled ?? true)) {
    return say('Save your text changes first, then move blocks.', 'bad');
  }
  say('Moving…', 'busy');
  const r = await send({ action: 'touch-save', move: direction, target: picked!.target });
  if (!r.ok) return say(String(r.error), 'bad');
  sessionStorage.setItem('eol-design', '1');
  location.reload();
}

dock.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!b || !picked) return;
  if (b.dataset.do) actions[b.dataset.do]!();
  else if (b.dataset.color) {
    const background = swatches.dataset.mode === 'background-color';
    change({ [background ? 'background-color' : 'color']: b.dataset.color });
  } else if (b.dataset.paint) {
    swatches.dataset.mode = b.dataset.paint;
    swatches.hidden = false;
    for (const o of dock.querySelectorAll('[data-paint]')) {
      o.setAttribute('aria-pressed', String(o === b));
    }
  }
});

scope.addEventListener('click', () => {
  allScreens = !allScreens;
  draw();
});

undoButton.addEventListener('click', () => {
  const rules = history.pop();
  if (!rules) return;
  undoButton.disabled = history.length === 0;
  post('apply', { rules });
  void store(rules);
});

/* Corner handle: text grows with it, other things get wider or narrower. */
for (const handle of box.querySelectorAll<HTMLElement>('[data-grip]')) {
  handle.addEventListener('pointerdown', (start) => {
    if (!picked) return;
    start.preventDefault();
    handle.setPointerCapture(start.pointerId);
    const s = scale();
    const el = picked;
    // The frame reports the dragged values while we drag: undo needs the ones from before.
    const values = structuredClone(el.values);
    const grip = handle.dataset.grip!;
    const font = px('font-size');
    const top = px('padding-top');
    const bottom = px('padding-bottom');
    let set: Record<string, string> | null = null;
    const drag = (e: PointerEvent) => {
      const dx = (e.clientX - start.clientX) / s;
      const dy = (e.clientY - start.clientY) / s;
      if (grip === 'width') {
        const share = clamp(((el.rect.w + dx) / el.parentWidth) * 100, 10, 100);
        set = { width: `${share}%`, 'max-width': '100%' };
        say(`Width ${share}%`, 'busy');
      } else if (grip === 'space') {
        const t = clamp(top + dy / 2, 0, 240);
        const b = clamp(bottom + dy / 2, 0, 240);
        set = { 'padding-top': `${t}px`, 'padding-bottom': `${b}px` };
        say(`Spacing ${t}px`, 'busy');
      } else {
        const size = clamp(font * (1 + dx / Math.max(el.rect.w, 80)), 10, 160);
        set = { 'font-size': `${size}px` };
        say(`Size ${size}px`, 'busy');
      }
      post('apply', { rules: [{ target: el.target, phone: phoneOnly(), set }] });
    };
    const end = () => {
      handle.removeEventListener('pointermove', drag);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      note.hidden = true;
      if (set) change(set, el.target, values);
    };
    handle.addEventListener('pointermove', drag);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });
}

askForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const wish = askInput.value.trim();
  if (!wish || !picked) return;
  const target = picked.target;
  const values = structuredClone(picked.values);
  say('Thinking about it…', 'busy');
  layer.dataset.busy = '1';
  const r = await send({
    action: 'touch-ask',
    wish,
    context: JSON.stringify({ target, elements: picked.around, viewport }),
  });
  delete layer.dataset.busy;
  if (!r.ok) return say(String(r.error), 'bad');
  const rules = r.rules as Rule[];
  // Hand-made values of the selected element come back on undo; other elements lose the new ones.
  history.push(
    rules.map((x) => {
      const old = x.target === target ? (x.phone ? values.phone : values.all) : undefined;
      return {
        ...x,
        set: Object.fromEntries(Object.keys(x.set).map((p) => [p, old?.[p] ?? null])),
      };
    }),
  );
  undoButton.disabled = false;
  post('apply', { rules });
  await store(rules);
  askInput.value = '';
  say(String(r.summary || 'Done.'));
});

/* ---------- Drawing ---------- */
function draw() {
  const on = designing && !!picked;
  box.hidden = !on;
  dock.hidden = !on;
  $('[data-touch-hint]').hidden = !designing || !!picked;
  if (!picked || !designing) return;
  place();
  $('[data-touch-name]').textContent = picked.label;
  scope.hidden = !narrow();
  scope.textContent = allScreens ? 'All screens' : 'Phone only';
  $<HTMLButtonElement>('[data-do=up]').disabled = !picked.canUp;
  $<HTMLButtonElement>('[data-do=down]').disabled = !picked.canDown;
  crumbs.replaceChildren(
    ...picked.crumbs.map((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = c.label;
      b.setAttribute('aria-current', String(i === picked!.crumbs.length - 1));
      b.addEventListener('click', () => post('pick', { target: c.target }));
      return b;
    }),
  );
}

function place() {
  if (!picked) return;
  const s = scale();
  const f = frame.getBoundingClientRect();
  const c = canvas.getBoundingClientRect();
  const { x, y, w, h } = picked.rect;
  box.style.transform = `translate(${f.left - c.left + x * s - canvas.clientLeft}px, ${f.top - c.top + y * s - canvas.clientTop}px)`;
  box.style.width = `${w * s}px`;
  box.style.height = `${h * s}px`;
}

function paintSwatches() {
  swatches.replaceChildren(
    ...[...new Set([...palette, 'rgb(255, 255, 255)', 'rgb(17, 17, 17)'])].map((color) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.color = color;
      b.style.background = color;
      b.setAttribute('aria-label', `Colour ${color}`);
      return b;
    }),
  );
}

/* ---------- Modes ---------- */
function setMode(design: boolean) {
  designing = design;
  layer.hidden = !design;
  root.classList.toggle('designing', design);
  for (const b of root.querySelectorAll<HTMLElement>('[data-mode]')) {
    b.setAttribute('aria-pressed', String((b.dataset.mode === 'design') === design));
  }
  for (const other of root.querySelectorAll('[data-picture], [data-link]')) {
    if (design) other.classList.add('hidden');
  }
  if (!design) picked = null;
  post('mode', { on: design });
  draw();
}
for (const b of root.querySelectorAll<HTMLElement>('[data-mode]')) {
  b.addEventListener('click', () => setMode(b.dataset.mode === 'design'));
}

// The site screen links straight into a mode (?mode=design). It applies once, not on reloads.
const address = new URL(location.href);
const asked = address.searchParams.get('mode');
if (asked) {
  if (asked === 'design') sessionStorage.setItem('eol-design', '1');
  else sessionStorage.removeItem('eol-design');
  address.searchParams.delete('mode');
  window.history.replaceState(null, '', address);
}

addEventListener('message', (e) => {
  if (e.source !== frame.contentWindow || !e.data?.touch) return;
  const m = e.data as {
    type: string;
    el?: Picked | null;
    rect?: Picked['rect'];
    viewport?: number;
    palette?: string[];
  };
  if (m.type === 'ready') {
    palette = m.palette ?? [];
    paintSwatches();
    const asked = new URLSearchParams(location.search).has('design');
    if (designing || asked || sessionStorage.getItem('eol-design')) setMode(true);
    sessionStorage.removeItem('eol-design');
  } else if (m.type === 'rect' && picked && m.rect) {
    picked.rect = m.rect;
    place();
  } else if (m.type === 'select' || m.type === 'update') {
    picked = m.el ?? null;
    viewport = m.viewport ?? viewport;
    draw();
  }
});
addEventListener('keydown', (e) => {
  if (designing && (e.metaKey || e.ctrlKey) && e.key === 'z' && e.target !== askInput) {
    e.preventDefault();
    undoButton.click();
  }
});
post('hello');
frame.addEventListener('load', () => post('hello'));
new ResizeObserver(() => requestAnimationFrame(place)).observe(canvas);
new MutationObserver(() => requestAnimationFrame(place)).observe(frame, {
  attributes: true,
  attributeFilter: ['style'],
});
