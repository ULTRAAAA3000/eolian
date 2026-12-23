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
  upToLastTag,
} from './html';
import type { DraftOp } from './types';

/**
 * Sites in several languages. Nothing new is stored: the main language lives at the root and each
 * other language listed in site.json "languages" has a folder with the same file names
 * ("about.html" in German is "de/about.html"). The owner's agent does the translating.
 *
 * A translated page remembers which words of the original it was made from
 * (<meta name="eolian-source">), so we can tell when the original has changed since.
 */

export const MAX_LANGUAGES = 10;
const LANGUAGE_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const SOURCE_META = 'eolian-source';
export const SWITCHER_ATTR = 'data-eol-languages';

export interface Languages {
  main: string;
  others: string[];
  /** Entries of "languages" that cannot be used. */
  invalid: string[];
  glossary: Record<string, unknown> | null;
}

const record = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function languagesOf(siteJson: string | null): Languages {
  let o: Record<string, unknown> = {};
  try {
    o = record(JSON.parse(siteJson ?? '{}')) ?? {};
  } catch {
    // An invalid site.json is reported by the checks.
  }
  const main = typeof o.lang === 'string' && LANGUAGE_TAG.test(o.lang) ? o.lang : 'en';
  const others: string[] = [];
  const invalid: string[] = [];
  for (const v of Array.isArray(o.languages) ? o.languages : []) {
    const tag = String(v);
    if (tag === main || others.includes(tag)) continue;
    if (typeof v === 'string' && LANGUAGE_TAG.test(v) && others.length < MAX_LANGUAGES) {
      others.push(v);
    } else invalid.push(tag.slice(0, 30));
  }
  return { main, others, invalid, glossary: record(o.glossary) };
}

/** "Deutsch" for "de": each language is named in itself. */
export function languageName(tag: string, inLanguage = tag): string {
  try {
    const name = new Intl.DisplayNames([inLanguage], { type: 'language' }).of(tag) ?? tag;
    return name.charAt(0).toLocaleUpperCase(inLanguage) + name.slice(1);
  } catch {
    return tag;
  }
}

/** Pages that are translated: not the error page, not templates and other "_" folders. */
const isTranslatable = (p: string) => /\.html?$/i.test(p) && !/(^|\/)(404\.html?$|_)/i.test(p);

export function languageOfPath(path: string, l: Languages): { lang: string; base: string } {
  const folder = path.slice(0, path.indexOf('/'));
  return l.others.includes(folder)
    ? { lang: folder, base: path.slice(folder.length + 1) }
    : { lang: l.main, base: path };
}

/** The same page in every language it exists in, main language first. */
export function variantsOf(path: string, paths: Set<string>, l: Languages) {
  const { base } = languageOfPath(path, l);
  return [l.main, ...l.others]
    .map((lang) => ({ lang, path: lang === l.main ? base : `${lang}/${base}` }))
    .filter((v) => paths.has(v.path));
}

/** FNV-1a. Only has to notice that words changed, not resist anybody. */
function hash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b);
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

/** A fingerprint of what a translator reads. Styling and markup changes do not alter it. */
export function sourceFingerprint(html: string): string {
  const words: string[] = [];
  const visit = (el: Element) => {
    if (el.name === 'script' || el.name === 'style') return;
    if (attrOf(el, SWITCHER_ATTR) !== undefined) return;
    for (const a of ['alt', 'title', 'placeholder', 'aria-label']) words.push(attrOf(el, a) ?? '');
    if (el.name === 'meta' && attrOf(el, 'name')?.toLowerCase() === 'description') {
      words.push(attrOf(el, 'content') ?? '');
    }
    for (const c of el.children) {
      if (isElement(c)) visit(c);
      else words.push(html.slice(c.start, c.end).replace(/<!--[\s\S]*?-->/g, ''));
    }
  };
  visit(parseHtml(html));
  return hash(decodeEntities(words.join(' ')).replace(/\s+/g, ' ').trim());
}

function find(html: string, match: (el: Element) => boolean): Element[] {
  const out: Element[] = [];
  walk(parseHtml(html), (el) => {
    if (match(el)) out.push(el);
    return el.name !== 'svg';
  });
  return out;
}

const sourceMeta = (html: string) =>
  find(html, (e) => e.name === 'meta' && attrOf(e, 'name')?.toLowerCase() === SOURCE_META)[0];

export function translatedFrom(html: string): string | undefined {
  const meta = sourceMeta(html);
  return meta && attrOf(meta, 'content');
}

function setTranslatedFrom(html: string, fingerprint: string): string {
  const meta = sourceMeta(html);
  if (meta) return splice(html, [setAttr(html, meta, 'content', fingerprint)]);
  const at = find(html, (e) => e.name === 'head')[0]?.openEnd ?? 0;
  const tag = `<meta name="${SOURCE_META}" content="${fingerprint}">`;
  return splice(html, [{ start: at, end: at, text: tag }]);
}

const td = new TextDecoder();
const te = new TextEncoder();

/**
 * Records on translated pages the original they were made from. Called for an agent's writes: a
 * page that is new or has new words was just translated from the current original. A change that
 * leaves the words alone (a script, a class) says nothing about the translation.
 */
