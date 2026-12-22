/**
 * A line across the top from the press until the next page arrives, so a slower page never
 * looks like a press that did nothing. Firefox shows next to nothing on its own.
 */
const bar = document.querySelector<HTMLElement>('.nav-progress');
let timer = 0;

function stop() {
  window.clearTimeout(timer);
  bar?.classList.remove('on');
}

function start() {
  stop();
  // A quick page needs no line at all.
  timer = window.setTimeout(() => {
    bar?.classList.add('on');
    // Whatever did not lead anywhere does not keep the line for ever.
    timer = window.setTimeout(stop, 20_000);
  }, 120);
}

/** Addresses that answer with a file: the page stays where it is. */
const DOWNLOAD = /\.(tar|csv)$|\/file$/;

document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    return;
  const a = (e.target as Element).closest?.('a[href]');
  if (!(a instanceof HTMLAnchorElement) || a.target || a.hasAttribute('download')) return;
  const to = new URL(a.href);
  if (to.origin !== location.origin || DOWNLOAD.test(to.pathname)) return;
  if (to.pathname === location.pathname && to.search === location.search && to.hash) return;
  start();
});

document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  if (!e.defaultPrevented && form.method !== 'dialog' && !form.target) start();
});

// Back and forward bring a page back as it was left, line included.
window.addEventListener('pageshow', stop);
