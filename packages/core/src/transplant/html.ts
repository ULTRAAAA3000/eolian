import { parse, serialize, type DefaultTreeAdapterTypes as T } from 'parse5';
import { CoreError } from '../errors';
import { rewriteCss, type MapRef } from './css';

/**
 * A page of another site, taken apart with a real HTML parser and written out again. Nothing of
 * it runs on Eolian: scripts, event handlers, plug-ins and frames from unknown hosts are
 * removed, so a hostile or hacked page cannot bring code with it.
 */

export const MAX_PAGE_CHARS = 1_500_000;
const MAX_TAGS = 25_000;

export type AssetKind = 'css' | 'image' | 'font' | 'media' | 'file';

export interface FormInfo {
  /** Names of its fields, after naming the nameless ones. */
  fields: string[];
  /** `login` and `payment` forms cannot work on a static site; `search` has nothing to search. */
  type: 'message' | 'search' | 'login' | 'payment';
}

export interface PageHooks {
  /** Something the page loads. Returns the new address, or null to drop it. */
  asset(url: URL, kind: AssetKind): string | null;
  /** A link a visitor follows. */
  link(url: URL): string | null;
  /** Where a message form posts. Null: the form is left without an address. */
  form(info: FormInfo): string | null;
}

export interface PageFacts {
  title: string;
  description: string;
  forms: FormInfo[];
  scripts: number;
  /** Hosts of embedded frames that were removed. */
  droppedFrames: string[];
  /** Words of visible text, to tell an empty copy from a full one. */
  words: number;
  images: number;
}

const DROP = new Set(
  'script noscript base object embed applet frame frameset portal template math animate animatemotion animatetransform set handler listener foreignobject'.split(
    ' ',
  ),
);
/** Frames that only show a video or a map. */
const FRAME_HOSTS =
  /^(www\.)?(youtube\.com\/embed\/|youtube-nocookie\.com\/embed\/|player\.vimeo\.com\/video\/|google\.[a-z.]{2,6}\/maps\/embed|openstreetmap\.org\/export\/embed)/i;
const LINK_RELS = new Set(['stylesheet', 'icon', 'shortcut icon', 'apple-touch-icon']);
/** Lazy loaders keep the real address in an attribute of their own. */
const LAZY_SRC = ['data-src', 'data-lazy-src', 'data-original'];
const LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset'];
const BAD_ATTR =
  /^(on|data-eol)|^(srcdoc|integrity|crossorigin|nonce|ping|formaction|action|autofocus|http-equiv|manifest|codebase|srcdoc)$/i;
const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

type Node = T.Node;
type Element = T.Element;

const isElement = (n: Node): n is Element => 'tagName' in n;
const isText = (n: Node): n is T.TextNode => n.nodeName === '#text';
const attr = (el: Element, name: string) => el.attrs.find((a) => a.name === name)?.value;
const attrName = (a: { name: string; prefix?: string }) =>
  a.prefix ? `${a.prefix}:${a.name}` : a.name;

function setAttr(el: Element, name: string, value: string | null) {
  el.attrs = el.attrs.filter((a) => attrName(a) !== name);
  if (value !== null) el.attrs.push({ name, value });
}

function textNode(value: string, parent: T.ParentNode): T.TextNode {
  return { nodeName: '#text', value, parentNode: parent };
}

function element(tagName: string, attrs: Record<string, string>, parent: T.ParentNode): Element {
  return {
    nodeName: tagName,
    tagName,
    attrs: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    namespaceURI: 'http://www.w3.org/1999/xhtml' as Element['namespaceURI'],
    childNodes: [],
    parentNode: parent,
  };
}

/** Every element below `root`, in document order, without recursion. */
function elements(root: T.ParentNode): Element[] {
  const out: Element[] = [];
  const stack: Node[] = [...root.childNodes].reverse();
  while (stack.length) {
    const n = stack.pop()!;
    if (!isElement(n)) continue;
    out.push(n);
    for (let i = n.childNodes.length - 1; i >= 0; i--) stack.push(n.childNodes[i]!);
  }
  return out;
}

