import { CoreError } from './errors';
import { resolveRef } from './checks';
import {
  attrOf,
  decodeEntities,
  escapeAttr,
  escapeText,
  isElement,
  parseHtml,
  setAttr,
  splice,
  walk,
  type Element,
  type Splice,
} from './html';
import { isTemplatePath } from './pages-config';
import { numberElements } from './touch/move';
import { contentTypeOf, validatePath } from './paths';
import type { DraftOp, FileEntry } from './types';

/**
 * Pages of a site, as the owner's editor sees them. Everything here works on the shared draft:
 * the owner and the agent edit the same files, and nothing goes live without publish.
 */

export const isPagePath = (path: string) => /\.html?$/i.test(path);

/** The address visitors use for a page: "about.html" is /about. */
export function pageUrl(path: string): string {
  if (path === 'index.html') return '/';
  if (path.endsWith('/index.html')) return `/${path.slice(0, -'index.html'.length)}`;
  return `/${path.replace(/\.html?$/i, '')}`;
}

/** File path for an address typed by the owner ("/Our menu" becomes "our-menu.html"). */
export function pathForAddress(input: string): string {
  const clean = input
    .trim()
    .toLowerCase()
    .replace(/\.html?$/, '')
    .split('/')
    .map((s) =>
      s
        .replace(/[^\p{L}\p{N}_-]+/gu, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60),
    )
    .filter(Boolean)
    .join('/');
  if (!clean) throw new CoreError('invalid', 'Give the page an address, for example "about".');
  const path = `${clean}.html`;
  const bad = validatePath(path);
  if (bad) throw new CoreError('invalid', bad);
  return path;
}

export interface PageMeta {
  title: string;
  description: string;
}

export function pageMeta(html: string): PageMeta {
  let title = '';
  let description = '';
  walk(parseHtml(html), (el) => {
    if (el.name === 'title' && !title) title = html.slice(el.openEnd, el.closeStart);
    if (el.name === 'meta' && attrOf(el, 'name')?.toLowerCase() === 'description') {
      description = attrOf(el, 'content') ?? '';
    }
    return el.name !== 'svg';
  });
  return { title: decodeEntities(title).trim(), description: decodeEntities(description).trim() };
}

/** Sets the <title>, adding it to <head> when the page has none. */
export function setTitle(html: string, title: string): string {
  const root = parseHtml(html);
  let found: Element | null = null;
  let head: Element | null = null;
  walk(root, (el) => {
    if (el.name === 'title') found ??= el;
    if (el.name === 'head') head ??= el;
    return el.name !== 'svg';
  });
  const t = found as Element | null;
  if (t) return splice(html, [{ start: t.openEnd, end: t.closeStart, text: escapeText(title) }]);
  const at = (head as Element | null)?.openEnd ?? 0;
  return splice(html, [{ start: at, end: at, text: `<title>${escapeText(title)}</title>` }]);
}

/** Sets the meta description, adding it to <head> when the page has none. */
export function setDescription(html: string, description: string): string {
  let meta: Element | null = null;
  let head: Element | null = null;
  walk(parseHtml(html), (el) => {
    if (el.name === 'meta' && attrOf(el, 'name')?.toLowerCase() === 'description') meta ??= el;
    if (el.name === 'head') head ??= el;
    return el.name !== 'svg';
  });
  const m = meta as Element | null;
  if (m) return splice(html, [setAttr(html, m, 'content', description)]);
  if (!description) return html;
  const at = (head as Element | null)?.openEnd ?? 0;
  const tag = `<meta name="description" content="${escapeAttr(description)}">`;
  return splice(html, [{ start: at, end: at, text: tag }]);
}

// ---- preview ----------------------------------------------------------------------------------

/** How much of the site's files may be folded into one preview document. */
const PREVIEW_BUDGET = 8 * 1024 * 1024;

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/**
 * The page as one self-contained document: its stylesheets, scripts and pictures are folded in,
 * so a draft can be shown in a sandboxed frame without giving it an address. Inlined pictures keep
 * their original address in `data-eol-src`.
 */
