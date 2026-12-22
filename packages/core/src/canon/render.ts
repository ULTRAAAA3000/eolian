/**
 * Facts on pages. A place bound to a fact carries data-fact="<id>"; the text stays in the HTML,
 * and whenever the page is shown or exported the current value is put there. Only the value is
 * swapped, so the author's own way of writing it ("od 450 Kč", "€25") is kept.
 */
import {
  attrOf,
  decodeEntities,
  escapeText,
  isElement,
  parseHtml,
  setAttr,
  splice,
  walk,
  type Element,
  type Splice,
  type Text,
} from '../html';
import {
  digitsOf,
  isCurrent,
  parseAmount,
  samePhone,
  untranslated,
  type CanonDoc,
  type Fact,
} from './doc';
import { formatHours, safeLocale } from './hours';

export { formatHours };

const SKIP = new Set(['svg', 'script', 'style', 'noscript', 'template']);

/** Words in an element that a visitor reads, in order. */
export function textNodes(el: Element): Text[] {
  const out: Text[] = [];
  for (const c of el.children) {
    if (!isElement(c)) out.push(c);
    else if (!SKIP.has(c.name)) out.push(...textNodes(c));
  }
  return out;
}

const PHONE_TEXT = /\+?(?:\(\d{1,4}\)\s?)?\d(?:\s?\(\d{1,4}\)\s?\d|[\s\-./]{0,3}\d){3,16}/;
const EMAIL_TEXT = /[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,24}/i;