const textOf = (el: Element) =>
  el.childNodes
    .filter(isText)
    .map((t) => t.value)
    .join('');

function resolve(value: string, base: URL): URL | null {
  try {
    return new URL(value.trim(), base);
  } catch {
    return null;
  }
}

function formType(form: Element, inside: Element[]): FormInfo['type'] {
  const about = (el: Element) =>
    ['name', 'id', 'autocomplete', 'placeholder', 'class', 'role', 'action']
      .map((n) => attr(el, n) ?? '')
      .join(' ');
  if (inside.some((e) => attr(e, 'type')?.toLowerCase() === 'password')) return 'login';
  if (inside.some((e) => /cc-(number|csc|exp)|card[\s_-]?number|cvv|cvc\b/i.test(about(e))))
    return 'payment';
  const inputs = inside.filter((e) => e.tagName === 'input' || e.tagName === 'textarea');
  const typed = inputs.filter(
    (e) => !['hidden', 'submit', 'button', 'image', 'reset'].includes(attr(e, 'type') ?? ''),
  );
  if (
    /search/i.test(about(form)) ||
    (typed.length === 1 &&
      /search|\bq\b|\bs\b/i.test(`${about(typed[0]!)} ${attr(typed[0]!, 'type')}`))
  )
    return 'search';
  return 'message';
}