export async function selfContained(
  html: string,
  path: string,
  read: (path: string) => Promise<Uint8Array | null>,
  budget = PREVIEW_BUDGET,
): Promise<string> {
  let left = budget;
  const load = async (from: string, ref: string) => {
    const target = resolveRef(from, ref);
    if (!target) return null;
    const bytes = await read(target);
    if (!bytes || bytes.length > left) return null;
    left -= bytes.length;
    return { path: target, bytes };
  };
  const dataUrl = async (from: string, ref: string) => {
    const f = await load(from, ref);
    return f ? `data:${contentTypeOf(f.path).split(';')[0]};base64,${toBase64(f.bytes)}` : null;
  };
  /** Replaces url(...) references of a stylesheet stored at `from`. */
  const css = async (text: string, from: string) => {
    const found = [...text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)];
    const changes: Splice[] = [];
    for (const m of found) {
      const url = await dataUrl(from, m[2]!);
      if (url) changes.push({ start: m.index, end: m.index + m[0].length, text: `url("${url}")` });
    }
    return splice(text, changes);
  };

  const elements: Element[] = [];
  walk(parseHtml(html), (el) => {
    elements.push(el);
  });
  const changes: Splice[] = [];
  for (const el of elements) {
    const ref = (name: string) => decodeEntities(attrOf(el, name) ?? '');
    if (el.name === 'link' && /\bstylesheet\b/i.test(ref('rel'))) {
      const f = await load(path, ref('href'));
      if (!f) continue;
      const media = ref('media');
      const text = (await css(td.decode(f.bytes), f.path)).replace(/<\/style/gi, '<\\/style');
      changes.push({
        start: el.start,
        end: el.end,
        text: `<style${media ? ` media="${escapeAttr(media)}"` : ''}>${text}</style>`,
      });
    } else if (el.name === 'style') {
      const text = html.slice(el.openEnd, el.closeStart);
      const next = await css(text, path);
      if (next !== text) changes.push({ start: el.openEnd, end: el.closeStart, text: next });
    } else if (el.name === 'script' && attrOf(el, 'src') !== undefined) {
      const f = await load(path, ref('src'));
      if (!f) continue;
      // A data: address keeps defer/module ordering, unlike pasting the code inline.
      changes.push(setAttr(html, el, 'src', `data:text/javascript;base64,${toBase64(f.bytes)}`));
    } else if (el.name === 'img') {
      const src = ref('src');
      const url = await dataUrl(path, src);
      if (!url) continue;
      const a = el.attrs.find((x) => x.name === 'src')!;
      changes.push({
        start: a.start,
        end: a.end,
        text: `src="${url}" data-eol-src="${escapeAttr(src)}"`,
      });
      for (const s of el.attrs) {
        if (s.name === 'srcset') changes.push({ start: s.start, end: s.end, text: '' });
      }
    }
  }
  return splice(html, changes);
}

// ---- editable regions -------------------------------------------------------------------------

/** Tags that may sit inside a piece of text without making it a layout container. */
const INLINE = new Set(
  'a abbr b bdi bdo br cite code data del dfn em i img ins kbd mark q s samp small span strong sub sup svg time u var wbr'.split(
    ' ',
  ),
);
const SKIP = new Set(
  'head script style template noscript svg math textarea select iframe canvas pre'.split(' '),
);

export interface Region {
  id: number;
  kind: 'text' | 'image';
  tag: string;
  /** Source HTML inside the element (text regions). */
  html: string;
  /** Visible text, or the alt text of an image. */
  text: string;
  /** Link target when the element is a link. */
  href?: string;
  src?: string;
}

interface Found extends Region {
  el: Element;
}

const inlineOnly = (el: Element): boolean =>
  el.children.every(
    (c) => !isElement(c) || c.name === 'svg' || (INLINE.has(c.name) && c.closed && inlineOnly(c)),
  );

const visibleText = (src: string, el: Element): string =>
  el.children
    .map((c) => {
      if (!isElement(c)) return decodeEntities(src.slice(c.start, c.end));
      if (c.name === 'br') return ' ';
      return c.name === 'svg' || c.name === 'script' ? '' : visibleText(src, c);
    })
    .join('');

