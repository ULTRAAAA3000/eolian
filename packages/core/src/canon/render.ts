/**
 * Facts on pages. A place bound to a fact carries data-fact="<id>"; the text stays in the HTML,
 * and whenever the page is shown or exported the current value is put there. Only the value is
 * swapped, so the author's own way of writing it ("od 450 Kč", "€25") is kept.
 */
import { WEEKDAYS, type Weekday } from '../booking/time';
import { clockText } from '../booking/config';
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
import { digitsOf, isCurrent, parseAmount, untranslated, type CanonDoc, type Fact } from './doc';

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

const fitsCurrency = (text: string, currency: string) =>
  SIGNS.every(([sign, codes]) => !sign.test(text) || codes.includes(currency));

const safeLocale = (lang: string) => {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(lang).length ? lang : 'en';
  } catch {
    return 'en';
  }
};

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

const CLOSED: Record<string, string> = {
  en: 'Closed',
  cs: 'Zavřeno',
  sk: 'Zatvorené',
  de: 'Geschlossen',
  fr: 'Fermé',
  es: 'Cerrado',
  it: 'Chiuso',
  pl: 'Zamknięte',
  ru: 'Закрыто',
  uk: 'Зачинено',
};

const span = (list: [number, number][]) =>
  list.map(([a, b]) => `${clockText(a)}–${clockText(b)}`).join(', ');

/** "Mon–Fri 09:00–18:00, Sat 10:00–14:00" in the page's language, or the hours of one day. */
export function formatHours(fact: Fact, lang: string, day?: string): string {
  const week = fact.hours ?? {};
  if (day && (WEEKDAYS as readonly string[]).includes(day)) {
    const list = week[day as Weekday];
    return list ? span(list) : (CLOSED[lang.slice(0, 2)] ?? '—');
  }
  const names = new Intl.DateTimeFormat(safeLocale(lang), { weekday: 'short', timeZone: 'UTC' });
  // 2024-01-01 was a Monday.
  const name = (i: number) => names.format(new Date(Date.UTC(2024, 0, 1 + i))).replace(/\.$/, '');
  const out: string[] = [];
  let from = 0;
  for (let i = 1; i <= WEEKDAYS.length; i++) {
    const here = span(week[WEEKDAYS[from]!] ?? []);
    if (i < WEEKDAYS.length && span(week[WEEKDAYS[i]!] ?? []) === here) continue;
    if (here) out.push(`${i - 1 > from ? `${name(from)}–${name(i - 1)}` : name(from)} ${here}`);
    from = i;
  }
  return out.join(', ');
}

export const textIn = (fact: Fact, lang: string): string =>
  fact.i18n?.[lang] ?? fact.i18n?.[lang.slice(0, 2)] ?? fact.value;

export const elementText = (src: string, el: Element): string =>
  decodeEntities(
    textNodes(el)
      .map((t) => src.slice(t.start, t.end))
      .join(''),
  );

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
  const value =
    fact.type === 'hours'
      ? formatHours(fact, lang, day)
      : fact.type === 'phone' || fact.type === 'email'
        ? fact.value
        : textIn(fact, lang);
  // "+420 123 456 789" written the author's way, or "Call us" on a phone link, stays.
  if (fact.type === 'phone') {
    if (!/\d{3}/.test(full.replace(/[\s()\-./]/g, ''))) return out;
    if (digitsOf(full) === digitsOf(value)) return out;
  }
  if (fact.type === 'email' && !full.includes('@')) return out;
  if (full.replace(/\s+/g, ' ').trim() === value) return out;
  const marker = fact.type === 'phone' ? /\d/ : fact.type === 'email' ? /@/ : null;
  const node = worded.length === 1 ? worded[0] : marker && worded.find((t) => marker.test(read(t)));
  return [...out, ...(node ? inNode(node, value) : all(value))];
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

/** True when a page has anything Canon would touch. */
export const hasBindings = (html: string) => html.includes('data-fact');

/** The page as visitors see it: current values in, ended facts and their blocks out. */
export function fillFacts(html: string, doc: CanonDoc, opts: FillOptions): string {
  if (!hasBindings(html)) return html;
  const root = parseHtml(html);
  const lang = pageLang(root, doc.lang ?? '');
  const facts = new Map(doc.facts.map((f) => [f.id, f]));
  const changes: Splice[] = [];
  walk(root, (el) => {
    const id = attrOf(el, 'data-fact');
    const shown = attrOf(el, 'data-fact-show');
    const gate = facts.get(shown ?? id ?? '');
    if (gate && !isCurrent(gate, doc.timezone, opts.now) && !opts.keepExpired) {
      changes.push({ start: el.start, end: el.end, text: '' });
      return false;
    }
    if (id === undefined) return true;
    const fact = facts.get(id);
    if (!fact || !el.closed || el.openEnd === el.end) return true;
    if (!isCurrent(fact, doc.timezone, opts.now) || untranslated(fact, doc, lang)) return true;
    changes.push(...fill(html, el, fact, lang, opts.keepShape));
    return false;
  });
  return splice(html, changes);
}