export async function stampTranslations(
  ops: DraftOp[],
  readDraft: (path: string) => Promise<string | null>,
): Promise<DraftOp[]> {
  const written = new Map(ops.map((o) => [o.path, o]));
  const after = async (path: string) => {
    const op = written.get(path);
    if (!op) return readDraft(path);
    return 'content' in op ? td.decode(op.content) : null;
  };
  const l = languagesOf(await after('site.json'));
  if (!l.others.length) return ops;
  const out: DraftOp[] = [];
  for (const op of ops) {
    const { lang, base } = languageOfPath(op.path, l);
    const source =
      'content' in op && lang !== l.main && isTranslatable(op.path) ? await after(base) : null;
    if (!('content' in op) || source === null) {
      out.push(op);
      continue;
    }
    const html = td.decode(op.content);
    const current = sourceFingerprint(source);
    let stamp = translatedFrom(html);
    if (stamp !== current) {
      const before = await readDraft(op.path);
      if (before === null || sourceFingerprint(before) !== sourceFingerprint(html)) stamp = current;
      else stamp = translatedFrom(before) ?? stamp;
    }
    out.push(
      stamp === undefined || stamp === translatedFrom(html)
        ? op
        : { path: op.path, content: te.encode(setTranslatedFrom(html, stamp)) },
    );
  }
  return out;
}

export interface TranslationPage {
  path: string;
  /** The page it translates. */
  source: string;
  /** Value of <meta name="eolian-source"> for a translation of the current original. */
  fingerprint: string;
}

export interface LanguageStatus {
  lang: string;
  name: string;
  /** Pages that match their original, including ones whose origin was never recorded. */
  current: TranslationPage[];
  /** The original's words changed after the translation was made. */
  outdated: TranslationPage[];
  missing: TranslationPage[];
}

export interface TranslationStatus {
  main: string;
  glossary: Record<string, unknown> | null;
  languages: LanguageStatus[];
}

export async function translationStatus(
  paths: string[],
  read: (path: string) => Promise<string>,
): Promise<TranslationStatus> {
  const all = new Set(paths);
  const l = languagesOf(all.has('site.json') ? await read('site.json') : null);
  const languages: LanguageStatus[] = l.others.map((lang) => ({
    lang,
    name: languageName(lang, 'en'),
    current: [],
    outdated: [],
    missing: [],
  }));
  if (l.others.length) {
    for (const source of paths.filter(isTranslatable).sort()) {
      if (languageOfPath(source, l).lang !== l.main) continue;
      const fingerprint = sourceFingerprint(await read(source));
      for (const s of languages) {
        const page = { path: `${s.lang}/${source}`, source, fingerprint };
        if (!all.has(page.path)) s.missing.push(page);
        else {
          const from = translatedFrom(await read(page.path));
          (from && from !== fingerprint ? s.outdated : s.current).push(page);
        }
      }
    }
  }
  return { main: l.main, glossary: l.glossary, languages };
}

/** Links of a translated page that lead back to the main language although a translation exists. */
export function strayLinks(
  html: string,
  path: string,
  paths: Set<string>,
  l: Languages,
  resolve: (from: string, ref: string) => string | null,
): string[] {
  const { lang, base } = languageOfPath(path, l);
  if (lang === l.main) return [];
  const out = new Set<string>();
  // A link with hreflang is meant to switch language.
  for (const a of find(html, (e) => e.name === 'a' && attrOf(e, 'hreflang') === undefined)) {
    const href = decodeEntities(attrOf(a, 'href') ?? '');
    const target = href ? resolve(path, href) : null;
    if (target === null) continue;
    const bare = target.replace(/\/$/, '');
    const page = [bare, `${bare}.html`, bare ? `${bare}/index.html` : 'index.html'].find(
      (p) => paths.has(p) && isTranslatable(p),
    );
    if (page && page !== base && languageOfPath(page, l).lang === l.main) {
      if (paths.has(`${lang}/${page}`)) out.add(href);
    }
  }
  return [...out];
}

/**
 * What a visitor gets on top of the stored page: hreflang links, a lang attribute if the page has
 * none, and the language links inside any element marked data-eol-languages.
 */
export function localizePage(
  html: string,
  path: string,
  paths: Set<string>,
  l: Languages,
  url: (path: string) => string,
): string {
  if (!l.others.length || !isTranslatable(path)) return html;
  const own = languageOfPath(path, l).lang;
  const variants = variantsOf(path, paths, l);
  const changes: Splice[] = [];
  const root = find(html, (e) => e.name === 'html')[0];
  if (root && attrOf(root, 'lang') === undefined) changes.push(setAttr(html, root, 'lang', own));

  const links = variants
    .map(({ lang, path: p }) => {
      const current = lang === own ? ' aria-current="true"' : '';
      return `<a href="${escapeAttr(url(p))}" hreflang="${lang}" lang="${lang}"${current}>${escapeText(languageName(lang))}</a>`;
    })
    .join(' ');
  for (const el of find(html, (e) => attrOf(e, SWITCHER_ATTR) !== undefined)) {
    if (!el.closed) continue;
    changes.push({ start: el.openEnd, end: el.closeStart, text: variants.length > 1 ? links : '' });
  }

  const head = find(html, (e) => e.name === 'head')[0];
  if (
    head?.closed &&
    variants.length > 1 &&
    !/\bhreflang=[^>]*>/i.test(upToLastTag(headOf(html, head)))
  ) {
    const tags = [
      ...variants.map((v) => ({ lang: v.lang, href: url(v.path) })),
      ...(variants[0]!.lang === l.main
        ? [{ lang: 'x-default', href: url(variants[0]!.path) }]
        : []),
    ].map((v) => `<link rel="alternate" hreflang="${v.lang}" href="${escapeAttr(v.href)}">\n`);
    changes.push({ start: head.closeStart, end: head.closeStart, text: tags.join('') });
  }
  return splice(html, changes);
}

const headOf = (html: string, head: Element) => html.slice(head.openEnd, head.closeStart);
