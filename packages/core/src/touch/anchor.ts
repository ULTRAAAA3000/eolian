/**
 * Lasting names for styled elements. A selector like `section:nth-of-type(2)` points at another
 * block as soon as a block is added or moved, by the owner or by an agent. So the first time an
 * element is styled it gets `data-eolian="<n>"` in the source, and its rules use that.
 */
import { attrOf, isElement, parseHtml, setAttr, splice, walk, type Element } from '../html';
import { CoreError } from '../errors';

const NAME = /^\[data-eolian="([a-z0-9]{1,12})"\]$/;
const AT = /^\[data-eol-at="(\d+)"\]$/;

/** Every element in source order, without the Touch style block, so saving does not renumber. */
export function numbered(root: Element): Element[] {
  const out: Element[] = [];
  walk(root, (el) => {
    if (el.name !== 'style' || attrOf(el, 'data-eolian-touch') === undefined) out.push(el);
  });
  return out;
}

const children = (el: Element, name: string) =>
  el.children.filter(isElement).filter((c) => c.name === name);

/** Finds a target in the source, or null when a script made it (or the page has changed). */
export function resolve(root: Element, all: Element[], target: string): Element | null {
  const at = AT.exec(target);
  if (at) return all[Number(at[1])] ?? null;
  const name = NAME.exec(target)?.[1];
  if (name) return all.find((e) => attrOf(e, 'data-eolian') === name) ?? null;
  if (target.startsWith('#')) {
    const hits = all.filter((e) => attrOf(e, 'id') === target.slice(1));
    return hits.length === 1 ? hits[0]! : null;
  }
  let here: Element | undefined = all.find((e) => e.name === 'body');
  for (const step of target.split(' > ').slice(1)) {
    const m = /^([a-z0-9-]+):nth-of-type\((\d+)\)$/.exec(step);
    here = here && m ? children(here, m[1]!)[Number(m[2]) - 1] : undefined;
  }
  return here ?? null;
}

/**
 * Names the elements behind `targets` in the source. `anchors` maps each old target to the
 * lasting one; ids, `body` and script-made elements keep what they have.
 */
export function anchor(
  html: string,
  targets: Iterable<string>,
): { html: string; anchors: Record<string, string> } {
  const root = parseHtml(html);
  const all = numbered(root);
  let last = 0;
  for (const el of all) last = Math.max(last, Number(attrOf(el, 'data-eolian')) || 0);
  const names = new Map<Element, string>();
  const anchors: Record<string, string> = {};
  for (const target of new Set(targets)) {
    if (target === 'body' || target.startsWith('#') || NAME.test(target)) continue;
    const el = resolve(root, all, target);
    if (!el) {
      if (AT.test(target)) throw new CoreError('conflict', 'The page changed. Reload it.');
      continue;
    }
    let name = names.get(el) ?? attrOf(el, 'data-eolian');
    if (!name || !NAME.test(`[data-eolian="${name}"]`)) name = String(++last);
    names.set(el, name);
    anchors[target] = `[data-eolian="${name}"]`;
  }
  const added = [...names].filter(([el, name]) => attrOf(el, 'data-eolian') !== name);
  return {
    html: splice(
      html,
      added.map(([el, name]) => setAttr(html, el, 'data-eolian', name)),
    ),
    anchors,
  };
}