export const NUMBER = /\d+(?:[ \u00a0\u202f.,']\d{3}(?!\d))*(?:[.,]\d{1,2}(?!\d))?/;

/** Currency signs a page may carry, to notice when the sign no longer fits the fact. */
const SIGNS: [RegExp, string[]][] = [
  [/€|\bEUR\b/, ['EUR']],
  [/\$|\bUSD\b/, ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN']],
  [/£|\bGBP\b/, ['GBP']],
  [/Kč|\bCZK\b/, ['CZK']],
  [/₽|руб|\bRUB\b/, ['RUB']],
  [/zł|\bPLN\b/, ['PLN']],
  [/₴|грн|\bUAH\b/, ['UAH']],
  [/\bCHF\b/, ['CHF']],
];

export const fitsCurrency = (text: string, currency: string) =>
  SIGNS.every(([sign, codes]) => !sign.test(text) || codes.includes(currency));

export function formatPrice(amount: number, currency: string, lang: string): string {
  const digits = Number.isInteger(amount) ? 0 : 2;
  try {
    return new Intl.NumberFormat(safeLocale(lang), {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** `amount` written the way `sample` was: the same thousands and decimal marks. */
function likeNumber(amount: number, sample: string, lang: string): string {
  const decimal = /([.,])(\d{1,2})$/.exec(sample);
  const whole = decimal ? sample.slice(0, decimal.index) : sample;
  const group = /\d([ \u00a0\u202f.,'])\d{3}/.exec(whole)?.[1];
  // A thousands mark tells which mark the cents take; without one the page's language does.
  const mark =
    decimal?.[1] ??
    (group === ',' || group === "'" ? '.' : group || !/^en\b/.test(lang) ? ',' : '.');
  const fixed = Number.isInteger(amount) && decimal?.[2] !== '00' ? 0 : 2;
  const [int = '', frac] = amount.toFixed(fixed).split('.');
  const grouped = group ? int.replace(/\B(?=(\d{3})+$)/g, group) : int;
  return frac ? `${grouped}${mark}${frac}` : grouped;
}

export const textIn = (fact: Fact, lang: string): string =>
  fact.i18n?.[lang] ?? fact.i18n?.[lang.slice(0, 2)] ?? fact.value;

export const elementText = (src: string, el: Element): string =>
  decodeEntities(
    textNodes(el)
      .map((t) => src.slice(t.start, t.end))
      .join(''),
  );

/**
 * The part of a text that is the value itself: the number in "from 450 Kč" or "Tel. +420 ...".
 * Null when the text only labels it ("Call us") and for hours, which are written in too many ways.
 */
export function valueIn(fact: Fact, text: string): string | null {
  const words = text.replace(/\s+/g, ' ').trim();
  if (fact.type === 'price') return NUMBER.exec(words)?.[0] ?? null;
  if (fact.type === 'phone') return PHONE_TEXT.exec(words)?.[0] ?? null;
  if (fact.type === 'email') return EMAIL_TEXT.exec(words)?.[0] ?? null;
  return fact.type === 'hours' ? null : words || null;
}

/** Letters as they are read: no invisible characters, one kind of quote and dash. */
export const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(/[‘’‚‛ʼ′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();

/** True when a value found by `valueIn` is one of the values of the fact. */
export function agrees(fact: Fact, found: string): boolean {
  if (fact.type === 'price') return parseAmount(found) === Number(fact.value);
  if (fact.type === 'phone') return samePhone(found, fact.value);
  if (fact.type === 'email') return found.toLowerCase() === fact.value.toLowerCase();
  return [fact.value, ...Object.values(fact.i18n ?? {})].some(
    (v) => normalize(v) === normalize(found),
  );
}

/** The replacements that make one bound element show its fact. */
function fill(src: string, el: Element, fact: Fact, lang: string, keep = false): Splice[] {
  const nodes = textNodes(el);
  const read = (t: Text) => decodeEntities(src.slice(t.start, t.end));
  const full = elementText(src, el);
  const worded = nodes.filter((t) => read(t).trim());
  const all = (value: string): Splice[] =>
    keep && el.children.some(isElement)
      ? []
      : [{ start: el.openEnd, end: el.closeStart, text: escapeText(value) }];
  /** Changes one text node and keeps the space around its words. */
  const inNode = (t: Text, value: string): Splice[] => {
    const raw = src.slice(t.start, t.end);
    const lead = /^\s*/.exec(raw)![0];
    const tail = /\s*$/.exec(raw)![0];
    return [{ start: t.start, end: t.end, text: `${lead}${escapeText(value)}${tail}` }];
  };
  const out: Splice[] = [];
  const href = attrOf(el, 'href');
  if (el.name === 'a' && href !== undefined) {
    if (fact.type === 'phone' && /^tel:/i.test(href)) {
      const number = `${fact.value.trim().startsWith('+') ? '+' : ''}${digitsOf(fact.value)}`;
      out.push(setAttr(src, el, 'href', `tel:${number}`));
    }
    if (fact.type === 'email' && /^mailto:/i.test(href)) {
      const query = /\?.*$/.exec(decodeEntities(href))?.[0] ?? '';
      out.push(setAttr(src, el, 'href', `mailto:${fact.value}${query}`));
    }
  }

  if (fact.type === 'price') {
    const amount = Number(fact.value);
    const node = worded.find((t) => NUMBER.test(read(t)));
    if (!node || !fitsCurrency(full, fact.currency!)) {
      return [...out, ...all(formatPrice(amount, fact.currency!, lang))];
    }
    const text = read(node).trim();
    const found = NUMBER.exec(text)![0];
    if (parseAmount(found) === amount) return out;
    return [...out, ...inNode(node, text.replace(found, likeNumber(amount, found, lang)))];
  }

  const day = attrOf(el, 'data-fact-day');
  const value = fact.type === 'hours' ? formatHours(fact, lang, day) : textIn(fact, lang);
  if (fact.type === 'phone' || fact.type === 'email') {
    const found = valueIn(fact, full);
    // "Call us" on a phone link, and the same number written the author's way, stay.
    if (!found || agrees(fact, found)) return out;
    const node = worded.find((t) => valueIn(fact, read(t)) === found);
    if (!node) return [...out, ...all(value)];
    const text = read(node).replace(/\s+/g, ' ').trim();
    return [
      ...out,
      ...inNode(
        node,
        text.replace(found, () => value),
      ),
    ];
  }
  if (full.replace(/\s+/g, ' ').trim() === value) return out;
  return [...out, ...(worded.length === 1 ? inNode(worded[0]!, value) : all(value))];
}

export interface Binding {
  el: Element;
  id: string;
}

/** Every element bound to a fact (data-fact), outermost first. */
export function bindings(root: Element): Binding[] {
  const out: Binding[] = [];
  walk(root, (el) => {
    const id = attrOf(el, 'data-fact');
    if (id === undefined) return true;
    out.push({ el, id });
    return false;
  });
  return out;
}

export function pageLang(root: Element, fallback: string): string {
  let lang = '';
  walk(root, (el) => {
    if (el.name === 'html') lang = attrOf(el, 'lang') ?? '';
    return false;
  });
  return lang || fallback || 'en';
}

export interface FillOptions {
  now: number;
  /** Keep places whose fact has ended (the owner's editor numbers elements). */
  keepExpired?: boolean;
  /** Only swap words inside existing elements, never remove any (the editor). */
  keepShape?: boolean;
}

/** A place that can hold a value: not <br>, and with an end tag of its own. */
export const canHold = (el: Element) => el.closed && el.openEnd !== el.end;

/** True when a page has anything Canon would touch. */
export const hasBindings = (html: string) => html.includes('data-fact');

/** The page as visitors see it: current values in, ended facts and their blocks out. */
export function fillFacts(html: string, doc: CanonDoc, opts: FillOptions): string {
  if (!hasBindings(html)) return html;
  const root = parseHtml(html);
  const lang = pageLang(root, doc.lang ?? '');
  const facts = new Map(doc.facts.map((f) => [f.id, f]));
  const removed = new Map((doc.removed ?? []).map((r) => [r.fact.id, r]));
  /** A removed fact goes on only where the page still says one of its earlier values. */
  const lastValue = (id: string, el: Element) => {
    const r = removed.get(id);
    if (!r || r.fact.type === 'hours') return r?.fact;
    const found = valueIn(r.fact, elementText(html, el));
    return found && r.old.some((f) => agrees(f, found)) ? r.fact : undefined;
  };
  const changes: Splice[] = [];
  walk(root, (el) => {
    const id = attrOf(el, 'data-fact');
    const shown = attrOf(el, 'data-fact-show');
    const gate = facts.get(shown ?? id ?? '') ?? removed.get(shown ?? id ?? '')?.fact;
    if (gate && !isCurrent(gate, doc.timezone, opts.now) && !opts.keepExpired) {
      changes.push({ start: el.start, end: el.end, text: '' });
      return false;
    }
    if (id === undefined) return true;
    const fact = facts.get(id) ?? lastValue(id, el);
    if (!fact || !canHold(el)) return true;
    if (!isCurrent(fact, doc.timezone, opts.now) || untranslated(fact, doc, lang)) return true;
    changes.push(...fill(html, el, fact, lang, opts.keepShape));
    return false;
  });
  return splice(html, changes);
}

/** Site files with their pages as visitors get them, for checks that read what is shown. */
export function withFilledPages<F extends { path: string; bytes(): Promise<Uint8Array> }>(
  files: F[],
  doc: CanonDoc,
  now: number,
): F[] {
  return files.map((f) =>
    /\.html?$/i.test(f.path)
      ? {
          ...f,
          bytes: async () => {
            const raw = await f.bytes();
            const html = new TextDecoder().decode(raw);
            return hasBindings(html)
              ? new TextEncoder().encode(fillFacts(html, doc, { now }))
              : raw;
          },
        }
      : f,
  );
}
