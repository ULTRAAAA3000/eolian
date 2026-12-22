/**
 * The owner's rules at publish time. Deterministic, no network, no AI. Only exact rules block
 * (a banned phrase, a required fact, a bound place that says something else); everything that
 * would be a guess is a warning.
 */
import type { Finding } from '../checks';
import { attrOf, decodeEntities, isElement, parseHtml, type Element } from '../html';
import { CoreError } from '../errors';
import {
  currentFacts,
  factText,
  isCurrent,
  parseAmount,
  samePhone,
  untranslated,
  type CanonDoc,
  type Fact,
  type Proposal,
  type Rule,
} from './doc';
import {
  agrees,
  bindings,
  canHold,
  elementText,
  fillFacts,
  formatHours,
  normalize,
  NUMBER,
  pageLang,
  textIn,
  valueIn,
} from './render';

export interface CanonView {
  doc: CanonDoc;
  /** Values a fact had before: a page written then is out of date, not wrong. */
  past: Map<string, Fact[]>;
  proposed: Proposal | null;
  rev: number;
  now: number;
  /**
   * The owner is publishing. Visitors get the fact whatever the page says, so a bound place that
   * says something else is told, not refused: the owner may have no agent at hand to rewrite it.
   */
  owner?: boolean;
}

export interface CanonInput {
  pages: { path: string; html: string }[];
  /** Other public words: collection items, site.json, text files. */
  texts: { path: string; text: string }[];
}

const INLINE = new Set(
  'a abbr b bdi bdo cite code data del dfn em font i ins kbd mark q s samp small span strong sub sup time tspan u var wbr'.split(
    ' ',
  ),
);
const HIDDEN = new Set(['script', 'style', 'template']);
const SPOKEN_ATTRS = ['alt', 'title', 'aria-label', 'aria-description', 'placeholder', 'label'];

/** A template with a shadow root is drawn right away; any other waits for a script. */
const isHidden = (el: Element) => HIDDEN.has(el.name) && attrOf(el, 'shadowrootmode') === undefined;

const FILE_REF = /^(?:[a-z]+:)?[\w./%-]+\.[a-z0-9]{2,5}$/i;

/** The words in a JSON value, without ids and file names: nobody reads those. */
export function jsonWords(value: unknown): string {
  const out: string[] = [];
  const visit = (v: unknown, key = '') => {
    if (typeof v === 'string') {
      if (key !== 'id' && key !== 'slug' && !FILE_REF.test(v)) out.push(visibleWords(v));
    } else if (typeof v === 'number') out.push(String(v));
    else if (Array.isArray(v)) for (const x of v) visit(x, key);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) visit(x, k);
  };
  visit(value);
  // Two values next to each other are not one phrase.
  return out.join(' | ');
}

/**
 * Everything a visitor or a search result shows. Inline tags do not split words.
 * `bodyOnly` leaves out what is not seen on the page itself: the head, attributes, noscript.
 */