function findRegions(html: string): Found[] {
  const out: Found[] = [];
  const visit = (el: Element) => {
    if (SKIP.has(el.name)) return;
    if (el.name === 'img') {
      out.push({
        id: out.length,
        kind: 'image',
        tag: 'img',
        html: '',
        text: decodeEntities(attrOf(el, 'alt') ?? ''),
        src: decodeEntities(attrOf(el, 'src') ?? ''),
        el,
      });
      return;
    }
    // A piece of text is the outermost element that has words of its own and only inline content.
    const ownText = el.children.some(
      (c) =>
        !isElement(c) &&
        html
          .slice(c.start, c.end)
          .replace(/&nbsp;/g, ' ')
          .trim() !== '',
    );
    if (el.closed && ownText && el.name !== 'body' && el.name !== 'html' && inlineOnly(el)) {
      const href = el.name === 'a' ? attrOf(el, 'href') : undefined;
      out.push({
        id: out.length,
        kind: 'text',
        tag: el.name,
        html: html.slice(el.openEnd, el.closeStart),
        text: visibleText(html, el).replace(/\s+/g, ' ').trim(),
        ...(href === undefined ? {} : { href: decodeEntities(href) }),
        el,
      });
      return;
    }
    for (const c of el.children) if (isElement(c)) visit(c);
  };
  for (const c of parseHtml(html).children) if (isElement(c)) visit(c);
  return out;
}

export function regionsOf(html: string): Region[] {
  return findRegions(html).map((r) => {
    const region: Region = { id: r.id, kind: r.kind, tag: r.tag, html: r.html, text: r.text };
    if (r.href !== undefined) region.href = r.href;
    if (r.src !== undefined) region.src = r.src;
    return region;
  });
}

/**
 * The page for the visual editor: `data-eol="<id>"` on every editable element, and on every
 * element its number in the source (`data-eol-at`), so that Touch can tell what it is pointing at.
 */
export function markRegions(html: string): string {
  return splice(html, [
    ...findRegions(html).map((r) => setAttr(html, r.el, 'data-eol', String(r.id))),
    ...numberElements(html).map(({ el, at }) => setAttr(html, el, 'data-eol-at', String(at))),
  ]);
}

const DROP = new Set('script style iframe object embed form link meta base'.split(' '));
const UNWRAP = new Set('div p font html head body'.split(' '));
const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction']);

const unsafeUrl = (v: string) => {
  const s = decodeEntities(v)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0020]/g, '')
    .toLowerCase();
  return s.startsWith('javascript:') || s.startsWith('vbscript:') || s.startsWith('data:text');
};

/**
 * Cleans text typed in the visual editor: no scripts or handlers, and none of the wrappers a
 * browser adds around new lines.
 */
export function cleanFragment(fragment: string): string {
  const changes: Splice[] = [];
  walk(parseHtml(fragment), (el) => {
    if (DROP.has(el.name)) {
      changes.push({ start: el.start, end: el.end, text: '' });
      return false;
    }
    if (UNWRAP.has(el.name)) {
      const br = el.start > 0 ? '<br>' : '';
      changes.push({ start: el.start, end: el.openEnd, text: br });
      if (el.end > el.closeStart) changes.push({ start: el.closeStart, end: el.end, text: '' });
      return true;
    }
    for (const a of el.attrs) {
      if (
        a.name.startsWith('on') ||
        /^data-eol(-|$)/.test(a.name) ||
        a.name === 'contenteditable' ||
        (URL_ATTRS.has(a.name) && unsafeUrl(a.value))
      ) {
        const from = /\s/.test(fragment[a.start - 1] ?? '') ? a.start - 1 : a.start;
        changes.push({ start: from, end: a.end, text: '' });
      }
    }
    return true;
  });
  return splice(fragment, changes);
}

export interface RegionEdit {
  id: number;
  /** New inner HTML (from the visual editor). */
  html?: string;
  /** New plain text (from the text list); replaces any formatting inside. */
  text?: string;
  href?: string;
  src?: string;
  alt?: string;
}

