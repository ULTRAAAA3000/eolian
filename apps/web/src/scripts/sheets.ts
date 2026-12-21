document.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const opener = target.closest<HTMLElement>('[data-sheet]');
  if (opener) {
    const d = document.getElementById(opener.dataset.sheet!);
    if (d instanceof HTMLDialogElement) {
      e.preventDefault();
      d.showModal();
    }
    return;
  }
  // A click on the backdrop lands on the dialog itself.
  if (target instanceof HTMLDialogElement && target.classList.contains('sheet')) target.close();
});
document.querySelector<HTMLDialogElement>('dialog.sheet[data-autoopen]')?.showModal();

document.addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]');
  if (!b) return;
  try {
    await navigator.clipboard.writeText(b.dataset.copy!);
    const before = b.textContent;
    b.textContent = 'Copied';
    setTimeout(() => (b.textContent = before), 1500);
  } catch {
    // Clipboard blocked: the text is visible and can be selected.
  }
});
