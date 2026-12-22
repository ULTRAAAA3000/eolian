import type { StyleRule } from '@eolian/core';
import { mergeRules, renameRules, Sheet, type Rename } from '../lib/touch/sheet';
import { hooks } from './editor-hooks';

/** Design mode: draws the controls over the editing frame and saves every gesture to the draft. */
interface Picked {
  target: string;
  tag: string;
  label: string;
  rect: { x: number; y: number; w: number; h: number };
  /** How width works at this place of the layout, see `sizing` in frame-script.js. */
  size: { full: number; follow: 0 | 0.5 | 1; fix: Record<string, string>; line: string | null };
  /** Gradients that would hide a plain colour. */
  colour: { gradient: boolean; clipped: boolean };
  styles: Record<string, string>;
  /** It has words of its own, so "size" means the size of the text. */
  text: boolean;
  crumbs: { target: string; label: string }[];
  around: unknown[];
  /** The neighbours it can change places with. */
  up: string | null;
  down: string | null;
}
type Step = StyleRule[] | { move: string; with: string };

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
const body = $<HTMLFieldSetElement>('[data-touch-body]');
const reply = $('[data-touch-reply]');
const sizeInput = $<HTMLInputElement>('[data-touch-size]');
const sizeValue = $('[data-touch-size-value]');
const saved = $('[data-touch-saved]');
const again = $<HTMLButtonElement>('[data-touch-again]');
const resetButton = $<HTMLButtonElement>('[data-touch-reset]');
const customColor = $<HTMLInputElement>('[data-touch-custom]');
const face = root.querySelector('[data-touch-face]') as unknown as HTMLSelectElement;

let picked: Picked | null = null;
let viewport = 1280;
let palette: string[] = [];
let fonts: string[] = [];
let designing = false;
let allScreens = false;
/** A handle or slider is being held: reports from the page must not move it. */
let holding = false;
let sheet = new Sheet();
let history: Step[] = [];

const post = (type: string, data: object = {}) =>
  frame.contentWindow!.postMessage({ touch: true, type, ...data }, '*');

/** Frame pixels to canvas pixels. */
const scale = () => frame.getBoundingClientRect().width / (frame.offsetWidth || 1);
const narrow = () => viewport <= 640;
const screen = () => ({ narrow: narrow(), all: allScreens });

let noteTimer = 0;
function say(text: string, tone: 'ok' | 'bad' | 'busy' = 'ok') {
  note.textContent = text;
  note.dataset.tone = tone;
  note.hidden = !text;
  clearTimeout(noteTimer);
  if (tone !== 'busy') noteTimer = window.setTimeout(() => (note.hidden = true), 3500);
}

/* ---------- Saving: one request at a time, in the order of the gestures. ---------- */
async function send(fields: Record<string, string>): Promise<Record<string, unknown>> {
  const form = new FormData();
  form.set('path', root.dataset.path!);
  form.set('hash', root.dataset.hash!);
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  try {
    // keepalive: a save on its way arrives even when the page is closed.
    const res = await fetch(root.dataset.action!, {
      method: 'POST',
      body: form,
      keepalive: fields.action === 'touch-save' && (fields.rules ?? '').length < 50_000,
    });
    if (res.redirected || !res.headers.get('content-type')?.includes('json')) {
      return { ok: false, error: 'You may be signed out. Reload the page and sign in.' };
    }
    return { ...((await res.json()) as object), stale: res.status === 409 };
  } catch {
    return { ok: false, error: 'No answer. Check the connection.' };
  }
}

let jobs: Step[] = [];
let running: Promise<boolean> | null = null;

function enqueue(step: Step) {
  const last = jobs[jobs.length - 1];
  // Gestures made while a save is on its way go out together. The first job may be on its way.
  if (Array.isArray(step) && Array.isArray(last) && (jobs.length > 1 || !running)) {
    jobs[jobs.length - 1] = mergeRules([...last, ...step]);
  } else jobs.push(step);
  return settle();
}

/** Saves everything that waits. False: it stopped at something that could not be saved. */
const settle = (): Promise<boolean> => (running ??= work());

