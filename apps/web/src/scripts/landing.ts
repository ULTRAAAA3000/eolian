// The landing page's small interactions. The page reads fine without any of this.
const one = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [
  ...document.querySelectorAll<T>(sel),
];

/** Flips a toggle button and returns its new state. */
const press = (button: Element): boolean => {
  const on = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(on));
  button.classList.toggle('on', on);
  return on;
};

// The headline edits the bakery. Until someone takes over, it plays by itself.
const hero = one('.hero');
const ticket = one('[data-ticket]');
let changes = 0;
const showCount = () => {
  if (ticket)
    ticket.textContent = changes
      ? `${changes} change${changes > 1 ? 's' : ''} · preview`
      : 'live · mila’s bakery (made up)';
};
const isOn = (word: Element) => word.getAttribute('aria-pressed') === 'true';
const flip = (word: HTMLElement) => {
  const on = press(word);
  changes += on ? 1 : -1;
  const what = word.dataset.say;
  if (what === 'dark') one('[data-sheet]')?.classList.toggle('dark', on);
  if (what === 'prices') one('[data-prices]')?.classList.toggle('open', on);
  if (what === 'german') {
    for (const el of all('[data-sheet] [data-en]'))
      el.textContent = (on ? el.dataset.de : el.dataset.en) ?? '';
  }
  showCount();
};

let takenOver = false;
let inView = true;
const takeOver = () => {
  if (takenOver) return;
  takenOver = true;
  hero?.classList.remove('playing');
  for (const word of all('[data-say]')) word.classList.remove('asking');
  ticket?.setAttribute('aria-live', 'polite');
  showCount();
};
for (const word of all('[data-say]')) {
  word.addEventListener('click', () => {
    takeOver();
    flip(word);
  });
}
hero?.addEventListener('pointerdown', takeOver);
hero?.addEventListener('keydown', takeOver);

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** What gets typed for each word, and what gets typed to undo it. */
const requests = [
  ['dark', 'Make it dark', 'Back to light'],
  ['prices', 'Add our prices', 'Hide the prices'],
  ['german', 'Say it in German', 'English again'],
] as const;
const play = async () => {
  hero?.classList.add('playing');
  // A screen reader should not have a demo read out to it on a loop.
  ticket?.setAttribute('aria-live', 'off');
  await sleep(1600);
  for (let step = 0; !takenOver; step++) {
    while (!takenOver && (!inView || document.hidden)) await sleep(500);
    const [what, doIt, undoIt] = requests[step % requests.length]!;
    const word = one(`[data-say="${what}"]`);
    if (!word || !ticket || takenOver) return;
    const text = isOn(word) ? undoIt : doIt;
    word.classList.add('asking');
    for (let n = 1; n <= text.length && !takenOver; n++) {
      ticket.textContent = `› ${text.slice(0, n)}`;
      await sleep(55);
    }
    await sleep(450);
    if (takenOver) return;
    flip(word);
    word.classList.remove('asking');
    await sleep(2400);
  }
};
if (hero && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  new IntersectionObserver(([entry]) => (inView = !!entry?.isIntersecting), {
    threshold: 0.3,
  }).observe(one('[data-sheet]') ?? hero);
  play();
}

// The film opens over the page. Its player is only created now, so nobody loads it unasked.
const film = one<HTMLDialogElement>('[data-film]');
one('[data-film-open]')?.addEventListener('click', (e) => {
  const click = e as MouseEvent;
  if (!film?.showModal || click.metaKey || click.ctrlKey || click.shiftKey) return;
  e.preventDefault();
  takeOver();
  const template = film.querySelector('template');
  if (template) template.replaceWith(template.content.cloneNode(true));
  film.showModal();
  const video = film.querySelector('video');
  video?.focus();
  // A browser may still refuse to start by itself; then the controls are there.
  video?.play().catch(() => {});
});
film?.addEventListener('close', () => film.querySelector('video')?.pause());
film?.addEventListener('click', (e) => {
  // The dark area around the player is the dialog itself.
  if (e.target === film || (e.target as Element).closest('[data-film-close]')) film.close();
});