/** Applies editor changes to a page. Unknown ids are an error: the page is not the one edited. */
export function applyRegionEdits(html: string, edits: RegionEdit[]): string {
  const regions = findRegions(html);
  const changes: Splice[] = [];
  const seen = new Set<number>();
  for (const e of edits) {
    const r = regions[e.id];
    if (!r || seen.has(e.id)) throw new CoreError('conflict', 'The page changed. Reload it.');
    seen.add(e.id);
    if (e.href !== undefined && r.tag === 'a') {
      if (unsafeUrl(e.href)) throw new CoreError('invalid', 'That link address is not allowed.');
      changes.push(setAttr(html, r.el, 'href', e.href.trim()));
    }
    if (r.kind === 'image') {
      if (e.src !== undefined) {
        if (!e.src.trim() || unsafeUrl(e.src)) {
          throw new CoreError('invalid', 'Choose an image for every picture.');
        }
        changes.push(setAttr(html, r.el, 'src', e.src.trim()));
        // A srcset would keep showing the old picture.
        for (const a of r.el.attrs) {
          if (a.name === 'srcset') changes.push({ start: a.start, end: a.end, text: '' });
        }
      }
      if (e.alt !== undefined) changes.push(setAttr(html, r.el, 'alt', e.alt));
      continue;
    }
    let inner: string | null = null;
    if (e.html !== undefined) inner = cleanFragment(e.html);
    else if (e.text !== undefined) inner = escapeText(e.text).replace(/\r?\n/g, '<br>');
    if (inner !== null) {
      changes.push({ start: r.el.openEnd, end: r.el.closeStart, text: inner });
    }
  }
  return splice(html, changes);
}

