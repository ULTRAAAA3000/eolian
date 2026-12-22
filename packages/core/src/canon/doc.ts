/**
 * Canon: the business facts of a site (prices, hours, contacts, terms) and the owner's rules.
 * One document per site, kept in the database and never in the site's files: an agent can write
 * any file, but it can only *propose* a change here. A person confirms it.
 */
import { parseHours } from '../booking/config';
import { formatHours } from './hours';
import { isTimeZone, WEEKDAYS, zonedToUtc, addDays, type Weekday } from '../booking/time';
import { CoreError } from '../errors';
import { transliterate } from '../translit';

export const FACT_TYPES = ['price', 'hours', 'phone', 'email', 'address', 'text'] as const;
export type FactType = (typeof FACT_TYPES)[number];

export type Week = Partial<Record<Weekday, [number, number][]>>;

export interface Fact {
  /** Lasting name used on pages: data-fact="price.haircut". */
  id: string;
  type: FactType;
  /** What the owner reads on the card. */
  label: string;
  /** The value as written; a price is a plain number; empty for hours. */
  value: string;
  /** ISO code, prices only. */
  currency?: string;
  /** Opening hours only, minutes after midnight. */
  hours?: Week;
  /** The same text in other languages (address and text facts). */
  i18n?: Record<string, string>;
  /** Last day the fact holds (YYYY-MM-DD). Afterwards it disappears from the pages. */
  until?: string;
}

export type Rule = {
  id: string;
  /** The rule in the owner's own words. */
  words: string;
} & (
  | {
      /** A fact or a phrase must be on the pages. */
      kind: 'require';
      fact?: string;
      text?: string;
      /** Page files; empty means every page. */
      pages: string[];
    }
  /** Phrases that must not appear. A trailing * matches any ending. */
  | { kind: 'ban'; phrases: string[] }
  /** Something only a reader can judge: agents see it, nothing checks it. */
  | { kind: 'note' }
);

export interface CanonDoc {
  /** For the day a fact ends. */
  timezone: string;
  /** The site's main language: texts and addresses are written in it. */
  lang?: string;
  facts: Fact[];
  rules: Rule[];
  /** Facts the owner removed: places still bound to them must not fall back to an older value. */
  removed?: RemovedFact[];
}

export interface RemovedFact {
  /** As it was when it was removed. */
  fact: Fact;
  /** Values it had before that, newest first. */
  old: Fact[];
}

/** What an agent asked for and nobody confirmed yet. null removes. */
export interface Proposal {
  facts: Record<string, Fact | null>;
  rules: Record<string, Rule | null>;
  timezone?: string;
}