async function work(): Promise<boolean> {
  await null; // `running` is set from here on, and cleared in the same step the work ends.
  try {
    return await saveAll();
  } finally {
    running = null;
  }
}

async function saveAll(): Promise<boolean> {
  while (jobs.length > 0) {
    const job = jobs[0]!;
    savedState('Saving…', 'busy');
    const r = await send(
      Array.isArray(job)
        ? { action: 'touch-save', rules: JSON.stringify(job) }
        : { action: 'touch-save', move: job.move, with: job.with },
    );
    if (!r.ok) {
      // A block that cannot be moved is not worth another try; a change of style is.
      if (!Array.isArray(job) && !r.stale) {
        jobs.shift();
        history = history.filter((step) => step !== job);
        say(String(r.error), 'bad');
        continue;
      }
      savedState(`Not saved. ${String(r.error)}`, 'bad');
      again.hidden = false;
      again.dataset.reload = r.stale ? '1' : '';
      again.textContent = r.stale ? 'Reload the page' : 'Try again';
      return false;
    }
    jobs.shift();
    root.dataset.hash = String(r.hash);
    const anchors = r.anchors as Record<string, string>;
    if (Object.keys(anchors).length > 0) {
      rename((t) => anchors[t] ?? t);
      post('named', { anchors });
    }
    if (!Array.isArray(job)) moved(job, r.order as number[], r.regions as number[], anchors);
  }
  savedState('Saved to draft. Publish to show visitors.');
  const publish = root.querySelector<HTMLButtonElement>('[data-publish]');
  if (publish) publish.disabled = false;
  const state = root.querySelector<HTMLElement>('[data-state]');
  if (state && root.querySelector<HTMLButtonElement>('[data-save]')?.disabled) {
    state.textContent = 'Saved to the draft. Visitors see it after you publish.';
  }
  return true;
}

/** Elements got other names: everything that still speaks of them follows. */
function rename(to: Rename) {
  // A move waiting to be saved is the same object in both lists, and stays so.
  const done = new Map<Step, Step>();
  const inStep = (step: Step): Step => {
    const next =
      done.get(step) ??
      (Array.isArray(step) ? renameRules(step, to) : { move: to(step.move), with: to(step.with) });
    done.set(step, next);
    return next;
  };
  sheet.rename(to);
  history = history.map(inStep);
  jobs = jobs.map(inStep);
  if (picked) picked.target = to(picked.target);
}

