function fit(box: HTMLElement) {
  const frame = box.querySelector('iframe');
  if (!frame || !box.clientWidth) return;
  const chosen = Number(box.dataset.width) || 1280;
  // "Desktop" on a screen wider than 1280 fills it instead of leaving bars at the sides.
  const width = chosen === 1280 ? Math.max(chosen, box.clientWidth) : chosen;
  const scale = Math.min(1, box.clientWidth / width);
  frame.style.width = `${width}px`;
  frame.style.height = `${box.clientHeight / scale}px`;
  frame.style.transform = `scale(${scale})`;
  frame.style.left = `${Math.max(0, (box.clientWidth - width * scale) / 2)}px`;
}

// On a phone the site is shown as a phone shows it.
if (matchMedia('(max-width: 599px)').matches) {
  const canvas = document.getElementById('canvas');
  if (canvas) canvas.dataset.width = '390';
}

const observer = new ResizeObserver((entries) => {
  for (const e of entries) fit(e.target as HTMLElement);
});
for (const box of document.querySelectorAll<HTMLElement>('[data-screen]')) observer.observe(box);

// Desktop / tablet / phone switch.
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-device]');
  if (!b) return;
  const box = document.getElementById(b.dataset.target!);
  if (!box) return;
  box.dataset.width = b.dataset.device!;
  for (const other of b.parentElement!.querySelectorAll('[data-device]')) {
    other.setAttribute('aria-pressed', String(other === b));
  }
  fit(box);
});
