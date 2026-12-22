/**
 * The owner's rules at publish time. Deterministic, no network, no AI. Only exact rules block
 * (a banned phrase, a required fact, a bound place that says something else); everything that
 * would be a guess is a warning.
 */
import type { Finding } from '../checks';
import { attrOf, decodeEntities, isElement, parseHtml, type Element } from '../html';
import {
  currentFacts,
  digitsOf,
  isCurrent,
  parseAmount,
  type CanonDoc,
  type Fact,
  type Proposal,
  untranslated,
} from './doc';
import { bindings, elementText, fillFacts, NUMBER, pageLang, textIn, formatHours } from './render';

export interface CanonView {
  doc: CanonDoc;
  /** Values a fact had before: a page written then is out of date, not wrong. */
  past: Map<string, Fact[]>;
  proposed: Proposal | null;
  rev: number;
  now: number;
}

export interface CanonInput {
  pages: { path: string; html: string }[];
  /** Other public words: collection items, site.json, text files. */
  texts: { path: string; text: string }[];
}

const INLINE = new Set(
  'a abbr b bdi bdo cite code data del dfn em font i ins kbd mark q s samp small span strong sub sup time u var wbr'.split(
    ' ',
  ),
);
const HIDDEN = new Set(['script', 'style', 'template']);
const SPOKEN_ATTRS = ['alt', 'title', 'aria-label', 'placeholder'];

/** Everything a visitor or a search result shows. Inline tags do not split words. */
export function visibleWords(html: string): string {
  let out = '';
  const visit = (el: Element) => {
    for (const c of el.children) {
      if (!isElement(c)) {
        out += decodeEntities(html.slice(c.start, c.end));
        continue;
      }
      for (const name of SPOKEN_ATTRS) {
        const v = attrOf(c, name);
        if (v) out += ` ${decodeEntities(v)} `;
      }
      if (c.name === 'meta') {
        const kind = (attrOf(c, 'name') ?? attrOf(c, 'property') ?? '').toLowerCase();
        if (/description|title/.test(kind))
          out += ` ${decodeEntities(attrOf(c, 'content') ?? '')} `;
      }
      if (c.name === 'input' && /^(submit|button)$/i.test(attrOf(c, 'type') ?? ''))
        out += ` ${decodeEntities(attrOf(c, 'value') ?? '')} `;
      if (HIDDEN.has(c.name)) continue;
      const block = !INLINE.has(c.name);
      if (block) out += ' ';
      visit(c);
      if (block) out += ' ';
    }
  };
  visit(parseHtml(html));
  return out;
}

