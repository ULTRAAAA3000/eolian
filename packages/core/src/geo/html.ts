/**
 * A small, forgiving HTML reader for generated site content (Markdown, llms.txt, JSON-LD).
 * Not a spec parser: it has no dependencies, runs in Workers and in tests, stays linear in
 * the size of the page and never throws on broken markup.
 */

export interface Element {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
}
export type Node = Element | string;

const VOID = new Set(
  'area base br col embed hr img input link meta source track wbr param'.split(' '),
);
/** Contents are not markup: read up to the matching end tag. */
const RAW = new Set(['script', 'style', 'textarea', 'title', 'template', 'noscript', 'svg']);
/** An opening tag that implies the previous sibling of these kinds is closed. */
const CLOSES: Record<string, string[]> = {
  li: ['li'],
  p: ['p'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
  tr: ['tr'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  option: ['option'],
};
/** A new block element ends an unclosed paragraph. */
const ENDS_P = new Set(
  'address article aside blockquote div dl figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul'.split(
    ' ',
  ),
);
/** Deeper nesting is flattened so rendering cannot overflow the stack. */
const MAX_DEPTH = 100;

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  yen: '¥',
  deg: '°',
  times: '×',
  middot: '·',
  bull: '•',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  larr: '←',
  rarr: '→',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? all;
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

function parseAttrs(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of source.matchAll(re)) {
    const name = m[1]!.toLowerCase();
    if (!(name in out)) out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

export function parseHtml(html: string): Element {
  const root: Element = { tag: '#root', attrs: {}, children: [] };
  const stack: Element[] = [root];
  const top = () => stack[stack.length - 1]!;
  const lower = html.toLowerCase();
  // Comments, doctype, a tag (quoted attribute values may contain ">"), or text.
  const token =
    /<!--[\s\S]*?(?:-->|$)|<![^>]*>?|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*)>|[^<]+|</g;
  let m: RegExpExecArray | null;
  while ((m = token.exec(html))) {
    const [all, slash, rawName, rest] = m;
    if (all.startsWith('<!')) continue;
    if (!rawName) {
      top().children.push(decodeEntities(all));
      continue;
    }
    const tag = rawName.toLowerCase();
    if (slash) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (ENDS_P.has(tag) && top().tag === 'p') stack.pop();
    const closes = CLOSES[tag];
    if (closes && closes.includes(top().tag)) stack.pop();
    const el: Element = { tag, attrs: parseAttrs(rest ?? ''), children: [] };
    top().children.push(el);
    if (VOID.has(tag)) continue;
    if (RAW.has(tag)) {
      const end = lower.indexOf(`</${tag}`, token.lastIndex);
      const stop = end === -1 ? html.length : end;
      el.children.push(html.slice(token.lastIndex, stop));
      const close = html.indexOf('>', stop);
      token.lastIndex = close === -1 ? html.length : close + 1;
      continue;
    }
    if (stack.length < MAX_DEPTH) stack.push(el);
  }
  return root;
}

export function findAll(node: Element, match: (e: Element) => boolean): Element[] {
  const out: Element[] = [];
  const walk = (e: Element) => {
    for (const c of e.children) {
      if (typeof c === 'string') continue;
      if (match(c)) out.push(c);
      walk(c);
    }
  };
  walk(node);
  return out;
}

const HIDDEN = new Set(['script', 'style', 'template', 'noscript', 'svg', 'title', 'head']);

/** Visible text, collapsed to single spaces. */
export function textOf(node: Node): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (typeof n === 'string') parts.push(n);
    else if (!HIDDEN.has(n.tag)) n.children.forEach(walk);
  };
  walk(node);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export interface PageMeta {
  title: string;
  description: string;
  image: string;
  lang: string;
  noindex: boolean;
  hasJsonLd: boolean;
}

export function pageMeta(root: Element): PageMeta {
  const metas = findAll(root, (e) => e.tag === 'meta');
  const meta = (key: string) =>
    metas
      .find((m) => (m.attrs.name ?? m.attrs.property ?? '').toLowerCase() === key)
      ?.attrs.content?.trim() ?? '';
  const title = findAll(root, (e) => e.tag === 'title')[0];
  const html = findAll(root, (e) => e.tag === 'html')[0];
  return {
    title: title
      ? decodeEntities(String(title.children[0] ?? ''))
          .replace(/\s+/g, ' ')
          .trim()
      : '',
    description: meta('description') || meta('og:description'),
    image: meta('og:image'),
    lang: html?.attrs.lang ?? '',
    noindex: /noindex|\bnone\b/i.test(meta('robots')),
    hasJsonLd: findAll(root, (e) => e.tag === 'script').some(
      (s) => s.attrs.type?.toLowerCase() === 'application/ld+json',
    ),
  };
}
