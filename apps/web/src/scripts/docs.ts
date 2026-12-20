// Docs niceties: copy buttons on code blocks and a "you are here" marker in the contents list.
document.querySelectorAll<HTMLPreElement>('.prose pre').forEach((pre) => {
  const wrap = document.createElement('div');
  wrap.className = 'codewrap';
  pre.replaceWith(wrap);
  wrap.appendChild(pre);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'copy-btn';
  btn.textContent = 'Copy';
  btn.addEventListener('click', async () => {
    const text = pre.textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied';
    } catch {
      const r = document.createRange();
      r.selectNodeContents(pre);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(r);
      btn.textContent = 'Selected';
    }
    setTimeout(() => (btn.textContent = 'Copy'), 1600);
  });
  wrap.appendChild(btn);
});

const links = [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="On this page"] a')];
const targets = links
  .map((a) => document.getElementById(a.getAttribute('href')!.slice(1)))
  .filter((el): el is HTMLElement => !!el);
if (targets.length && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        links.forEach((a) =>
          a.classList.toggle('toc-active', a.getAttribute('href') === `#${e.target.id}`),
        );
      }
    },
    { rootMargin: '-15% 0px -70% 0px' },
  );
  targets.forEach((t) => io.observe(t));
}

export {};