export const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole words only; "guarant*" also matches "guaranteed". */
export function phraseRe(phrase: string): RegExp {
  const open = phrase.endsWith('*');
  const body = escapeRe(normalize(phrase.replace(/\*+$/, '')));
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}${open ? '' : '(?![\\p{L}\\p{N}])'}`, 'u');
}

const samePhone = (a: string, b: string) => {
  const x = digitsOf(a);
  const y = digitsOf(b);
  return x.slice(-9) === y.slice(-9);
};

/** What a bound place says, in a form two values can be compared in. */
function says(fact: Fact, text: string): string | null {
  const words = text.replace(/\s+/g, ' ').trim();
  if (!words) return null;
  if (fact.type === 'price') {
    const n = NUMBER.exec(words)?.[0];
    return n ? String(parseAmount(n)) : null;
  }
  if (fact.type === 'phone') {
    const d = digitsOf(words);
    return d.length >= 5 ? d.slice(-9) : null;
  }
  if (fact.type === 'email') return words.includes('@') ? words.toLowerCase() : null;
  // Opening hours are written in too many ways to compare; the current ones are shown anyway.
  if (fact.type === 'hours') return null;
  return normalize(words);
}

function allowedValues(fact: Fact, lang: string): string[] {
  const list = [fact.value, ...Object.values(fact.i18n ?? {}), textIn(fact, lang)];
  return list.map((v) => says(fact, v)).filter((v): v is string => v !== null);
}

const MONEY =
  /(?:(?:€|\$|£)\s?\d[\d\s.,']*\d|(?:€|\$|£)\s?\d|\d[\d\s.,']*(?:€|\$|£|Kč|CZK|EUR|USD|GBP|PLN|zł|₽|руб|CHF))/g;
const PHONE = /\+\d[\d\s()\-.]{6,}\d/g;

/** Words outside bound places: what a price or number there says, nobody keeps up to date. */
function unbound(html: string): string {
  const root = parseHtml(html);
  let out = html;
  for (const { el } of [...bindings(root)].reverse()) {
    out = out.slice(0, el.start) + ' ' + out.slice(el.end);
  }
  return out;
}

export function canonFindings(input: CanonInput, view: CanonView): Finding[] {
  const { doc, now } = view;
  const out: Finding[] = [];
  const facts = new Map(doc.facts.map((f) => [f.id, f]));
  const live = currentFacts(doc, now);
  const filled = input.pages.map((p) => {
    const html = fillFacts(p.html, doc, { now });
    return { ...p, filled: html, words: normalize(visibleWords(html)) };
  });

  // Banned phrases, in what is shown.
  const places = [
    ...filled.map((p) => ({ path: p.path, words: p.words })),
    ...input.texts.map((t) => ({ path: t.path, words: normalize(t.text) })),
  ];
  for (const rule of doc.rules) {
    if (rule.kind !== 'ban') continue;
    for (const phrase of rule.phrases) {
      const re = phraseRe(phrase);
      for (const place of places.filter((p) => re.test(p.words)).slice(0, 5)) {
        out.push({
          code: 'C-018',
          level: 'block',
          path: place.path,
          message: `Says "${re.exec(place.words)![0]}", which the owner's rule forbids: ${rule.words}`,
          fix: 'Remove or reword it. Only the owner can change the rule.',
        });
      }
    }
  }

  // Required facts and phrases.
  for (const rule of doc.rules) {
    if (rule.kind !== 'require') continue;
    const fact = rule.fact ? facts.get(rule.fact) : undefined;
    // A fact that is gone or over cannot be required.
    if (rule.fact && (!fact || !isCurrent(fact, doc.timezone, now))) continue;
    const targets = filled.filter((p) =>
      rule.pages.length ? rule.pages.includes(p.path) : p.path !== '404.html',
    );
    const missing = targets.filter((p) => {
      if (rule.text) return !phraseRe(rule.text).test(p.words);
      if (bindings(parseHtml(p.html)).some((b) => b.id === rule.fact)) return false;
      if (fact!.type === 'phone') {
        const links = [...p.filled.matchAll(/href\s*=\s*["']tel:([^"']+)/gi)].map((m) => m[1]!);
        const shown = p.words.match(PHONE) ?? [];
        return ![...links, ...shown].some((n) => samePhone(n, fact!.value));
      }
      if (fact!.type === 'price') return true;
      const lang = pageLang(parseHtml(p.html), doc.lang ?? '');
      const value = fact!.type === 'hours' ? formatHours(fact!, lang) : textIn(fact!, lang);
      return !p.words.includes(normalize(value));
    });
    for (const p of missing.slice(0, 5)) {
      out.push({
        code: 'C-019',
        level: 'block',
        path: p.path,
        message: `Missing ${fact ? fact.label : `"${rule.text}"`}, which the owner requires: ${rule.words}`,
        fix: fact
          ? `Add it, bound to the fact: data-fact="${fact.id}".`
          : 'Add it to the page. Only the owner can change the rule.',
      });
    }
  }

  // Bound places must say what the fact says.
  const reported = new Set<string>();
  const note = (f: Finding) => {
    const key = `${f.code}|${f.message}`;
    if (!reported.has(key)) out.push(f);
    reported.add(key);
  };
  for (const p of input.pages) {
    const root = parseHtml(p.html);
    const lang = pageLang(root, doc.lang ?? '');
    for (const { el, id } of bindings(root)) {
      const fact = facts.get(id);
      if (!fact) {
        const waiting = view.proposed?.facts[id];
        note({
          code: 'C-021',
          level: 'warn',
          path: p.path,
          message: waiting
            ? `The fact "${id}" is waiting for the owner to confirm it.`
            : `There is no fact "${id}".`,
          fix: waiting ? undefined : 'Propose it with canon_propose, or remove data-fact.',
        });
        continue;
      }
      if (untranslated(fact, doc, lang)) continue;
      const written = says(fact, elementText(p.html, el));
      if (written === null || allowedValues(fact, lang).includes(written)) continue;
      const shown = fact.type === 'price' ? `${fact.value} ${fact.currency}` : textIn(fact, lang);
      const text = elementText(p.html, el).replace(/\s+/g, ' ').trim().slice(0, 80);
      const old = (view.past.get(id) ?? []).some((v) => says(v, v.value) === written);
      note({
        code: old ? 'C-021' : 'C-020',
        level: old ? 'warn' : 'block',
        path: p.path,
        message: old
          ? `"${text}" is an earlier value of ${fact.label}; visitors see ${shown}.`
          : `The page says "${text}", but the fact ${fact.label} is ${shown}.`,
        fix: old
          ? `Write ${shown} here.`
          : `Write ${shown}, or propose the new value with canon_propose for the owner to confirm.`,
      });
    }
  }

  // Numbers that are not bound to any fact.
  const phones = live.filter((f) => f.type === 'phone');
  const emails = live.filter((f) => f.type === 'email').map((f) => f.value.toLowerCase());
  const prices = live.filter((f) => f.type === 'price').map((f) => Number(f.value));
  for (const p of input.pages) {
    const rest = unbound(p.html);
    const words = visibleWords(rest);
    const warn = (message: string) =>
      out.push({
        code: 'C-022',
        level: 'warn',
        path: p.path,
        message,
        fix: 'Check it with the owner; bind it to a fact with data-fact.',
      });
    const otherPhone = [
      ...[...p.html.matchAll(/href\s*=\s*["']tel:([^"']+)/gi)].map((m) => m[1]!),
      ...[...p.html.matchAll(/"telephone"\s*:\s*"([^"]+)"/g)].map((m) => m[1]!),
      ...(words.match(PHONE) ?? []),
    ].find((n) => phones.length && !phones.some((f) => samePhone(n, f.value)));
    if (otherPhone) warn(`Another phone number is on the page: ${otherPhone.trim()}.`);
    const otherEmail = [...p.html.matchAll(/href\s*=\s*["']mailto:([^"'?]+)/gi)]
      .map((m) => m[1]!.toLowerCase())
      .find((e) => emails.length && !emails.includes(e));
    if (otherEmail) warn(`Another email address is on the page: ${otherEmail}.`);
    const otherPrices = prices.length
      ? (words.match(MONEY) ?? []).filter((m) => {
          const n = NUMBER.exec(m)?.[0];
          return n !== undefined && !prices.includes(parseAmount(n)!);
        })
      : [];
    if (otherPrices.length)
      warn(`Prices that no fact covers: ${[...new Set(otherPrices)].slice(0, 3).join(', ')}.`);
  }
  return [...out.filter((f) => f.level === 'block'), ...out.filter((f) => f.level === 'warn')];
}