export function visibleWords(html: string, bodyOnly = false): string {
  let out = '';
  const visit = (el: Element) => {
    for (const c of el.children) {
      if (!isElement(c)) {
        out += decodeEntities(html.slice(c.start, c.end));
        continue;
      }
      const attribute = (name: string) => decodeEntities(attrOf(c, name) ?? '');
      if (bodyOnly) {
        if (c.name === 'head' || c.name === 'title' || c.name === 'noscript') continue;
      } else {
        for (const name of SPOKEN_ATTRS) {
          const v = attribute(name);
          if (v) out += ` ${v} `;
        }
        if (c.name === 'meta') {
          const kind = (attrOf(c, 'name') ?? attrOf(c, 'property') ?? '').toLowerCase();
          if (/description|title|site_name|image:alt/.test(kind))
            out += ` ${attribute('content')} `;
        }
        if (c.name === 'script' && /ld\+json/i.test(attribute('type'))) {
          try {
            out += ` ${jsonWords(JSON.parse(html.slice(c.openEnd, c.closeStart)))} `;
          } catch {
            // Search engines cannot read it either.
          }
        }
        if (c.name === 'iframe') out += ` ${visibleWords(attribute('srcdoc'))} `;
      }
      if (c.name === 'input' && !/^(hidden|checkbox|radio)$/i.test(attribute('type')))
        out += ` ${attribute('value')} `;
      if (isHidden(c)) continue;
      const block = !INLINE.has(c.name);
      if (block) out += ' ';
      visit(c);
      if (block) out += ' ';
    }
  };
  visit(parseHtml(html));
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole words only; "guarant*" also matches "guaranteed". */
export function phraseRe(phrase: string): RegExp {
  const open = phrase.endsWith('*');
  const body = escapeRe(normalize(phrase.replace(/\*+$/, '')));
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}${open ? '' : '(?![\\p{L}\\p{N}])'}`, 'u');
}

/** The first phrase the owner's rules forbid in `words`. */
export function bannedPhrase(rules: Rule[], words: string): { rule: Rule; phrase: string } | null {
  const text = normalize(words);
  for (const rule of rules) {
    if (rule.kind !== 'ban') continue;
    const phrase = rule.phrases.find((p) => phraseRe(p).test(text));
    if (phrase) return { rule, phrase };
  }
  return null;
}

/**
 * Facts go live without a publish, so they obey the rules on their own: a fact never says a
 * banned phrase, and a required fact cannot be taken away from under its rule. Only what is
 * being changed is looked at.
 */
export function assertConsistent(doc: CanonDoc, changed: Proposal): void {
  const facts = new Map(doc.facts.map((f) => [f.id, f]));
  for (const f of doc.facts) {
    const rules = Object.hasOwn(changed.facts, f.id)
      ? doc.rules
      : doc.rules.filter((r) => Object.hasOwn(changed.rules, r.id));
    const words = [f.label, factText(f), ...Object.values(f.i18n ?? {})].join(' | ');
    const hit = bannedPhrase(rules, words);
    if (hit)
      throw new CoreError(
        'invalid',
        `The fact "${f.label}" says "${hit.phrase}", which the rule "${hit.rule.words}" forbids. Change one of them first.`,
      );
  }
  for (const r of doc.rules) {
    if (r.kind !== 'require' || !r.fact || facts.has(r.fact)) continue;
    if (Object.hasOwn(changed.rules, r.id))
      throw new CoreError(
        'invalid',
        `The rule "${r.words}" needs the fact "${r.fact}", which is not confirmed. Confirm both together.`,
      );
    if (Object.hasOwn(changed.facts, r.fact))
      throw new CoreError(
        'invalid',
        `The rule "${r.words}" requires this fact. Remove the rule first.`,
      );
  }
}

const MONEY =
  /(?:(?:€|\$|£)\s?\d[\d\s.,']*\d|(?:€|\$|£)\s?\d|\d[\d\s.,']*(?:€|\$|£|Kč|CZK|EUR|USD|GBP|PLN|zł|₽|руб|CHF))/g;
const LOCAL_PHONE = /\+?\d[\d\s()\-./]{4,}\d/g;
const PHONE = /\+\d[\d\s()\-.]{6,}\d/g;

/** True when a visitor of the page can see the fact. `html` has its facts filled in. */
function showsFact(html: string, fact: Fact, lang: string): boolean {
  let found = false;
  const visit = (el: Element) => {
    for (const c of el.children) {
      if (found || !isElement(c) || isHidden(c) || c.name === 'noscript') continue;
      const href = c.name === 'a' ? decodeEntities(attrOf(c, 'href') ?? '') : '';
      if (fact.type === 'phone' && /^tel:/i.test(href)) found = samePhone(href, fact.value);
      if (fact.type === 'email' && /^mailto:/i.test(href))
        found = href.slice(7).split('?')[0]!.trim().toLowerCase() === fact.value.toLowerCase();
      if (attrOf(c, 'data-fact') === fact.id) {
        const text = elementText(html, c);
        const value = valueIn(fact, text);
        // Hours, and a text in a language the fact has no words for, are only seen to be there.
        if (fact.type === 'price') found ||= value !== null && agrees(fact, value);
        else if (fact.type === 'phone' || fact.type === 'email')
          found ||= value !== null && agrees(fact, value);
        else found ||= text.trim() !== '';
      }
      visit(c);
    }
  };
  visit(parseHtml(html));
  // An unmarked number could be the price of anything.
  if (found || fact.type === 'price') return found;
  const words = visibleWords(html, true);
  if (fact.type === 'phone')
    return (words.match(LOCAL_PHONE) ?? []).some((n) => samePhone(n, fact.value));
  const value = fact.type === 'hours' ? formatHours(fact, lang) : textIn(fact, lang);
  return normalize(words).includes(normalize(value));
}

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
  const removed = new Map((doc.removed ?? []).map((r) => [r.fact.id, r.fact]));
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
    for (const page of rule.pages.filter((p) => !filled.some((f) => f.path === p)).slice(0, 5)) {
      out.push({
        code: 'C-019',
        level: 'block',
        path: page,
        message: `The page is gone, and the owner requires something on it: ${rule.words}`,
        fix: 'Keep the page under this name. Only the owner can change the rule.',
      });
    }
    const targets = filled.filter((p) =>
      rule.pages.length
        ? rule.pages.includes(p.path)
        : // A file without a single tag proves a domain to a search engine; it is not a page.
          p.path !== '404.html' && parseHtml(p.filled).children.some(isElement),
    );
    const missing = targets.filter((p) =>
      rule.text
        ? !phraseRe(rule.text).test(normalize(visibleWords(p.filled, true)))
        : !showsFact(p.filled, fact!, pageLang(parseHtml(p.html), doc.lang ?? '')),
    );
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
        const waiting = Object.hasOwn(view.proposed?.facts ?? {}, id);
        const gone = removed.get(id);
        note({
          code: 'C-021',
          level: 'warn',
          path: p.path,
          message: waiting
            ? `The fact "${id}" is waiting for the owner to confirm it.`
            : gone && !isCurrent(gone, doc.timezone, now)
              ? `The fact "${id}" ended and was removed, so visitors do not see this place.`
              : `There is no fact "${id}".`,
          fix: waiting
            ? undefined
            : gone
              ? 'Remove data-fact and write what is true now.'
              : 'Propose it with canon_propose, or remove data-fact.',
        });
        continue;
      }
      if (!canHold(el)) {
        note({
          code: 'C-021',
          level: 'warn',
          path: p.path,
          message: `${fact.label} cannot be kept current in this <${el.name}>.`,
          fix: 'Put data-fact on an element with an end tag, such as <span>...</span>.',
        });
        continue;
      }
      if (untranslated(fact, doc, lang)) continue;
      const written = valueIn(fact, elementText(p.html, el));
      if (written === null || agrees(fact, written)) continue;
      const shown = fact.type === 'price' ? factText(fact) : textIn(fact, lang);
      const text = elementText(p.html, el).replace(/\s+/g, ' ').trim().slice(0, 80);
      const old = (view.past.get(id) ?? []).some((v) => v.type === fact.type && agrees(v, written));
      note({
        code: old ? 'C-021' : 'C-020',
        level: old || view.owner ? 'warn' : 'block',
        path: p.path,
        message: old
          ? `"${text}" is an earlier value of ${fact.label}; visitors see ${shown}.`
          : `The page says "${text}", but the fact ${fact.label} is ${shown}, and visitors see that.`,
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
      note({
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
