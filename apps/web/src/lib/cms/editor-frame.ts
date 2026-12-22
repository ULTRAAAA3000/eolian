import { isFactId } from '@eolian/core';

/**
 * The script that runs inside the editing frame. The frame is sandboxed without same-origin, so it
 * can only post messages to the editor around it; the editor accepts text for marked elements and
 * nothing else, and the result goes to the draft, never straight to visitors.
 */
const SCRIPT = `(() => {
  const send = (m) => parent.postMessage({ eolian: true, ...m }, '*');
  const region = (node) => node && node.closest ? node.closest('[data-eol]') : null;
  const clean = (el) => {
    const copy = el.cloneNode(true);
    for (const img of copy.querySelectorAll('img[data-eol-src]')) {
      img.setAttribute('src', img.getAttribute('data-eol-src'));
      img.removeAttribute('data-eol-src');
    }
    for (const el of copy.querySelectorAll('[data-eol-at]')) el.removeAttribute('data-eol-at');
    return copy.innerHTML;
  };
  addEventListener('click', (e) => {
    const link = e.target.closest ? e.target.closest('a, button, summary, label') : null;
    if (link && link.tagName !== 'SUMMARY') e.preventDefault();
    const el = region(e.target);
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const id = Number(el.dataset.eol);
    if (el.tagName === 'IMG') return send({ type: 'image', id });
    if (el.contentEditable !== 'true') {
      el.contentEditable = 'true';
      el.spellcheck = true;
      el.focus();
    }
    send({ type: 'focus', id, fact: el.matches('[data-fact]') || !!e.target.closest('[data-fact]') });
  }, true);
  addEventListener('submit', (e) => e.preventDefault(), true);
  addEventListener('keydown', (e) => {
    const el = region(e.target);
    if (!el || el.contentEditable !== 'true') return;
    if (e.key === 'Escape') el.blur();
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      el.blur();
    }
  }, true);
  addEventListener('input', (e) => {
    const el = region(e.target);
    if (e.isTrusted && el) send({ type: 'text', id: Number(el.dataset.eol), html: clean(el) });
  }, true);
  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data || e.data.type !== 'picture') return;
    const img = document.querySelector('img[data-eol="' + Number(e.data.id) + '"]');
    if (img) { img.removeAttribute('srcset'); img.src = e.data.url; }
  });
})();`;

const STYLE = `[data-fact]{text-decoration:underline dotted #00a6ff 2px;text-underline-offset:4px}
[data-eol]{cursor:text;outline:2px dashed transparent;outline-offset:3px}
img[data-eol]{cursor:pointer}
[data-eol]:hover{outline-color:#00a6ff}
[data-eol][contenteditable=true]{outline:2px solid #00a6ff}
@media (hover:none){[data-eol]{outline-color:rgba(0,166,255,.35)}}`;

/** `fact` (a checked id) is marked and scrolled to: where the owner sees what a fact covers. */
export const editorDocument = (page: string, fact = ''): string => {
  const mark = isFactId(fact)
    ? `<style>[data-fact="${fact}"]{outline:3px solid #00a6ff!important;outline-offset:3px;background:rgba(0,166,255,.15)}</style><script>addEventListener('load',()=>document.querySelector('[data-fact="${fact}"]')?.scrollIntoView({block:'center'}))</script>`
    : '';
  return `${page}<style>${STYLE}</style><script>${SCRIPT}</script>${mark}`;
};
