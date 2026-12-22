import { isUnsafeUrl } from './fields';
import { markdownToHtml } from './markdown-html';

/**
 * A deliberately small template language (a subset of Mustache). Data can never become markup:
 * {{x}} is escaped and {{{x}}} is rendered from Markdown with all HTML escaped.
 *   {{#x}}...{{/x}}  once if x is set, or once for every entry of a list ({{.}} is the entry)
 *   {{^x}}...{{/x}}  when x is empty
 */

type Node =
  | { text: string }
  | { name: string; raw: boolean }
  | { name: string; inverted: boolean; children: Node[] };

const TAG = /\{\{\{\s*([\w.]+)\s*\}\}\}|\{\{\s*([#^/]?)\s*([\w.]+)\s*\}\}/g;
const MAX_DEPTH = 8;
export const MAX_OUTPUT = 2_000_000;

export class TemplateError extends Error {}

export function parseTemplate(source: string): Node[] {
  const root: Node[] = [];
  const stack: { name: string; children: Node[] }[] = [{ name: '', children: root }];
  let at = 0;
  for (const m of source.matchAll(TAG)) {
    const top = stack[stack.length - 1]!;
    if (m.index > at) top.children.push({ text: source.slice(at, m.index) });
    at = m.index + m[0].length;
    if (m[1] !== undefined) {
      top.children.push({ name: m[1], raw: true });
      continue;
    }
    const [, , kind, name] = m as unknown as string[];
    if (kind === '#' || kind === '^') {
      if (stack.length > MAX_DEPTH) throw new TemplateError('Sections are nested too deeply.');
      const node = { name: name!, inverted: kind === '^', children: [] as Node[] };
      top.children.push(node);
      stack.push({ name: name!, children: node.children });
    } else if (kind === '/') {
      if (top.name !== name)
        throw new TemplateError(`{{/${name}}} closes a section that is not open.`);
      stack.pop();
    } else top.children.push({ name: name!, raw: false });
  }
  if (stack.length > 1)
    throw new TemplateError(`Section {{#${stack[stack.length - 1]!.name}}} is never closed.`);
  if (at < source.length) root.push({ text: source.slice(at) });
  return root;
}

export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function lookup(stack: unknown[], name: string): unknown {
  if (name === '.') return stack[stack.length - 1];
  const [first, ...rest] = name.split('.');
  let value: unknown;
  for (let i = stack.length - 1; i >= 0; i--) {
    const scope = stack[i];
    if (typeof scope === 'object' && scope !== null && Object.hasOwn(scope, first!)) {
      value = (scope as Record<string, unknown>)[first!];
      break;
    }
  }
  for (const key of rest) {
    value =
      typeof value === 'object' && value !== null && Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key]
        : undefined;
  }
  return value;
}

const shown = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number'
      ? String(v)
      : Array.isArray(v)
        ? v.filter((x) => typeof x !== 'object').join(', ')
        : '';

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === false || v === '' || (Array.isArray(v) && !v.length);

const cache = new Map<string, Node[]>();
function parsed(source: string): Node[] {
  let nodes = cache.get(source);
  if (!nodes) {
    nodes = parseTemplate(source);
    if (cache.size > 50) cache.clear();
    cache.set(source, nodes);
  }
  return nodes;
}

/** Relative links inside Markdown are meant from the site root, not from /blog/<id>. */
const rooted = (html: string, root: string) =>
  html.replace(
    /(<(?:a href|img src)=")(?![a-z][a-z0-9+.-]*:|\/|#)/gi,
    (_, start: string) => `${start}${root}`,
  );

export function renderTemplate(source: string, data: Record<string, unknown>, root = '/'): string {
  const out: string[] = [];
  let size = 0;
  const emit = (s: string) => {
    size += s.length;
    if (size > MAX_OUTPUT) throw new TemplateError('The page is too large.');
    out.push(s);
  };
  const walk = (nodes: Node[], stack: unknown[]) => {
    for (const node of nodes) {
      if ('text' in node) emit(node.text);
      else if ('children' in node) {
        const v = lookup(stack, node.name);
        if (node.inverted) {
          if (isEmpty(v)) walk(node.children, stack);
        } else if (!isEmpty(v)) {
          if (Array.isArray(v)) for (const entry of v) walk(node.children, [...stack, entry]);
          else walk(node.children, typeof v === 'object' ? [...stack, v] : stack);
        }
      } else {
        const v = shown(lookup(stack, node.name));
        if (node.raw) emit(rooted(markdownToHtml(v), root));
        else emit(isUnsafeUrl(v) ? '' : escapeHtml(v));
      }
    }
  };
  walk(parsed(source), [data]);
  return out.join('');
}
