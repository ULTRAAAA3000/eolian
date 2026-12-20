// Tab-like stepper with gentle autoplay. Stops for good on the first user interaction.
const root = document.querySelector<HTMLElement>('[data-pipe]');
if (root) {
  const btns = [...root.querySelectorAll<HTMLButtonElement>('[data-step]')];
  const items = btns.map((b) => b.closest<HTMLElement>('.pipe-item')!);
  const panels = [...root.querySelectorAll<HTMLElement>('[data-panel]')];
  const fileEl = root.querySelector<HTMLElement>('[data-pipe-file]');
  const countEl = root.querySelector<HTMLElement>('[data-pipe-count]');
  const FILES = ['repository', 'site.spec.json', 'mcp session', 'validation', 'history'];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DUR = 7000;
  let current = -1;
  let timer: number | undefined;

  const show = (n: number) => {
    if (n === current) return;
    current = n;
    items.forEach((it, i) => it.classList.toggle('is-active', i === n));
    btns.forEach((b, i) => b.setAttribute('aria-expanded', String(i === n)));
    panels.forEach((p, i) => {
      p.hidden = i !== n;
      // Restart the staggered line animation.
      if (i === n) {
        p.querySelectorAll<HTMLElement>('.ln').forEach((l) => {
          l.style.animation = 'none';
          void l.offsetWidth;
          l.style.animation = '';
        });
      }
    });
    if (fileEl) fileEl.textContent = FILES[n] ?? '';
    if (countEl) countEl.textContent = `${n + 1} / ${btns.length}`;
  };

  const stop = () => {
    window.clearTimeout(timer);
    root.classList.add('pipe-stopped');
  };
  const next = () => {
    show((current + 1) % btns.length);
    timer = window.setTimeout(next, DUR);
  };

  btns.forEach((b, i) =>
    b.addEventListener('click', () => {
      stop();
      show(i);
    }),
  );

  root.style.setProperty('--dur', `${DUR}ms`);
  show(0);
  if (reduce) {
    root.classList.add('pipe-stopped');
  } else {
    // Start the loop when the block is actually on screen.
    const io = new IntersectionObserver(
      (e) => {
        if (!e[0].isIntersecting) return;
        io.disconnect();
        timer = window.setTimeout(next, DUR);
      },
      { threshold: 0.4 },
    );
    io.observe(root);
  }
}
