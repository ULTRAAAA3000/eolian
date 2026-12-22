import { hooks } from './editor-hooks';
import { shrink } from './shrink';

/** The editor around the page: collects what was changed in the frame and saves it to the draft. */
interface Region {
  id: number;
  kind: 'text' | 'image';
  text: string;
  href?: string;
}
interface Change {
  id: number;
  html?: string;
  href?: string;
  alt?: string;
  file?: File;
  pick?: string;
}

const root = document.querySelector<HTMLElement>('[data-editor]')!;
const frame = root.querySelector<HTMLIFrameElement>('iframe')!;
let regions = JSON.parse(document.getElementById('regions')!.textContent!) as Region[];
const changes = new Map<number, Change>();

const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
const saveButton = $<HTMLButtonElement>('[data-save]');
const publishButton = root.querySelector<HTMLButtonElement>('[data-publish]');
const state = $('[data-state]');
const errorBox = $('[data-save-error]');
const picture = $('[data-picture]');
const pictureFile = picture.querySelector<HTMLInputElement>('input[type=file]')!;
const pictureAlt = picture.querySelector<HTMLInputElement>('input[type=text]')!;
const link = $('[data-link]');
const linkInput = link.querySelector<HTMLInputElement>('input')!;
let selected = -1;

hooks.renumber = (order) => {
  regions = order.map((old, id) => ({ ...regions[old]!, id }));
};

function change(id: number): Change {
  let c = changes.get(id);
  if (!c) changes.set(id, (c = { id }));
  saveButton.disabled = false;
  if (publishButton) publishButton.disabled = false;
  state.textContent = 'You have changes that are not saved yet.';
  return c;
}

addEventListener('message', (e) => {
  if (e.source !== frame.contentWindow || !e.data?.eolian) return;
  const { type, id, html } = e.data as { type: string; id: number; html?: string };
  const region = regions[id];
  if (!region) return;
  if (type === 'text' && region.kind === 'text' && typeof html === 'string') {
    change(id).html = html;
    return;
  }
  selected = id;
  picture.classList.toggle('hidden', type !== 'image');
  link.classList.toggle('hidden', type !== 'focus' || region.href === undefined);
  if (type === 'focus' && (e.data as { fact?: boolean }).fact) {
    state.textContent = 'This is a fact. Changing it here changes it everywhere when you save.';
  }
  if (type === 'image') pictureAlt.value = changes.get(id)?.alt ?? region.text;
  if (region.href !== undefined) linkInput.value = changes.get(id)?.href ?? region.href;
});

linkInput.addEventListener('input', () => {
  change(selected).href = linkInput.value;
});
pictureAlt.addEventListener('input', () => {
  change(selected).alt = pictureAlt.value;
});
picture.querySelector('[data-picture-close]')!.addEventListener('click', () => {
  picture.classList.add('hidden');
});
pictureFile.addEventListener('change', async () => {
  let file = pictureFile.files?.[0];
  if (!file) return;
  const id = selected;
  file = await shrink(file);
  const c = change(id);
  c.file = file;
  delete c.pick;
  show(id, file);
  pictureFile.value = '';
});

/** The frame cannot fetch from here, so it gets the picture itself. */
function show(id: number, file: Blob) {
  const reader = new FileReader();
  reader.onload = () =>
    frame.contentWindow!.postMessage({ type: 'picture', id, url: reader.result }, '*');
  reader.readAsDataURL(file);
}

picture.addEventListener('click', async (e) => {
  const button = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]');
  if (!button) return;
  const id = selected;
  const c = change(id);
  c.pick = button.dataset.pick;
  delete c.file;
  const res = await fetch(button.querySelector('img')!.getAttribute('src')!);
  if (res.ok) show(id, await res.blob());
});

async function save(): Promise<boolean> {
  // A design change still on its way would be missing from what is published.
  if (hooks.settle && !(await hooks.settle())) return false;
  if (changes.size === 0) return true;
  const form = new FormData();
  form.set('action', 'save');
  form.set('path', root.dataset.path!);
  form.set('hash', root.dataset.hash!);
  // Files travel as their own form fields; JSON.stringify writes them as empty objects.
  form.set(
    'edits',
    JSON.stringify([...changes.values()], (k, v) => (k === 'file' ? undefined : v)),
  );
  for (const c of changes.values()) if (c.file) form.set(`picture-${c.id}`, c.file);
  saveButton.disabled = true;
  state.textContent = 'Saving…';
  errorBox.classList.add('hidden');
  let error = 'Could not save. Check the connection and try again.';
  try {
    const res = await fetch(root.dataset.action!, { method: 'POST', body: form });
    const body = (await res.json()) as { ok: boolean; error?: string; facts?: string[] };
    if (body.ok) {
      changes.clear();
      // Said after the reload, which is when the owner reads again.
      if (body.facts?.length) sessionStorage.setItem('eol-facts', body.facts.join(', '));
      return true;
    }
    error = body.error ?? error;
  } catch {
    // Keep the generic message.
  }
  errorBox.textContent = error;
  errorBox.classList.remove('hidden');
  saveButton.disabled = false;
  state.textContent = 'Not saved.';
  return false;
}

saveButton.addEventListener('click', async () => {
  if (await save()) location.reload();
});
publishButton?.addEventListener('click', async () => {
  publishButton.disabled = true;
  if (await save()) root.querySelector<HTMLFormElement>('[data-publish-form]')!.submit();
  else publishButton.disabled = false;
});

const changedFacts = sessionStorage.getItem('eol-facts');
if (changedFacts) {
  sessionStorage.removeItem('eol-facts');
  state.textContent = `${changedFacts} changed everywhere on the site, already live. The rest is a draft until you publish.`;
}

(document.querySelector('[data-page-switch]') as HTMLElement).addEventListener('change', (e) => {
  location.href = (e.target as HTMLSelectElement).value;
});
// Coming back with the browser's Back button must not show an old copy of the page.
addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
addEventListener('beforeunload', (e) => {
  if (changes.size) e.preventDefault();
});
