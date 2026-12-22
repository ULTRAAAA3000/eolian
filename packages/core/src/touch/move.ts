/**
 * Swaps two neighbouring blocks in the page source. Like the editor, it splices the original
 * text, so nothing else in the page changes.
 */
import { parseHtml, splice, type Element } from '../html';
import { CoreError } from '../errors';
import { numbered, resolve } from './anchor';
import { isTarget } from './rules';

export interface Moved {
  html: string;
  /** Element numbers (`data-eol-at`) of the old source, in the order of the new one. */
  order: number[];
}

/** Not on the page itself, so never picked. */
const HEAD = new Set('html head title meta link style script base noscript template'.split(' '));

const holds = (parent: Element, el: Element) => parent.children.some((c) => c === el);

export function swapElements(html: string, target: string, other: string): Moved {
  if (!isTarget(target) || !isTarget(other)) throw new CoreError('invalid', 'Unknown element.');
  const root = parseHtml(html);
  const all = numbered(root);
  const found = [resolve(root, all, target), resolve(root, all, other)];
  const [a, b] = found.sort((x, y) => (x?.start ?? 0) - (y?.start ?? 0));
  if (!a?.closed || !b?.closed) {
    throw new CoreError('invalid', 'This block is made by a script. Ask your agent to move it.');
  }
  const siblings = [root, ...all].some((p) => holds(p, a) && holds(p, b));
  if (a === b || !siblings) throw new CoreError('invalid', 'These blocks are not neighbours.');
  const inside = (el: Element) =>
    all.flatMap((e, i) => (e.start >= el.start && e.start < el.end ? [i] : []));
  const [first, second] = [inside(a), inside(b)];
  const order = all.map((_, i) => i);
  const from = first[0]!;
  const to = second[second.length - 1]!;
  order.splice(
    from,
    to - from + 1,
    ...second,
    ...order.slice(from + first.length, second[0]),
    ...first,
  );
  return {
    html: splice(html, [
      { start: a.start, end: a.end, text: html.slice(b.start, b.end) },
      { start: b.start, end: b.end, text: html.slice(a.start, a.end) },
    ]),
    order,
  };
}

/** Numbers the page's elements for the editing frame. Nothing of this is ever saved. */
export function numberElements(html: string): { el: Element; at: number }[] {
  const root = parseHtml(html);
  return numbered(root).flatMap((el, at) => (HEAD.has(el.name) ? [] : [{ el, at }]));
}