function moved(
  job: { move: string; with: string },
  order: number[],
  regions: number[],
  anchors: Record<string, string>,
) {
  const name = (t: string) => anchors[t] ?? t;
  post('moved', { target: name(job.move), other: name(job.with), order, regions });
  hooks.renumber?.(regions);
  const place = new Map(order.map((old, now) => [old, now]));
  rename((t) =>
    t.replace(
      /^(\[data-eol-at=")(\d+)/,
      (_, head: string, n: string) => head + place.get(Number(n)),
    ),
  );
}

again.addEventListener('click', () => {
  if (again.dataset.reload) {
    jobs = [];
    location.reload();
  } else void settle();
});
hooks.settle = async () => {
  // The page is about to be loaded again: come back to the mode it was in.
  if (designing) sessionStorage.setItem('eol-design', '1');
  return jobs.length === 0 || settle();
};
addEventListener('beforeunload', (e) => {
  if (jobs.length > 0) e.preventDefault();
});

/** What happened to the last change. It stays in the panel: a toast is easy to miss. */
function savedState(text: string, tone: 'ok' | 'bad' | 'busy' = 'ok') {
  saved.textContent = text;
  saved.dataset.tone = tone;
  again.hidden = true;
}

/** Show now, save in the background, remember how to take it back. */
function commit(rules: StyleRule[]) {
  if (rules.length === 0) return;
  history.push(sheet.inverse(rules));
  undoButton.disabled = false;
  play(rules);
}
function play(rules: StyleRule[]) {
  sheet.apply(rules);
  post('apply', { rules });
  void enqueue(rules);
}
const change = (set: Record<string, string>, target = picked!.target) =>
  commit(sheet.spread(target, set, screen()));

/** Only shows it. `drop` puts back what was there. */
const preview = (set: Record<string, string>, target = picked!.target) =>
  post('apply', { rules: sheet.spread(target, set, screen()), quiet: true });
const drop = (set: Record<string, string>, target: string) =>
  post('apply', { rules: sheet.inverse(sheet.spread(target, set, screen())) });

/* ---------- Gestures ---------- */
const px = (name: string) => parseFloat(picked!.styles[name] ?? '') || 0;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

const actions: Record<string, () => void> = {
  smaller: () => step(-1),
  bigger: () => step(1),
  'space-down': () => space(-8),
  'space-up': () => space(8),
  round: () => {
    const steps = [0, 8, 16, 28, 999];
    const now = px('border-radius');
    change({ 'border-radius': `${steps.find((s) => s > now) ?? 0}px` });
  },
  up: () => move(picked!.up),
  down: () => move(picked!.down),
};

/** Padding above and below. Text in a line needs its own box before padding moves anything. */
const spaceSet = (top: number, bottom: number) => ({
  'padding-top': `${top}px`,
  'padding-bottom': `${bottom}px`,
  ...(picked!.styles.display === 'inline' ? { display: 'inline-block' } : {}),
});

function space(step: number) {
  const top = clamp(px('padding-top') + step, 0, 240);
  const bottom = clamp(px('padding-bottom') + step, 0, 240);
  const set = spaceSet(top, bottom);
  Object.assign(picked!.styles, {
    'padding-top': set['padding-top'],
    'padding-bottom': set['padding-bottom'],
  });
  change(set);
}

/** Moving changes the source of the page; the frame does the same once that is saved. */
async function move(other: string | null) {
  if (!other) return;
  // Unsaved words are tied to their place on the page.
  if (!(root.querySelector<HTMLButtonElement>('[data-save]')?.disabled ?? true)) {
    return say('Save your text changes first, then move blocks.', 'bad');
  }
  const step = { move: picked!.target, with: other };
  // Until the page has moved it, the arrows would mean the old neighbours.
  picked!.up = picked!.down = null;
  draw();
  history.push(step);
  undoButton.disabled = false;
  await enqueue(step);
}

function colour(value: string) {
  if (swatches.dataset.mode === 'background-color') {
    return {
      'background-color': value,
      ...(picked!.colour.gradient ? { 'background-image': 'none' } : {}),
    };
  }
  return {
    color: value,
    ...(picked!.colour.clipped ? { '-webkit-text-fill-color': value } : {}),
  };
}
customColor.addEventListener('input', () => {
  holding = true;
  if (picked) preview(colour(customColor.value));
});
customColor.addEventListener('change', () => {
  holding = false;
  if (picked) change(colour(customColor.value));
});

dock.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!b || !picked) return;
  if (b.dataset.do) actions[b.dataset.do]!();
  else if (b.dataset.set) {
    const [prop, value] = b.dataset.set.split(':') as [string, string];
    change({ [prop]: value });
    picked.styles[prop] = value;
    draw();
  } else if (b.dataset.color) {
    change(colour(b.dataset.color));
  } else if (b.dataset.paint) {
    swatches.dataset.mode = b.dataset.paint;
    draw();
  }
});

face.addEventListener('change', () => {
  if (picked && face.value) change({ 'font-family': face.value });
});

/* The size slider shows while it moves and saves once, when let go. */
const slid = () => {
  const n = Number(sizeInput.value);
  sizeValue.textContent = picked!.text ? `${n}px` : `${n}%`;
  return picked!.text ? fontSet(n) : widthSet(n);
};
sizeInput.addEventListener('input', () => {
  if (!picked) return;
  holding = true;
  preview(slid());
});
sizeInput.addEventListener('change', () => {
  holding = false;
  if (picked) change(slid());
});

/* One step smaller or bigger, for when a slider is too fine for a finger. */
function step(direction: 1 | -1) {
  if (picked!.text) {
    const size = clamp(px('font-size') + direction * Math.max(1, px('font-size') * 0.08), 8, 240);
    picked!.styles['font-size'] = `${size}px`;
    change(fontSet(size));
  } else {
    const share = clamp(widthShare() + direction * 5, 5, 100);
    picked!.rect.w = (share / 100) * picked!.size.full;
    change(widthSet(share));
  }
  draw();
}