// The old admin panel: a click on the room or the button sends it off, or brings it back.
const room = one('[data-room]');
const sweep = one('[data-sweep]');
const blow = () => {
  const swept = room?.classList.toggle('swept');
  if (sweep) sweep.textContent = swept ? 'Bring the panel back' : 'Let the wind take it';
};
room?.addEventListener('click', blow);
sweep?.addEventListener('click', blow);

// The site's files, pulled apart and put back.
const layers = one('[data-layers]');
const spread = one('[data-spread]');
const pull = () => {
  const open = layers?.classList.toggle('open');
  if (spread) spread.textContent = open ? 'Put it back together' : 'Pull the layers apart';
};
layers?.addEventListener('click', pull);
spread?.addEventListener('click', pull);

// Example sites: the one you point at, tap or focus opens.
for (const example of all('[data-example]')) {
  const open = () => {
    for (const other of all('[data-example]')) {
      other.classList.toggle('on', other === example);
      other.setAttribute('aria-pressed', String(other === example));
    }
  };
  for (const event of ['click', 'mouseenter', 'focus']) example.addEventListener(event, open);
}

for (const button of all('[data-touch]')) {
  button.addEventListener('click', () => {
    one('[data-sel]')?.classList.toggle(button.dataset.touch ?? '', press(button));
  });
}

const approve = one('[data-approve]');
approve?.addEventListener('click', () => {
  const done = one('[data-approve-box]')?.classList.toggle('done');
  approve.textContent = done ? 'Undo' : 'Approve and publish';
  const label = one('[data-draft-label]');
  if (label) label.textContent = done ? 'now live' : 'draft from your agent';
});

// Old versions of the bakery's page.
for (const frame of all('[data-version]')) {
  frame.addEventListener('click', () => {
    for (const other of all('[data-version]')) {
      other.classList.toggle('on', other === frame);
      other.setAttribute('aria-pressed', String(other === frame));
    }
    const page = one('[data-window]');
    if (page) page.className = `win v${frame.dataset.version}`;
  });
}

for (const tab of all('[data-tab]')) {
  tab.addEventListener('click', () => {
    for (const other of all('[data-tab]')) {
      other.classList.toggle('on', other === tab);
      other.setAttribute('aria-pressed', String(other === tab));
    }
    for (const panel of all('[data-panel]'))
      panel.classList.toggle('on', panel.dataset.panel === tab.dataset.tab);
  });
}

const menu = one('[data-menu]');
const toggle = one('[data-menu-toggle]');
const setMenu = (open: boolean) => {
  menu?.classList.toggle('show', open);
  toggle?.setAttribute('aria-expanded', String(open));
};
toggle?.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
menu?.addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setMenu(false);
});

for (const button of all('[data-copy]')) {
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy ?? '');
      button.textContent = 'Copied';
    } catch {
      const code = button.previousElementSibling;
      if (code) getSelection()?.selectAllChildren(code);
      button.textContent = 'Selected';
    }
    setTimeout(() => (button.textContent = 'Copy'), 1600);
  });
}

// Signed-in owners get a way back to their dashboard instead of the sign-up invitation.
const start = one<HTMLAnchorElement>('[data-start]');
const showDashboard = async () => {
  if (!start?.dataset.status || !start.dataset.dashboard) return;
  const res = await fetch(start.dataset.status, { credentials: 'include' });
  const { signedIn } = (await res.json()) as { signedIn?: boolean };
  if (!signedIn) return;
  start.href = start.dataset.dashboard;
  start.textContent = 'Dashboard';
  one('[data-signin]')?.remove();
};
// If the question cannot be answered, the page keeps offering to sign up.
showDashboard().catch(() => {});

export {};