const EMAIL = /^[^@\s<>,;"'()\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/i;

export const CANON_LIMITS = {
  facts: 200,
  rules: 50,
  phrases: 50,
  phrase: 100,
  text: 500,
  label: 80,
  removed: 200,
  removedValues: 10,
} as const;

export const emptyCanon = (): CanonDoc => ({ timezone: 'UTC', facts: [], rules: [] });

export const FACT_ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
export const isFactId = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 60 && FACT_ID.test(v);

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

function clean(value: unknown, what: string, max: number, optional = false): string {
  const s = String(value ?? '')
    .replace(/[\p{Cc}<>]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s && !optional) throw new CoreError('invalid', `${what} is missing.`);
  if (s.length > max) throw new CoreError('invalid', `${what} is longer than ${max} characters.`);
  return s;
}

/** "1 200,50" and "1,200.50" both read as 1200.5; null when it is not a price. */
export function parseAmount(input: string): number | null {
  const s = input.replace(/[\s\u00a0\u202f']/g, '');
  if (!/^\d+(?:[.,]\d+)*$/.test(s)) return null;
  const decimal = /[.,](\d{1,2})$/.exec(s);
  const whole = (decimal ? s.slice(0, decimal.index) : s).replace(/[.,]/g, '');
  const n = Number(decimal ? `${whole}.${decimal[1]}` : whole);
  return Number.isFinite(n) && n < 1e9 ? n : null;
}

export const digitsOf = (s: string) => s.replace(/\D/g, '');

/** The same number written nationally or with its country code, "(0)" included. */
export function samePhone(a: string, b: string): boolean {
  const read = (s: string) => digitsOf(s.replace(/\(0\)/g, '')).replace(/^0+/, '');
  const [short, long] = [read(a), read(b)].sort((x, y) => x.length - y.length) as [string, string];
  return short === long || (short.length >= 7 && long.endsWith(short));
}

const isDay = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && addDays(s, 0) === s;

export function parseFact(input: unknown): Fact {
  const f = record(input);
  const id = String(f.id ?? '')
    .trim()
    .toLowerCase();
  if (!isFactId(id))
    throw new CoreError(
      'invalid',
      `"${id}" is not a fact id. Use small letters and dots, like price.haircut or phone.`,
    );
  const type = FACT_TYPES.find((t) => t === f.type);
  if (!type)
    throw new CoreError('invalid', `${id}: "type" must be one of ${FACT_TYPES.join(', ')}.`);
  const label = clean(f.label || id, `${id}: label`, CANON_LIMITS.label);
  const fact: Fact = { id, type, label, value: '' };
  const until = String(f.until ?? '').trim();
  if (until) {
    if (!isDay(until)) throw new CoreError('invalid', `${id}: "until" must be a date YYYY-MM-DD.`);
    fact.until = until;
  }
  if (type === 'hours') {
    const raw = record(f.hours);
    const week: Week = {};
    for (const day of WEEKDAYS) {
      const list = parseHours(raw[day], `${label}, ${day}`);
      if (list.length) week[day] = list;
    }
    if (!Object.keys(week).length)
      throw new CoreError('invalid', `${id}: give hours for at least one day.`);
    fact.hours = week;
    return fact;
  }
  const value = clean(f.value, `${id}: value`, CANON_LIMITS.text);
  if (type === 'price') {
    const amount = parseAmount(value);
    if (amount === null)
      throw new CoreError('invalid', `${id}: a price is a number such as 450 or 24.90.`);
    fact.value = String(amount);
    fact.currency = String(f.currency ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z]{3}$/.test(fact.currency))
      throw new CoreError('invalid', `${id}: give the currency as a code such as CZK or EUR.`);
    return fact;
  }
  if (type === 'phone') {
    if (!/^\+?[0-9 ()\-./\u00a0]{3,30}$/.test(value) || digitsOf(value).length < 5)
      throw new CoreError('invalid', `${id}: that does not look like a phone number.`);
  }
  if (type === 'email' && !EMAIL.test(value))
    throw new CoreError('invalid', `${id}: that does not look like an email address.`);
  fact.value = value;
  if (type === 'address' || type === 'text') {
    const i18n = Object.entries(record(f.i18n))
      .filter(([lang]) => /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(lang))
      .slice(0, 10)
      .map(([lang, v]) => [lang, clean(v, `${id}: ${lang}`, CANON_LIMITS.text, true)] as const)
      .filter(([, v]) => v);
    if (i18n.length) fact.i18n = Object.fromEntries(i18n);
  }
  return fact;
}

export function parseRule(input: unknown, fallbackId: string): Rule {
  const r = record(input);
  const id = String(r.id ?? '').trim() || fallbackId;
  if (!isFactId(id)) throw new CoreError('invalid', `"${id}" is not a rule id.`);
  if (r.kind === 'ban') {
    const list = Array.isArray(r.phrases) ? r.phrases : [];
    const phrases = [
      ...new Set(
        list
          .map((p) => clean(p, 'A banned phrase', CANON_LIMITS.phrase, true))
          .filter((p) => p.replace(/\*+$/, '').trim().length >= 2),
      ),
    ];
    if (!phrases.length || list.length > CANON_LIMITS.phrases)
      throw new CoreError('invalid', `${id}: give 1 to ${CANON_LIMITS.phrases} phrases to ban.`);
    const words = clean(r.words || phrases.join(', '), id, 200);
    return { id, kind: 'ban', words, phrases };
  }
  if (r.kind === 'require') {
    const fact = String(r.fact ?? '').trim() || undefined;
    const text = clean(r.text, `${id}: text`, CANON_LIMITS.phrase, true) || undefined;
    if (!fact === !text)
      throw new CoreError('invalid', `${id}: a required rule needs either "fact" or "text".`);
    if (fact && !isFactId(fact)) throw new CoreError('invalid', `${id}: unknown fact id.`);
    const pages = (Array.isArray(r.pages) ? r.pages : []).map((p) =>
      String(p).trim().replace(/^\/+/, ''),
    );
    const odd = pages.find((p) => !/^[^\s]{1,200}\.html?$/i.test(p));
    if (odd !== undefined || pages.length > 50)
      throw new CoreError('invalid', `${id}: "pages" takes up to 50 page files such as menu.html.`);
    const words = clean(
      r.words || `${fact ?? `"${text}"`} on ${pages.length ? pages.join(', ') : 'every page'}`,
      id,
      200,
    );
    return { id, kind: 'require', words, pages, ...(fact ? { fact } : { text }) };
  }
  if (r.kind === 'note') return { id, kind: 'note', words: clean(r.words, id, 200) };
  throw new CoreError('invalid', `${id}: "kind" must be require, ban or note.`);
}

/** Exactly what gets checked, for the person who confirms a rule. */
export function describeRule(rule: Rule, facts: Fact[] = []): string {
  if (rule.kind === 'ban')
    return `Publishing stops if a page says ${rule.phrases.map((p) => `"${p}"`).join(', ')}.`;
  if (rule.kind === 'require') {
    const what = rule.fact
      ? `the fact "${facts.find((f) => f.id === rule.fact)?.label ?? rule.fact}"`
      : `"${rule.text}"`;
    const where = rule.pages.length ? rule.pages.join(', ') : 'every page';
    return `Publishing stops if ${what} is missing on ${where}.`;
  }
  return 'Not checked automatically. Agents read it and are asked to follow it.';
}

/** "24.9" is kept as a number and written as 24.90. */
const priceText = (fact: Fact) =>
  Number.isInteger(Number(fact.value)) ? fact.value : Number(fact.value).toFixed(2);

export function factText(fact: Fact): string {
  if (fact.type === 'price') return `${priceText(fact)} ${fact.currency}`;
  return fact.type === 'hours' ? formatHours(fact, 'en') : fact.value;
}

/** The moment a fact stops holding: the end of its last day where the business is. */
export function endsAt(fact: Fact, timezone: string): number | null {
  if (!fact.until) return null;
  const zone = isTimeZone(timezone) ? timezone : 'UTC';
  const next = addDays(fact.until, 1);
  return zonedToUtc(next, 0, zone) ?? Date.parse(`${next}T00:00:00Z`);
}

export function isCurrent(fact: Fact, timezone: string, now: number): boolean {
  const end = endsAt(fact, timezone);
  return end === null || now < end;
}

/**
 * True on a page in another language for which the fact has no words of its own: what is written
 * there is a translation, neither wrong nor to be replaced.
 */
export function untranslated(fact: Fact, doc: CanonDoc, lang: string): boolean {
  if (fact.type !== 'text' && fact.type !== 'address') return false;
  const primary = lang.slice(0, 2);
  if (primary === (doc.lang || 'en').slice(0, 2)) return false;
  return !fact.i18n?.[lang] && !fact.i18n?.[primary];
}

export const currentFacts = (doc: CanonDoc, now: number) =>
  doc.facts.filter((f) => isCurrent(f, doc.timezone, now));

/** True when accepting this takes away something the owner asked for. */
export function weakens(before: Rule | undefined, after: Rule | null): boolean {
  if (!before) return false;
  if (!after || after.kind !== before.kind) return true;
  if (before.kind === 'note') return before.words !== after.words;
  if (before.kind === 'ban' && after.kind === 'ban')
    return before.phrases.some((p) => !after.phrases.includes(p));
  if (before.kind === 'require' && after.kind === 'require') {
    if (before.fact !== after.fact || before.text !== after.text) return true;
    if (!after.pages.length) return false;
    return !before.pages.length || before.pages.some((p) => !after.pages.includes(p));
  }
  return false;
}

/** A free rule id: r1, r2, ... */
export function nextRuleId(taken: Iterable<string>): string {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`r${n}`)) n++;
  return `r${n}`;
}

/** An id for a fact the owner adds by hand, from its label. */
export function factIdFrom(type: FactType, label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const slug = transliterate(label).slice(0, 40).replace(/-+$/, '');
  // The first phone, email, address or hours is the business's own: agents know it by that name.
  const contact = type !== 'price' && type !== 'text' && !used.has(type);
  const base = !contact && slug && slug !== type ? `${type}.${slug}` : type;
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}