for (const b of scope.querySelectorAll<HTMLElement>('button')) {
  b.addEventListener('click', () => {
    allScreens = b.dataset.scope === 'all';
    draw();
  });
}

function undo() {
  const step = history.pop();
  if (!step) return;
  undoButton.disabled = history.length === 0;
  if (Array.isArray(step)) play(step);
  else void enqueue(step);
}
undoButton.addEventListener('click', undo);
resetButton.addEventListener('click', () => {
  if (picked) commit(sheet.clearing(picked.target));
});

/* ---------- Size: the text of a text element, the width of anything else. ---------- */
const widthShare = () => clamp((picked!.rect.w / picked!.size.full) * 100, 5, 100);
const widthSet = (share: number): Record<string, string> => ({
  width: `${share}%`,
  ...picked!.size.fix,
});
const fontSet = (size: number): Record<string, string> => ({
  'font-size': `${size}px`,
  ...(picked!.size.line ? { 'line-height': picked!.size.line } : {}),
});
/** Common shares of a row catch the hand a little. */
const SNAPS = [25, 33.3, 50, 66.7, 75, 100];
const snap = (share: number) =>
  SNAPS.find((s) => Math.abs(s - share) < 1) ??
  Math.min(100, Math.max(5, Math.round(share * 10) / 10));

/* Handles. Everything is measured from where the drag started. */
for (const handle of box.querySelectorAll<HTMLElement>('[data-grip]')) {
  handle.addEventListener('pointerdown', (start) => {
    if (!picked || holding) return;
    start.preventDefault();
    holding = true;
    handle.setPointerCapture(start.pointerId);
    layer.dataset.dragging = '1';
    const s = scale();
    const el = picked;
    const grip = handle.dataset.grip!;
    // The outline follows the drag, so the width to count from is the one before it.
    const wide = el.rect.w;
    const font = px('font-size');
    const top = px('padding-top');
    const bottom = px('padding-bottom');
    let set: Record<string, string> | null = null;
    const drag = (e: PointerEvent) => {
      const dx = (e.clientX - start.clientX) / s;
      const dy = (e.clientY - start.clientY) / s;
      if (grip === 'space') {
        const t = clamp(top + dy / 2, 0, 240);
        const b = clamp(bottom + dy / 2, 0, 240);
        set = spaceSet(t, b);
        say(`Spacing ${t}px`, 'busy');
      } else if (grip === 'size' && el.text) {
        // Along the diagonal, in the hand's own pixels: the same pull always gives the same size.
        const pull = (e.clientX - start.clientX + e.clientY - start.clientY) / 2;
        const size = clamp(font + pull * Math.min(0.6, Math.max(0.15, font / 120)), 8, 240);
        set = fontSet(size);
        say(`Text ${size}px`, 'busy');
      } else {
        // Centred things grow on both sides, so the edge stays under the finger.
        const grow = el.size.follow === 0 ? -dx : dx / el.size.follow;
        const share = snap(((wide + grow) / el.size.full) * 100);
        set = widthSet(share);
        say(`Width ${Math.round(share)}%`, 'busy');
      }
      preview(set, el.target);
    };
    const end = (e: PointerEvent) => {
      holding = false;
      handle.removeEventListener('pointermove', drag);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      delete layer.dataset.dragging;
      note.hidden = true;
      if (!set) return;
      // The system took the finger away (a call, a gesture): that is not a decision.
      if (e.type === 'pointercancel') drop(set, el.target);
      else change(set, el.target);
    };
    handle.addEventListener('pointermove', drag);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });
}

/** The model's answer stays under the question until the next one. */
function answer(text: string, tone: 'ok' | 'bad' | 'busy' = 'ok') {
  reply.textContent = text;
  reply.dataset.tone = tone;
  reply.hidden = false;
}

askForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const wish = askInput.value.trim();
  if (!wish || !picked || layer.dataset.busy) return;
  const context = JSON.stringify({ target: picked.target, elements: picked.around, viewport });
  const at = screen();
  answer('Thinking about it…', 'busy');
  layer.dataset.busy = '1';
  const slow = window.setTimeout(
    () => answer('Still thinking. You can go on working…', 'busy'),
    8000,
  );
  // Not in the queue of saves: an answer can take a minute, and changes must not wait for it.
  const r = await send({ action: 'touch-ask', wish, context });
  clearTimeout(slow);
  delete layer.dataset.busy;
  if (!r.ok) return answer(String(r.error), 'bad');
  // Sizes are meant for the screen the person was looking at.
  commit(
    mergeRules(
      (r.rules as StyleRule[]).flatMap((x) =>
        x.phone ? [x] : sheet.spread(x.target, x.set as Record<string, string>, at),
      ),
    ),
  );
  if (askInput.value.trim() === wish) askInput.value = '';
  answer(String(r.summary || 'Done.'));
});

/* ---------- Drawing ---------- */
/** The colour field only takes #rrggbb. */
const hex = (color: string) => {
  const parts = /^rgba?\((\d+), (\d+), (\d+)/.exec(color)?.slice(1) ?? ['255', '255', '255'];
  return `#${parts.map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
};
const titleCase = (font: string) => font.split(',')[0]!.trim();

function draw() {
  const on = designing && !!picked;
  box.hidden = !on;
  dock.hidden = !designing;
  body.disabled = !on;
  $('[data-touch-hint]').hidden = !designing || !!picked;
  $('[data-touch-name]').textContent = picked?.label ?? '';
  $('[data-touch-title]').textContent = picked?.label ?? 'Nothing selected';
  $('[data-touch-tag]').textContent = picked?.tag ?? '';
  scope.hidden = !on;
  $('[data-scope=this]').textContent = narrow() ? 'Phones' : 'Computers, tablets';
  for (const b of scope.querySelectorAll<HTMLElement>('button')) {
    b.setAttribute('aria-pressed', String((b.dataset.scope === 'all') === allScreens));
  }
  resetButton.disabled = !picked || sheet.clearing(picked.target).length === 0;
  crumbs.replaceChildren();
  if (!picked || !designing) return;
  place();
  const styles = picked.styles;
  const size = picked.text ? Math.round(px('font-size')) : widthShare();
  $('[data-touch-size-name]').textContent = picked.text ? 'Text size' : 'Width';
  sizeInput.min = picked.text ? '8' : '5';
  sizeInput.max = picked.text ? String(Math.max(96, Math.round((size * 1.6) / 8) * 8)) : '100';
  // Chrome leaves the thumb in place when only the range changed, so the value moves too.
  sizeInput.value = sizeInput.min;
  sizeInput.value = String(size);
  sizeValue.textContent = picked.text ? `${size}px` : `${size}%`;
  box
    .querySelector('[data-grip=size]')!
    .setAttribute('aria-label', picked.text ? 'Drag to resize text' : 'Drag to resize');
  const current = styles['font-family'] ?? '';
  const options = [...new Set([current, ...fonts, 'system-ui, sans-serif', 'Georgia, serif'])];
  face.replaceChildren(...options.filter(Boolean).map((f) => new Option(titleCase(f), f)));
  face.value = current;
  const align = styles['text-align'] === 'start' ? 'left' : styles['text-align'];
  const weight = parseInt(styles['font-weight'] ?? '', 10) || 400;
  const nearest = weight < 350 ? 300 : weight < 450 ? 400 : weight < 600 ? 500 : 700;
  const now: Record<string, string> = {
    'text-align': align ?? '',
    'font-weight': String(nearest),
  };
  for (const b of dock.querySelectorAll<HTMLElement>('[data-set]')) {
    const [prop, value] = b.dataset.set!.split(':') as [string, string];
    b.setAttribute('aria-pressed', String(now[prop] === value));
  }
  for (const b of dock.querySelectorAll<HTMLElement>('[data-paint]')) {
    b.setAttribute('aria-pressed', String((swatches.dataset.mode || 'color') === b.dataset.paint));
  }
  const mode = swatches.dataset.mode || 'color';
  const colourNow = styles[mode] ?? '';
  for (const b of swatches.querySelectorAll<HTMLElement>('[data-color]')) {
    b.setAttribute('aria-pressed', String(b.dataset.color === colourNow));
    if (b.dataset.color === 'transparent') b.hidden = mode === 'color';
  }
  customColor.value = hex(colourNow);
  $<HTMLButtonElement>('[data-do=up]').disabled = !picked.up;
  $<HTMLButtonElement>('[data-do=down]').disabled = !picked.down;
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
  // Kept inside the canvas, so the handles of a full-width or tall block stay within reach.
  const edge = 14;
  const left = f.left - c.left + x * s - canvas.clientLeft;
  const top = f.top - c.top + y * s - canvas.clientTop;
  const x1 = Math.max(edge, left);
  const y1 = Math.max(edge, top);
  const x2 = Math.min(canvas.clientWidth - edge, left + w * s);
  const y2 = Math.min(canvas.clientHeight - edge, top + h * s);
  box.style.visibility = x2 <= x1 || y2 <= y1 ? 'hidden' : '';
  box.style.transform = `translate(${x1}px, ${y1}px)`;
  box.style.width = `${Math.max(0, x2 - x1)}px`;
  box.style.height = `${Math.max(0, y2 - y1)}px`;
  // On something small three handles would cover it whole: the corner one stays. Never while one
  // is held: a handle that disappears lets go of the finger.
  if (!holding) box.classList.toggle('small', x2 - x1 < 90 || y2 - y1 < 36);
  // The name sits above, or inside when there is no room above.
  box.classList.toggle('at-top', y1 < 40);
  // With the right edge held by the layout, width is pulled from the left.
  box.classList.toggle('from-left', picked.size.follow === 0);
}

function paintSwatches() {
  swatches.replaceChildren(
    ...[...new Set(['transparent', ...palette, 'rgb(255, 255, 255)', 'rgb(17, 17, 17)'])].map(
      (color) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.color = color;
        b.style.background = color;
        b.setAttribute('aria-label', color === 'transparent' ? 'No fill' : `Colour ${color}`);
        return b;
      },
    ),
    customColor.parentElement!,
  );
}

/* ---------- Modes ---------- */
function setMode(design: boolean) {
  designing = design;
  layer.hidden = !design;
  root.classList.toggle('designing', design);
  // Kept with this history entry: a reload stays in the mode, a fresh visit does not.
  window.history.replaceState({ design }, '');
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
    fonts?: string[];
    sheet?: StyleRule[];
  };
  if (m.type === 'ready') {
    // Asked for twice while the page opens; what was changed in between must stay.
    if (jobs.length === 0) sheet = new Sheet(m.sheet);
    palette = m.palette ?? [];
    fonts = m.fonts ?? [];
    paintSwatches();
    const kept = (window.history.state as { design?: boolean } | null)?.design;
    if (designing || kept || sessionStorage.getItem('eol-design')) setMode(true);
    sessionStorage.removeItem('eol-design');
  } else if (m.type === 'rect' && picked && m.rect) {
    picked.rect = m.rect;
    // It follows a scrolling page without trailing behind.
    box.classList.add('still');
    place();
  } else if (m.type === 'select' || m.type === 'update') {
    // A handle in the hand decides for itself; the page catches up when it is let go.
    if (holding && m.type === 'update') return;
    const same = m.el?.target === picked?.target;
    box.classList.remove('still');
    picked = m.el ?? null;
    viewport = m.viewport ?? viewport;
    if (!same && !layer.dataset.busy) reply.hidden = true;
    draw();
  } else if (m.type === 'undo') undo();
  else if (m.type === 'escape') post('pick');
});
addEventListener('keydown', (e) => {
  if (!designing || document.querySelector('dialog[open]')) return;
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.code === 'KeyZ' && e.target !== askInput) {
    e.preventDefault();
    undo();
  } else if (e.key === 'Escape') post('pick');
});
post('hello');
frame.addEventListener('load', () => post('hello'));
new ResizeObserver(() => requestAnimationFrame(place)).observe(canvas);
new MutationObserver(() => requestAnimationFrame(place)).observe(frame, {
  attributes: true,
  attributeFilter: ['style'],
});