export function transformPage(
  source: string,
  pageUrl: URL,
  hooks: PageHooks,
): { html: string; facts: PageFacts } {
  if (source.length > MAX_PAGE_CHARS || (source.match(/<[a-z]/gi)?.length ?? 0) > MAX_TAGS)
    throw new CoreError('limit', 'This page is too large to copy.');
  const doc = parse(source);
  const all = elements(doc);
  const baseHref = all.find((e) => e.tagName === 'base' && attr(e, 'href'));
  const base = (baseHref && resolve(attr(baseHref, 'href')!, pageUrl)) || pageUrl;

  const facts: PageFacts = {
    title: '',
    description: '',
    forms: [],
    scripts: 0,
    droppedFrames: [],
    words: 0,
    images: 0,
  };
  const mapCss: MapRef = (url, kind) => hooks.asset(url, kind === 'css' ? 'css' : 'image');
  const load = (value: string, kind: AssetKind): string | null => {
    const v = value.trim();
    if (/^data:image\/(png|jpe?g|gif|webp|avif)[;,]/i.test(v)) return v;
    const url = v ? resolve(v, base) : null;
    return url && (url.protocol === 'http:' || url.protocol === 'https:')
      ? hooks.asset(url, kind)
      : null;
  };
  const srcset = (value: string): string | null => {
    const out: string[] = [];
    // "url 2x, url 640w": addresses may contain commas, so split at a comma followed by space
    // or a descriptor.
    for (const m of value.matchAll(
      /\s*([^\s]+?)(?:\s+([\d.]+[wx]))?\s*(?:,\s+|,(?=https?:|\/)|$)/g,
    )) {
      if (!m[1]) continue;
      const to = load(m[1], 'image');
      if (to && !to.startsWith('data:')) out.push(m[2] ? `${to} ${m[2]}` : to);
    }
    return out.length ? out.join(', ') : null;
  };

  const removed = new Set<Node>();
  const remove = (el: Element) => removed.add(el);
  const gone = (n: Node): boolean => {
    for (let p: Node | null = n; p; p = 'parentNode' in p ? (p.parentNode as Node | null) : null)
      if (removed.has(p)) return true;
    return false;
  };
  const jsonLd: Element[] = [];

  for (const el of all) {
    if (gone(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script') {
      if (attr(el, 'type')?.toLowerCase() === 'application/ld+json' && !attr(el, 'src')) {
        jsonLd.push(el);
      } else {
        facts.scripts++;
        remove(el);
      }
      continue;
    }
    if (DROP.has(tag)) {
      remove(el);
      continue;
    }
    if (tag === 'title' && !facts.title) facts.title = textOf(el).trim().slice(0, 200);
    if (tag === 'meta') {
      const name = (attr(el, 'name') ?? attr(el, 'property') ?? '').toLowerCase();
      if (attr(el, 'http-equiv') !== undefined || attr(el, 'charset') !== undefined) remove(el);
      else if (/^(eolian|transplant)/.test(name)) remove(el);
      else if (name === 'description') facts.description = attr(el, 'content') ?? '';
      else if (/^(og:image|og:image:url|twitter:image)$/.test(name))
        setAttr(el, 'content', load(attr(el, 'content') ?? '', 'image'));
      else if (name === 'og:url') remove(el);
      if (gone(el)) continue;
    }
    if (tag === 'link') {
      const rel = (attr(el, 'rel') ?? '').toLowerCase().trim();
      if (!LINK_RELS.has(rel)) {
        remove(el);
        continue;
      }
      const to = load(attr(el, 'href') ?? '', rel === 'stylesheet' ? 'css' : 'image');
      if (!to) {
        remove(el);
        continue;
      }
      setAttr(el, 'href', to);
    }
    if (tag === 'iframe') {
      const from = attr(el, 'src') || attr(el, 'data-src');
      const url = from ? resolve(from, base) : null;
      if (url?.protocol === 'https:' && FRAME_HOSTS.test(`${url.host}${url.pathname}`)) {
        el.attrs = el.attrs.filter((a) =>
          [
            'width',
            'height',
            'title',
            'class',
            'id',
            'style',
            'loading',
            'allowfullscreen',
          ].includes(a.name),
        );
        setAttr(el, 'src', url.toString());
        setAttr(el, 'sandbox', 'allow-scripts allow-same-origin allow-popups allow-presentation');
        el.childNodes = [];
      } else {
        if (url && url.protocol.startsWith('http')) facts.droppedFrames.push(url.hostname);
        remove(el);
        continue;
      }
    }

    if (tag === 'img' || tag === 'source' || tag === 'video' || tag === 'audio') {
      const lazy = LAZY_SRC.map((n) => attr(el, n)).find(Boolean);
      const lazySet = LAZY_SRCSET.map((n) => attr(el, n)).find(Boolean);
      const src = lazy ?? attr(el, 'src');
      const set = lazySet ?? attr(el, 'srcset');
      const inMedia = tag === 'video' || tag === 'audio' || (tag === 'source' && !set);
      if (src !== undefined) setAttr(el, 'src', load(src, inMedia ? 'media' : 'image'));
      if (set !== undefined) setAttr(el, 'srcset', srcset(set));
      for (const n of [...LAZY_SRC, ...LAZY_SRCSET]) setAttr(el, n, null);
      const poster = attr(el, 'poster');
      if (poster !== undefined) setAttr(el, 'poster', load(poster, 'image'));
      if (tag === 'img') facts.images++;
    } else if (tag !== 'iframe') {
      if (attr(el, 'src') !== undefined) {
        const image = tag === 'input' && attr(el, 'type') === 'image';
        setAttr(el, 'src', image ? load(attr(el, 'src')!, 'image') : null);
      }
      if (attr(el, 'srcset') !== undefined) setAttr(el, 'srcset', null);
    }
    if (attr(el, 'background') !== undefined)
      setAttr(el, 'background', load(attr(el, 'background')!, 'image'));
    setAttr(el, 'data', null);

    // Links, including the ones inside SVG.
    for (const name of ['href', 'xlink:href']) {
      const a = el.attrs.find((x) => attrName(x) === name);
      if (!a || tag === 'link' || tag === 'base') continue;
      if (a.value.startsWith('#')) continue;
      const url = resolve(a.value, base);
      let to: string | null = null;
      if (url && SAFE_SCHEMES.has(url.protocol)) {
        if (tag === 'a' || tag === 'area')
          to = url.protocol.startsWith('http') ? hooks.link(url) : url.toString();
        else if (url.protocol.startsWith('http')) to = load(url.toString(), 'image');
      }
      if (to === null) el.attrs = el.attrs.filter((x) => x !== a);
      else a.value = to;
    }

    const style = attr(el, 'style');
    if (style !== undefined) setAttr(el, 'style', rewriteCss(style, base, mapCss));
    if (tag === 'style') {
      const css = rewriteCss(textOf(el), base, mapCss);
      el.childNodes = [textNode(css, el)];
    }

    if (tag === 'form') {
      const inside = elements(el);
      const type = formType(el, inside);
      const fields: string[] = [];
      let n = 0;
      for (const f of inside) {
        if (!['input', 'textarea', 'select'].includes(f.tagName)) continue;
        const kind = (attr(f, 'type') ?? '').toLowerCase();
        if (['submit', 'button', 'reset', 'image'].includes(kind)) continue;
        if (kind === 'hidden' || kind === 'file') {
          // Tokens of the old system, and uploads that Eolian forms do not take.
          remove(f);
          continue;
        }
        // The hidden trap for spam robots that Eolian forms understand: keep it, do not list it.
        if (attr(f, 'name') === '_gotcha') continue;
        let name = attr(f, 'name')?.replace(/^_+/, '').slice(0, 60);
        if (!name) {
          name =
            (attr(f, 'aria-label') || attr(f, 'placeholder') || attr(f, 'id') || '')
              .trim()
              .slice(0, 60)
              .replace(/^_+/, '') || `field${++n}`;
        }
        setAttr(f, 'name', name);
        if (!fields.includes(name)) fields.push(name);
      }
      const info: FormInfo = { fields, type };
      facts.forms.push(info);
      setAttr(el, 'action', null);
      setAttr(el, 'target', null);
      setAttr(el, 'enctype', null);
      if (type === 'login' || type === 'payment') {
        remove(el);
        continue;
      }
      const action = type === 'message' && fields.length ? hooks.form(info) : null;
      // Attribute cleaning below keeps only what is set here.
      (el as Element & { eolian?: string | null }).eolian = action;
      setAttr(el, 'method', action ? 'post' : null);
    }
  }

  // Second pass: attributes that must never survive, on every element that stays.
  let textParts = 0;
  for (const el of elements(doc)) {
    if (gone(el)) continue;
    el.attrs = el.attrs.filter(
      (a) =>
        !BAD_ATTR.test(attrName(a)) && !/^\s*(javascript|vbscript|data:text\/html)/i.test(a.value),
    );
    const action = (el as Element & { eolian?: string | null }).eolian;
    if (action) setAttr(el, 'action', action);
    if (el.tagName !== 'style' && el.tagName !== 'script' && el.tagName !== 'title') {
      for (const t of el.childNodes.filter(isText))
        textParts += t.value.split(/\s+/).filter(Boolean).length;
    }
  }
  facts.words = textParts;

  for (const el of jsonLd) {
    try {
      const json = JSON.stringify(JSON.parse(textOf(el))).replace(/</g, '\\u003c');
      el.attrs = [{ name: 'type', value: 'application/ld+json' }];
      el.childNodes = [textNode(json, el)];
    } catch {
      remove(el);
    }
  }
  // Comments go (old browsers ran "conditional" ones), and so does everything marked above.
  const stack: T.ParentNode[] = [doc];
  while (stack.length) {
    const parent = stack.pop()!;
    parent.childNodes = parent.childNodes.filter(
      (c) => c.nodeName !== '#comment' && !removed.has(c),
    );
    for (const c of parent.childNodes) if (isElement(c)) stack.push(c);
  }
  const head = elements(doc).find((e) => e.tagName === 'head');
  if (head) head.childNodes.unshift(element('meta', { charset: 'utf-8' }, head));
  if (!doc.childNodes.some((c) => c.nodeName === '#documentType')) {
    doc.childNodes.unshift({
      nodeName: '#documentType',
      name: 'html',
      publicId: '',
      systemId: '',
      parentNode: doc,
    });
  }
  try {
    return { html: serialize(doc), facts };
  } catch {
    throw new CoreError('limit', 'This page is nested too deeply to copy.');
  }
}