/** Rewrites links in `html` (stored at `from`) that point at page `oldPath`. */
export function relinkPage(html: string, from: string, oldPath: string, newPath: string): string {
  const targets = new Set([oldPath, pageUrl(oldPath).replace(/^\/|\/$/g, '')]);
  const changes: Splice[] = [];
  walk(parseHtml(html), (el) => {
    if (el.name !== 'a') return;
    const href = attrOf(el, 'href');
    if (href === undefined) return;
    const ref = resolveRef(from, decodeEntities(href));
    if (ref === null || !targets.has(ref.replace(/\/$/, ''))) return;
    const tail = /[?#].*$/.exec(decodeEntities(href))?.[0] ?? '';
    const a = el.attrs.find((x) => x.name === 'href')!;
    changes.push({
      start: a.start,
      end: a.end,
      text: `href="${escapeAttr(pageUrl(newPath) + tail)}"`,
    });
  });
  return splice(html, changes);
}

// ---- draft operations -------------------------------------------------------------------------

export interface PageInfo extends PageMeta {
  path: string;
  url: string;
  size: number;
  /** How the draft differs from live for this page. */
  change?: 'added' | 'modified';
}

export interface PageDeps {
  listFiles(siteId: string, ref?: 'live' | 'draft'): Promise<FileEntry[]>;
  readFile(siteId: string, path: string, ref?: 'live' | 'draft'): Promise<Uint8Array>;
  writeDraft(siteId: string, ops: DraftOp[]): Promise<{ rev: number }>;
  /** The page as it is shown: facts filled in. */
  present?(siteId: string, html: string): Promise<string>;
}

const MAX_LISTED = 200;
const td = new TextDecoder();
const te = new TextEncoder();

export function createPages(d: PageDeps) {
  const text = async (siteId: string, path: string) =>
    td.decode(await d.readFile(siteId, path, 'draft'));

  async function pageFiles(siteId: string): Promise<FileEntry[]> {
    return (await d.listFiles(siteId, 'draft')).filter(
      (f) => isPagePath(f.path) && !isTemplatePath(f.path),
    );
  }

  async function listPages(siteId: string): Promise<PageInfo[]> {
    const files = (await pageFiles(siteId)).slice(0, MAX_LISTED);
    const live = new Map((await d.listFiles(siteId, 'live')).map((f) => [f.path, f.hash]));
    const out: PageInfo[] = await Promise.all(
      files.map(async (f) => {
        const meta = pageMeta(await text(siteId, f.path));
        const before = live.get(f.path);
        return {
          path: f.path,
          url: pageUrl(f.path),
          size: f.size,
          ...meta,
          ...(before === f.hash ? {} : { change: before ? 'modified' : 'added' }),
        } as PageInfo;
      }),
    );
    // Home first, then by address.
    return out.sort((a, b) =>
      a.url === '/' ? -1 : b.url === '/' ? 1 : a.url.localeCompare(b.url),
    );
  }

  async function requirePage(siteId: string, path: string): Promise<FileEntry[]> {
    const files = await d.listFiles(siteId, 'draft');
    if (!isPagePath(path) || !files.some((f) => f.path === path)) {
      throw new CoreError('not_found', 'Page not found.');
    }
    return files;
  }

  function assertFree(files: FileEntry[], path: string) {
    const taken = new Set(files.map((f) => f.path));
    const bare = path.replace(/\.html$/, '');
    if (taken.has(path) || taken.has(`${bare}/index.html`) || taken.has(bare)) {
      throw new CoreError('conflict', `There is already something at /${bare}.`);
    }
  }

  /** A new page is a copy of an existing one, so it keeps the site's design. */
  async function createPage(
    siteId: string,
    input: { address: string; title: string; copyFrom: string },
  ): Promise<string> {
    const title = input.title.trim().slice(0, 200);
    if (!title) throw new CoreError('invalid', 'Give the page a title.');
    const path = pathForAddress(input.address || title);
    const files = await requirePage(siteId, input.copyFrom);
    assertFree(files, path);
    let html = setTitle(await text(siteId, input.copyFrom), title);
    // The copy lives somewhere else: keep its relative links pointing at the same files.
    html = rebase(html, input.copyFrom, path);
    await d.writeDraft(siteId, [{ path, content: te.encode(html) }]);
    return path;
  }

  /** Changes a page's address and updates the links that pointed at it. */
  async function movePage(siteId: string, path: string, address: string): Promise<string> {
    if (path === 'index.html') throw new CoreError('invalid', 'The home page stays at /.');
    const next = pathForAddress(address);
    const files = await requirePage(siteId, path);
    if (next === path) return path;
    assertFree(
      files.filter((f) => f.path !== path),
      next,
    );
    const ops: DraftOp[] = [
      { path: next, content: te.encode(rebase(await text(siteId, path), path, next)) },
      { path, delete: true },
    ];
    for (const f of files) {
      if (f.path === path || !isPagePath(f.path) || ops.length >= 100) continue;
      const before = await text(siteId, f.path);
      const after = relinkPage(before, f.path, path, next);
      if (after !== before) ops.push({ path: f.path, content: te.encode(after) });
    }
    await d.writeDraft(siteId, ops);
    return next;
  }

  async function deletePage(siteId: string, path: string): Promise<void> {
    if (path === 'index.html') throw new CoreError('invalid', 'The home page cannot be deleted.');
    await requirePage(siteId, path);
    await d.writeDraft(siteId, [{ path, delete: true }]);
  }

  /** Applies editor changes to a page of the draft. */
  async function editPage(
    siteId: string,
    path: string,
    input: { edits?: RegionEdit[]; title?: string; description?: string },
  ): Promise<void> {
    await requirePage(siteId, path);
    const before = await text(siteId, path);
    let html = applyRegionEdits(before, input.edits ?? []);
    if (input.title !== undefined && input.title.trim()) {
      html = setTitle(html, input.title.trim().slice(0, 200));
    }
    if (input.description !== undefined) {
      html = setDescription(html, input.description.trim().slice(0, 500));
    }
    if (html !== before) await d.writeDraft(siteId, [{ path, content: te.encode(html) }]);
  }

  /** The draft of a page, marked for editing and folded into one document. */
  async function editablePage(siteId: string, path: string) {
    const files = await requirePage(siteId, path);
    const stored = await text(siteId, path);
    const source = d.present ? await d.present(siteId, stored) : stored;
    const byPath = new Set(files.map((f) => f.path));
    const document = await selfContained(markRegions(source), path, async (p) =>
      byPath.has(p) ? d.readFile(siteId, p, 'draft') : null,
    );
    return {
      document,
      regions: regionsOf(source),
      meta: pageMeta(source),
      hash: files.find((f) => f.path === path)!.hash,
    };
  }

  return { listPages, createPage, movePage, deletePage, editPage, editablePage };
}

const folder = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');

/** Makes relative references root-relative when a page moves to another folder. */
function rebase(html: string, from: string, to: string): string {
  if (folder(from) === folder(to)) return html;
  const changes: Splice[] = [];
  walk(parseHtml(html), (el) => {
    for (const a of el.attrs) {
      if (!['href', 'src', 'poster'].includes(a.name)) continue;
      const v = decodeEntities(a.value).trim();
      if (!v || v.startsWith('/') || v.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(v)) continue;
      const tail = /[?#].*$/.exec(v)?.[0] ?? '';
      const ref = resolveRef(from, v);
      if (ref === null) continue;
      changes.push({
        start: a.start,
        end: a.end,
        text: `${a.name}="${escapeAttr(`/${ref}${tail}`)}"`,
      });
    }
  });
  return splice(html, changes);
}
