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

// The headline edits the bakery.
let changes = 0;
for (const word of all('[data-say]')) {
  word.addEventListener('click', () => {
    const on = press(word);
    changes += on ? 1 : -1;
    const what = word.dataset.say;
    if (what === 'dark') one('[data-sheet]')?.classList.toggle('dark', on);
    if (what === 'prices') one('[data-prices]')?.classList.toggle('open', on);
    if (what === 'german') {
      for (const el of all('[data-sheet] [data-en]'))
        el.textContent = (on ? el.dataset.de : el.dataset.en) ?? '';
    }
    const ticket = one('[data-ticket]');
    if (ticket)
      ticket.textContent = changes
        ? `${changes} change${changes > 1 ? 's' : ''} · preview`
        : 'live · mila’s bakery (made up)';
  });
}

const sweep = one('[data-sweep]');
sweep?.addEventListener('click', () => {
  const swept = one('[data-pile]')?.classList.toggle('swept');
  sweep.textContent = swept ? 'Bring the panel back' : 'Let the wind take it';
});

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

const range = one<HTMLInputElement>('.lp .range');
const showVersion = () => {
  all('[data-version]').forEach((card, i) => {
    const back = Number(range?.value ?? 3) - i;
    card.style.opacity = back < 0 || back > 2 ? '0' : '1';
    card.style.transform =
      back < 0
        ? 'translateY(-70px) rotate(5deg)'
        : `translateY(${back * -16}px) scale(${1 - back * 0.05})`;
  });
};
range?.addEventListener('input', showVersion);
if (range && range.value !== '3') showVersion(); // the browser may restore the slider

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
