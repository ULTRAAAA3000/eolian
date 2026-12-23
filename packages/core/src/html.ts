/**
 * A small HTML reader that keeps source offsets. The CMS editor changes a page by splicing the
 * original text, so everything the owner did not touch stays byte for byte as the agent wrote it.
 * It is not a browser-grade parser: an element without an explicit end tag is never editable.
 */

export interface Attr {
  name: string;
  /** Raw (still entity-encoded) value; '' for a bare attribute. */
  value: string;
  start: number;
  end: number;
}

export interface Element {
  name: string;
  attrs: Attr[];
  start: number;
  /** End of the start tag. */
  openEnd: number;
  /** Start of the end tag (equals openEnd for void and unclosed elements). */
  closeStart: number;
  end: number;
  closed: boolean;
  children: Node[];
}

export interface Text {
  name: '#text';
  start: number;
  end: number;
}

export type Node = Element | Text;

const VOID = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(' '),
);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
/** A new block start tag ends an open <p>; a sibling item ends an open <li>. */
const CLOSES_P = new Set(
  'address article aside blockquote div dl figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul'.split(
    ' ',
  ),
);
const SIBLINGS: Record<string, string[]> = {
  li: ['li'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
  tr: ['tr'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  option: ['option'],
};

export const isElement = (n: Node): n is Element => n.name !== '#text';

export function parseHtml(src: string): Element {
  const root: Element = {
    name: '#root',
    attrs: [],
    start: 0,
    openEnd: 0,
    closeStart: src.length,
    end: src.length,
    closed: true,
    children: [],
  };
  const stack: Element[] = [root];
  // How many elements of each name are open: an end tag of none is not looked for down the stack.
  const openNames = new Map<string, number>();
  const count = (name: string, by: number) => openNames.set(name, (openNames.get(name) ?? 0) + by);
  const pop = () => {
    const el = stack.pop()!;
    count(el.name, -1);
    return el;
  };
  const top = () => stack[stack.length - 1]!;
  let pos = 0;
  let textFrom = 0;
  const flush = (to: number) => {
    if (to > textFrom) top().children.push({ name: '#text', start: textFrom, end: to });
  };
  /** Ends the innermost element at `at` without an end tag. */
  const drop = (at: number) => {
    const el = pop();
    el.closeStart = at;
    el.end = at;
  };

  while (pos < src.length) {
    const lt = src.indexOf('<', pos);
    if (lt < 0) break;
    if (src.startsWith('<!--', lt)) {
      flush(lt);
      const e = src.indexOf('-->', lt + 4);
      pos = textFrom = e < 0 ? src.length : e + 3;
      continue;
    }
    if (src[lt + 1] === '!' || src[lt + 1] === '?') {
      flush(lt);
      const e = src.indexOf('>', lt);
      pos = textFrom = e < 0 ? src.length : e + 1;
      continue;
    }
    const close = /^<\/([a-zA-Z][\w:-]*)[^>]*>/.exec(src.slice(lt, lt + 200));
    if (close) {
      flush(lt);
      const name = close[1]!.toLowerCase();
      let at = openNames.get(name) ? stack.length - 1 : 0;
      while (at > 0 && stack[at]!.name !== name) at--;
      if (at > 0) {
        while (stack.length - 1 > at) drop(lt);
        const el = pop();
        el.closeStart = lt;
        el.end = lt + close[0].length;
        el.closed = true;
      }
      pos = textFrom = lt + close[0].length;
      continue;
    }
    const open = /^<([a-zA-Z][\w:-]*)/.exec(src.slice(lt, lt + 80));
    if (!open) {
      pos = lt + 1;
      continue;
    }
    flush(lt);
    const name = open[1]!.toLowerCase();
    let i = lt + open[0].length;
    const attrs: Attr[] = [];
    let selfClosing = false;
    const attr = /\s*([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;
    while (i < src.length) {
      while (/[\s/]/.test(src[i] ?? '')) {
        selfClosing = src[i] === '/';
        i++;
      }
      if (src[i] === '>') break;
      attr.lastIndex = i;
      const m = attr.exec(src);
      if (!m) {
        i++;
        continue;
      }
      selfClosing = false;
      attrs.push({
        name: m[1]!.toLowerCase(),
        value: m[2] ?? m[3] ?? m[4] ?? '',
        start: i,
        end: i + m[0].length,
      });
      i += m[0].length;
    }
    const openEnd = i < src.length ? i + 1 : src.length;
    if (CLOSES_P.has(name) && top().name === 'p') drop(lt);
    if (SIBLINGS[name]?.includes(top().name)) drop(lt);
    const el: Element = {
      name,
      attrs,
      start: lt,
      openEnd,
      closeStart: openEnd,
      end: openEnd,
      closed: false,
      children: [],
    };
    top().children.push(el);
    pos = textFrom = openEnd;
    // Self-closing syntax only means something inside <svg> and <math>.
    if (
      VOID.has(name) ||
      (selfClosing &&
        (name === 'svg' || name === 'math' || openNames.get('svg') || openNames.get('math')))
    ) {
      el.closed = true;
      continue;
    }
    if (RAW.has(name)) {
      const re = new RegExp(`</${name}[\\s/>]`, 'ig');
      re.lastIndex = openEnd;
      const found = re.exec(src);
      const at = found ? found.index : src.length;
      if (at > openEnd) el.children.push({ name: '#text', start: openEnd, end: at });
      const gt = found ? src.indexOf('>', at) : -1;
      el.closeStart = at;
      el.end = gt < 0 ? src.length : gt + 1;
      el.closed = !!found;
      pos = textFrom = el.end;
      continue;
    }
    stack.push(el);
    count(name, 1);
  }
  flush(src.length);
  while (stack.length > 1) drop(src.length);
  return root;
}

export function walk(el: Element, visit: (el: Element) => boolean | void): void {
  for (const c of el.children) {
    if (isElement(c) && visit(c) !== false) walk(c, visit);
  }
}

export const attrOf = (el: Element, name: string): string | undefined =>
  el.attrs.find((a) => a.name === name)?.value;

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  laquo: '«',
  raquo: '»',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  middot: '·',
  times: '×',
  euro: '€',
  rarr: '→',
  larr: '←',
  shy: '\u00ad',
  zwnj: '\u200c',
  zwj: '\u200d',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  szlig: 'ß',
};

const MARKS: Record<string, string> = {
  acute: '\u0301',
  grave: '\u0300',
  circ: '\u0302',
  tilde: '\u0303',
  uml: '\u0308',
  ring: '\u030a',
  caron: '\u030c',
  cedil: '\u0327',
};

/** "&eacute;" and its like: a letter and the name of its mark. */
function accented(name: string): string | undefined {
  const m = /^([a-zA-Z])(acute|grave|circ|tilde|uml|ring|caron|cedil)$/.exec(name);
  return m ? `${m[1]}${MARKS[m[2]!]}`.normalize('NFC') : undefined;
}

export function decodeEntities(s: string): string {
  // Browsers read a numeric entity without its semicolon too.
  return s.replace(/&(?:(#x[0-9a-f]+|#\d+);?|([a-z]+);)/gi, (all, num?: string, word?: string) => {
    if (word) return NAMED[word.toLowerCase()] ?? accented(word) ?? all;
    const e = num!;
    const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

export const escapeText = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;');

export interface Splice {
  start: number;
  end: number;
  text: string;
}

/** Applies non-overlapping replacements to the source. */
export function splice(src: string, changes: Splice[]): string {
  let out = src;
  for (const c of [...changes].sort((a, b) => b.start - a.start || b.end - a.end)) {
    out = out.slice(0, c.start) + c.text + out.slice(c.end);
  }
  return out;
}

/** The change that sets (or adds) one attribute of an element. */
export function setAttr(src: string, el: Element, name: string, value: string): Splice {
  const text = `${name}="${escapeAttr(value)}"`;
  const a = el.attrs.find((x) => x.name === name);
  if (a) return { start: a.start, end: a.end, text };
  let at = el.openEnd - 1;
  if (src[at - 1] === '/') at--;
  return { start: at, end: at, text: ` ${text}` };
}

/*
 * Regular expressions such as `<a\b[^>]*>` look for the ">" again from every "<a" when there is
 * none, so a page of a few hundred kilobytes could keep a publish or a preview busy for minutes.
 * These helpers find the same matches in one pass. Use them for anything that reads whole pages.
 */

export interface RawTag {
  /** The start tag as written, from "<" to ">". */
  tag: string;
  start: number;
  end: number;
}

/** What `<(?:names)\b[^>]*>` finds. `names` are alternatives, as in "input|textarea". */
export function startTags(html: string, names: string): RawTag[] {
  const re = new RegExp(`<(?:${names})\\b`, 'gi');
  const out: RawTag[] = [];
  for (let m; (m = re.exec(html));) {
    const gt = html.indexOf('>', m.index);
    if (gt < 0) break;
    out.push({ tag: html.slice(m.index, gt + 1), start: m.index, end: gt + 1 });
    re.lastIndex = gt + 1;
  }
  return out;
}

export interface Block {
  open: string;
  inner: string;
  start: number;
  end: number;
}

/**
 * What `<(names)\b[^>]*>[\s\S]*?</\1>` finds. With `toEnd` an element that is never closed
 * reaches the end of the page.
 */
export function blocks(html: string, names: string, { toEnd = false } = {}): Block[] {
  const re = new RegExp(`<(${names})\\b`, 'gi');
  const unclosed = new Set<string>();
  const out: Block[] = [];
  for (let m; (m = re.exec(html));) {
    const name = m[1]!.toLowerCase();
    if (unclosed.has(name)) continue;
    const gt = html.indexOf('>', m.index);
    if (gt < 0) break;
    const close = new RegExp(`</${name}>`, 'gi');
    close.lastIndex = gt + 1;
    const found = close.exec(html);
    if (!found && !toEnd) {
      unclosed.add(name);
      continue;
    }
    const end = found ? close.lastIndex : html.length;
    out.push({
      open: html.slice(m.index, gt + 1),
      inner: html.slice(gt + 1, found ? found.index : html.length),
      start: m.index,
      end,
    });
    re.lastIndex = end;
  }
  return out;
}

/** The page with those elements replaced by a space. */
export function withoutBlocks(html: string, names: string): string {
  let out = '';
  let at = 0;
  for (const b of blocks(html, names)) {
    out += `${html.slice(at, b.start)} `;
    at = b.end;
  }
  return out + html.slice(at);
}

/** Everything up to the last ">": past it no tag can end, so there is nothing to look for. */
export const upToLastTag = (html: string): string => html.slice(0, html.lastIndexOf('>') + 1);

/** `replace(/<[^>]*>/g, by)`. */
export function stripTags(html: string, by = ' '): string {
  const closed = upToLastTag(html);
  return closed.replace(/<[^>]*>/g, by) + html.slice(closed.length);
}
