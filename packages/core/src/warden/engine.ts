import { detectFeatures } from '../legal/detect';
import { scanPage } from './scan';
import { RULES, type Context, type Rule, type SiteSignals } from './rules';
import { LAYERS, type Answer, type Item, type Layer, type Passport, type Report } from './types';

/** After this many days without a new check of its sources a requirement is only a hint. */
export const STALE_DAYS = 122;

const EU_COUNTRIES = new Set(
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' '),
);

/** The layer of the country a business is registered in, if Warden has one. */
export const layerOf = (country: string): Layer | null =>
  EU_COUNTRIES.has(country) ? 'EU' : country === 'GB' ? 'UK' : country === 'US' ? 'US' : null;

export function activeLayers(p: Passport | null): Set<Layer> {
  const on = new Set<Layer>(['WORLD']);
  if (!p) return on;
  for (const m of p.markets) if (m !== 'OTHER') on.add(m);
  const own = layerOf(p.base);
  if (own) on.add(own);
  return on;
}

export interface SiteInput {
  pages: { path: string; html: string }[];
  styles: string[];
  headScripts: { extensionId: string }[];
  legal: SiteSignals['legal'];
}

export function siteSignals(input: SiteInput): SiteSignals {
  const pages: SiteSignals['pages'] = [];
  const unread: string[] = [];
  const read: string[] = [];
  for (const p of input.pages) {
    try {
      pages.push(scanPage(p.path, p.html));
      read.push(p.html);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      unread.push(p.path);
    }
  }
  const f = detectFeatures(read, input.styles, input.headScripts);
  return {
    pages,
    unread,
    forms: f.hasForms,
    booking: f.booking,
    quote: !!f.quote,
    members: f.members,
    consentServices: f.services.filter((s) => s.consent).map((s) => s.name),
    cookieBanner: f.cookieBanner,
    legal: input.legal,
  };
}

/** A short fingerprint of what an answer was about. */
export function fingerprint(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

const age = (verified: string, now: number) => (now - Date.parse(verified)) / 86_400_000;

function evaluate(
  rule: Rule,
  c: Context,
  opts: { answers: Record<string, Answer>; blockers: string[]; now: number },
): Item {
  const stale = age(rule.verified, opts.now) > STALE_DAYS;
  const outcome = rule.manual
    ? null
    : rule.check
      ? rule.check(c)
      : { state: 'ask' as const, detail: 'Only you know this.', evidence: '' };
  const sources = rule.sources.filter((s) => c.layers.has(s.layer));
  // An answer is about what was seen and about the rules of these places, and ends with either.
  const seen =
    outcome?.evidence ??
    (outcome?.state === 'violated' ? `${outcome.detail}|${(outcome.paths ?? []).join('|')}` : '');
  const evidence = fingerprint(`${sources.map((s) => s.layer).join()}|${seen}`);
  const item: Item = {
    id: rule.id,
    title: rule.title,
    why: rule.why,
    fix: rule.fix,
    sources,
    verified: rule.verified,
    stale,
    state: outcome?.state ?? 'manual',
    detail: outcome?.detail ?? 'Check this yourself.',
    paths: (outcome && 'paths' in outcome ? (outcome.paths ?? []) : []).slice(0, 8),
    ...(rule.question ? { question: rule.question } : {}),
    ...(outcome && 'draftFix' in outcome && outcome.draftFix ? { draftFix: outcome.draftFix } : {}),
    evidence,
    blockable: false,
    blocking: false,
  };

  const answer = opts.answers[rule.id];
  const current = answer && answer.rev === rule.rev && answer.evidence === evidence;
  if (current) {
    if (answer.value === 'na') {
      item.state = 'ok';
      item.answered = 'na';
      item.detail = 'You marked this as not applying to you.';
    } else if (item.state === 'ask') {
      item.state = answer.value === 'yes' ? 'ok' : 'violated';
      item.answered = answer.value;
      item.detail = answer.value === 'yes' ? 'You answered yes.' : 'You answered no.';
    }
  }
  // Only a failed automatic check may block: a question or a hint never does.
  item.blockable = item.state === 'violated' && !item.answered && !stale;
  item.blocking = item.blockable && opts.blockers.includes(rule.id);
  return item;
}

export function buildReport(
  site: SiteSignals,
  opts: {
    passport: Passport | null;
    answers?: Record<string, Answer>;
    blockers?: string[];
    now: number;
    rules?: Rule[];
  },
): Report {
  const layers = activeLayers(opts.passport);
  const c: Context = { site, passport: opts.passport, layers };
  const today = new Date(opts.now).toISOString().slice(0, 10);
  const items = (opts.rules ?? RULES)
    // A site without a readable page has nothing to be "OK" about.
    .filter(() => site.pages.length > 0)
    .filter((r) => r.sources.some((s) => layers.has(s.layer)))
    .filter((r) => !r.from || r.from <= today)
    .filter((r) => !r.applies || r.applies(c))
    .map((r) =>
      evaluate(r, c, {
        answers: opts.answers ?? {},
        blockers: opts.blockers ?? [],
        now: opts.now,
      }),
    );
  const counts = { violated: 0, ask: 0, ok: 0, manual: 0 };
  for (const i of items) counts[i.state]++;
  const p = opts.passport;
  const unlayered = !!p && (p.markets.includes('OTHER') || (!!p.base && !layerOf(p.base)));
  return {
    layers: LAYERS.filter((l) => layers.has(l)),
    unlayered,
    items,
    unread: site.unread,
    counts,
    checkedAt: opts.now,
  };
}
