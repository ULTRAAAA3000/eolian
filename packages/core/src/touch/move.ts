/**
 * Swaps an element with its previous or next sibling in the page source. Like the editor, it
 * splices the original text, so nothing else in the page changes.
 */
import { parseHtml, isElement, splice, type Element } from '../html';
import { CoreError } from '../errors';
import { isTarget } from './rules';

/** Elements that are not part of what the person sees. */
const INVISIBLE = new Set(['script', 'style', 'link', 'meta', 'template', 'noscript', 'base']);

const children = (el: Element) => el.children.filter(isElement);

const sameTag = (el: Element, name: string) => children(el).filter((c) => c.name === name);

/** Resolves a picker selector against the source. `#id` or `body > tag:nth-of-type(n)...`. */
function find(root: Element, target: string): { el: Element; parent: Element } | null {
  const queue: { el: Element; parent: Element }[] = children(root).map((el) => ({
    el,
    parent: root,
  }));
  const id = target.startsWith('#') ? target.slice(1) : null;
  const all = [];
  while (queue.length > 0) {
    const at = queue.shift()!;
    all.push(at);
    queue.push(...children(at.el).map((el) => ({ el, parent: at.el })));
  }
  if (id !== null) {
    const hits = all.filter((a) => a.el.attrs.some((x) => x.name === 'id' && x.value === id));
    return hits.length === 1 ? hits[0]! : null;
  }
  let here = all.find((a) => a.el.name === 'body') ?? null;
  for (const step of target.split(' > ').slice(1)) {
    const m = /^([a-z0-9-]+):nth-of-type\((\d+)\)$/.exec(step);
    if (!here || !m) return null;
    const el: Element | undefined = sameTag(here.el, m[1]!)[Number(m[2]) - 1];
    here = el ? { el, parent: here.el } : null;
  }
  return here;
}

export function moveElement(html: string, target: string, direction: 'up' | 'down'): string {
  if (!isTarget(target)) throw new CoreError('invalid', 'Unknown element.');
  const at = find(parseHtml(html), target);
  if (!at || !at.el.closed) {
    throw new CoreError('invalid', 'This block is made by a script. Ask your agent to move it.');
  }
  const peers = children(at.parent).filter((c) => !INVISIBLE.has(c.name));
  const other = peers[peers.indexOf(at.el) + (direction === 'up' ? -1 : 1)];
  if (!other || !other.closed) throw new CoreError('invalid', 'There is nowhere to move it.');
  return splice(html, [
    { start: at.el.start, end: at.el.end, text: html.slice(other.start, other.end) },
    { start: other.start, end: other.end, text: html.slice(at.el.start, at.el.end) },
  ]);
}
