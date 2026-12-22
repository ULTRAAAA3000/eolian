/**
 * Quote: what a business can be asked to price on one site, and the arithmetic. No model is
 * involved: an estimate is base + size × rate + options, counted by ordinary code from numbers
 * the owner gave. Money is kept in hundredths.
 *
 * One JSON document per site, so that a change proposed by an agent is shown and applied as a
 * whole. The bank account is deliberately not part of it: only the owner can write that.
 */
import { plainLabel } from '../booking/config';
import { isTimeZone } from '../booking/time';
import { isCurrent, isFactId, type CanonDoc } from '../canon/doc';
import { CoreError } from '../errors';
import { transliterate } from '../translit';

export interface QuoteOption {
  id: string;
  name: string;
  price: number;
  /** The price is per unit of size. */
  perUnit: boolean;
}

export interface QuoteJob {
  id: string;
  name: string;
  description: string;
  base: number;
  /** What the size is measured in, e.g. "m²" or "hours"; empty when size does not matter. */
  unit: string;
  rate: number;
  minSize: number;
  maxSize: number;
  /** The smallest amount the job is done for. */
  minimum: number;
  /** The estimate is shown as total ± this many percent. */
  spread: number;
  /** No formula fits: take a request with photos and price it by hand. */
  onRequest: boolean;
  options: QuoteOption[];
  /** A Canon price fact that decides `rate` (or `base` when there is no unit). */
  priceFact?: string;
}

export interface QuoteStage {
  name: string;
  percent: number;
}

export interface QuoteConfig {
  currency: string;
  timezone: string;
  jobs: QuoteJob[];
  /** How long a sent quote can be accepted. */
  validDays: number;
  /** When the money is due; empty means all at once. Percents add up to 100. */
  stages: QuoteStage[];
  /** Ask the client for a rating after the job is marked done. */
  askReview: boolean;
}

export const QUOTE_LIMITS = {
  jobs: 20,
  options: 8,
  stages: 4,
  lines: 30,
  /** In hundredths: ten million. */
  money: 1_000_000_000,
  size: 100_000,
  validDays: 180,
} as const;

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const yes = (v: unknown) => v === true || v === 'true' || v === 'on' || v === 1;

/** "1 250,50" or 1250.5 to hundredths. Empty is zero. */
export function toMinor(value: unknown, what: string, signed = false): number {
  const raw = (typeof value === 'number' ? String(value) : String(value ?? ''))
    .replace(/\s/g, '')
    .replace(',', '.');
  if (raw === '') return 0;
  if (!/^-?\d{1,8}(\.\d{1,2})?$/.test(raw) || (!signed && raw.startsWith('-')))
    throw new CoreError('invalid', `${what} must be a number such as 450 or 449.90.`);
  const n = Math.round(Number(raw) * 100);
  if (Math.abs(n) > QUOTE_LIMITS.money) throw new CoreError('invalid', `${what} is too large.`);
  return n;
}

/** Hundredths back to what an input shows: "450" or "449.90". */
export const fromMinor = (n: number): string =>
  Number.isInteger(n / 100) ? String(n / 100) : (n / 100).toFixed(2);

export function quantity(value: unknown, what: string, fallback: number): number {
  const raw = String(value ?? '')
    .replace(/\s/g, '')
    .replace(',', '.');
  if (raw === '') return fallback;
  const n = Number(raw);
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(raw) || n > QUOTE_LIMITS.size)
    throw new CoreError('invalid', `${what} must be a number up to ${QUOTE_LIMITS.size}.`);
  return n;
}

function whole(value: unknown, what: string, min: number, max: number, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new CoreError('invalid', `${what} must be a whole number from ${min} to ${max}.`);
  return n;
}

/** Ids are kept when given (open pages point at them); new ones come from the name. */
function withIds<T extends { name: string }>(
  rows: { id: unknown; row: T }[],
): (T & { id: string })[] {
  const used = new Set<string>();
  const given = rows.map(({ id }) => {
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(id) || used.has(id)) return '';
    used.add(id);
    return id;
  });
  return rows.map(({ row }, i) => {
    if (given[i]) return { ...row, id: given[i]! };
    const base = transliterate(row.name).slice(0, 28).replace(/-+$/, '') || 'item';
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return { ...row, id };
  });
}

export function validateQuoteConfig(input: unknown): QuoteConfig {
  const c = record(input);
  const timezone = String(c.timezone ?? '').trim();
  if (!isTimeZone(timezone))
    throw new CoreError('invalid', 'Pick a time zone such as Europe/Prague.');
  const currency = String(c.currency || (timezone === 'Europe/Prague' ? 'CZK' : 'EUR'))
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency))
    throw new CoreError('invalid', 'Write the currency as a code such as CZK or EUR.');
  const rawJobs = list(c.jobs);
  if (rawJobs.length < 1 || rawJobs.length > QUOTE_LIMITS.jobs)
    throw new CoreError('invalid', `Add 1 to ${QUOTE_LIMITS.jobs} kinds of work.`);

  const jobs = withIds(
    rawJobs.map((v) => {
      const j = record(v);
      const name = plainLabel(j.name, 'Name of the work', 60);
      const of = (what: string) => `${what} of "${name}"`;
      const unit = plainLabel(j.unit, of('Unit'), 12, true);
      const minSize = quantity(j.minSize, of('Smallest size'), 1);
      const maxSize = quantity(j.maxSize, of('Largest size'), 1000);
      if (maxSize < minSize)
        throw new CoreError('invalid', `"${name}": the largest size is below the smallest.`);
      const rawOptions = list(j.options);
      if (rawOptions.length > QUOTE_LIMITS.options)
        throw new CoreError('invalid', `At most ${QUOTE_LIMITS.options} options for "${name}".`);
      const factId = typeof j.priceFact === 'string' ? j.priceFact.trim() : '';
      return {
        id: j.id,
        row: {
          name,
          description: plainLabel(j.description, of('Description'), 200, true),
          base: toMinor(j.base, of('Base price')),
          unit,
          rate: unit ? toMinor(j.rate, of('Price per unit')) : 0,
          minSize,
          maxSize,
          minimum: toMinor(j.minimum, of('Minimum')),
          spread: whole(j.spread, of('Range percent'), 0, 50, 15),
          onRequest: yes(j.onRequest),
          options: withIds(
            rawOptions.map((o) => {
              const x = record(o);
              const option = plainLabel(x.name, of('Option name'), 60);
              return {
                id: x.id,
                row: {
                  name: option,
                  price: toMinor(x.price, `Price of "${option}"`),
                  perUnit: !!unit && yes(x.perUnit),
                },
              };
            }),
          ),
          ...(isFactId(factId) ? { priceFact: factId } : {}),
        },
      };
    }),
  );
  for (const j of jobs) {
    if (!j.onRequest && !j.priceFact && !j.base && !j.rate && !j.minimum)
      throw new CoreError(
        'invalid',
        `"${j.name}" has no price. Give one, or mark it "price on request".`,
      );
  }

  const rawStages = list(c.stages).filter((v) => String(record(v).name ?? '').trim());
  if (rawStages.length > QUOTE_LIMITS.stages)
    throw new CoreError('invalid', `At most ${QUOTE_LIMITS.stages} payment stages.`);
  const stages = rawStages.map((v) => {
    const s = record(v);
    const name = plainLabel(s.name, 'Stage name', 40);
    return { name, percent: whole(s.percent, `Percent of "${name}"`, 1, 100, 0) };
  });
  if (stages.length && stages.reduce((n, s) => n + s.percent, 0) !== 100)
    throw new CoreError('invalid', 'The payment stages must add up to 100 percent.');

  return {
    currency,
    timezone,
    jobs,
    validDays: whole(c.validDays, 'Days a quote is valid', 1, QUOTE_LIMITS.validDays, 14),
    stages,
    askReview: yes(c.askReview),
  };
}

/** A job with prices in the currency, not hundredths: the form in which agents read and write it. */
const jobInUnits = (j: QuoteJob) => ({
  ...j,
  base: j.base / 100,
  rate: j.rate / 100,
  minimum: j.minimum / 100,
  options: j.options.map((o) => ({ ...o, price: o.price / 100 })),
});

/** Settings as an agent sees them. What it reads can be sent back as it is. */
export const quoteConfigInUnits = (c: QuoteConfig) => ({ ...c, jobs: c.jobs.map(jobInUnits) });

/**
 * An agent describes the whole list of work by name. Ids come from the current settings, and a
 * job described again keeps what was not mentioned.
 */
export function withKnownJobs(input: unknown, current: QuoteConfig | null): unknown {
  if (!current) return input;
  const c = record(input);
  const jobs = Array.isArray(c.jobs)
    ? c.jobs.map((v) => {
        const j = record(v);
        const name = String(j.name ?? '')
          .trim()
          .toLowerCase();
        const hit = current.jobs.find((k) => k.name.toLowerCase() === name);
        if (!hit) return j;
        return { ...jobInUnits(hit), ...j, id: hit.id };
      })
    : current.jobs.map(jobInUnits);
  return { ...current, ...c, jobs };
}

/** Prices linked to a Canon fact follow it; a fact that is over or in another currency does not. */
export function quoteWithFacts(c: QuoteConfig, doc: CanonDoc, now: number): QuoteConfig {
  const known = [...doc.facts, ...(doc.removed ?? []).map((r) => r.fact)];
  return {
    ...c,
    jobs: c.jobs.map((j) => {
      const f = j.priceFact
        ? known.find(
            (x) => x.id === j.priceFact && x.type === 'price' && isCurrent(x, doc.timezone, now),
          )
        : undefined;
      if (!f || f.currency !== c.currency) return j;
      const price = Math.round(Number(f.value) * 100);
      return j.unit ? { ...j, rate: price } : { ...j, base: price };
    }),
  };
}

export interface QuoteLine {
  label: string;
  qty: number;
  unit: string;
  /** Price of one, in hundredths; negative for a discount. */
  price: number;
}

export const lineTotal = (l: QuoteLine) => Math.round(l.qty * l.price);
export const linesTotal = (lines: QuoteLine[]) =>
  Math.max(
    0,
    lines.reduce((n, l) => n + lineTotal(l), 0),
  );

const MINIMUM_LINE: Record<string, string> = {
  en: 'Minimum charge',
  cs: 'Minimální cena',
  ru: 'Минимальный заказ',
};

export interface Choice {
  job: QuoteJob;
  size: number;
  options: QuoteOption[];
}

/** Tells the fixed part apart from the per-unit line of the same job. */
const BASE_WORD: Record<string, string> = { en: 'base price', cs: 'základ', ru: 'базовая часть' };

/** What a visitor picked, checked against the settings. Only ids and numbers come from outside. */
export function chosen(c: QuoteConfig, input: unknown): Choice {
  const v = record(input);
  const job = c.jobs.find((j) => j.id === v.job);
  if (!job) throw new CoreError('invalid', 'Choose what needs doing.');
  let size = 1;
  if (job.unit) {
    size = quantity(v.size, 'Size', 0);
    if (size < job.minSize || size > job.maxSize)
      throw new CoreError(
        'invalid',
        `Size must be between ${job.minSize} and ${job.maxSize} ${job.unit}.`,
      );
  }
  const ids = new Set(list(v.options).map(String));
  return { job, size, options: job.options.filter((o) => ids.has(o.id)) };
}

/** The draft quote for a choice: what the owner starts from. */
export function draftLines({ job, size, options }: Choice, lang = 'en'): QuoteLine[] {
  const lines: QuoteLine[] = [];
  if (job.onRequest) return [{ label: job.name, qty: 1, unit: '', price: 0 }];
  const both = job.base && job.unit && job.rate;
  const base = both ? `${job.name}, ${BASE_WORD[lang] ?? BASE_WORD.en}` : job.name;
  if (job.base) lines.push({ label: base.slice(0, 80), qty: 1, unit: '', price: job.base });
  if (job.unit && job.rate)
    lines.push({ label: job.name, qty: size, unit: job.unit, price: job.rate });
  for (const o of options)
    lines.push({
      label: o.name,
      qty: o.perUnit ? size : 1,
      unit: o.perUnit ? job.unit : '',
      price: o.price,
    });
  const short = job.minimum - linesTotal(lines);
  if (short > 0)
    lines.push({ label: MINIMUM_LINE[lang] ?? MINIMUM_LINE.en!, qty: 1, unit: '', price: short });
  return lines;
}

/** The range a visitor is shown, in whole units of the currency; null when priced by hand. */
export function estimate(choice: Choice): { low: number; high: number } | null {
  if (choice.job.onRequest) return null;
  const total = linesTotal(draftLines(choice));
  // A linked price that has ended leaves nothing to count with: never promise the work for free.
  if (total <= 0) return null;
  const step = total >= 100_000 ? 1000 : 100;
  const spread = choice.job.spread / 100;
  return {
    low: Math.max(0, Math.floor((total * (1 - spread)) / step) * step),
    high: Math.ceil((total * (1 + spread)) / step) * step,
  };
}

/** Amounts due per stage; the last one takes what rounding leaves. */
export function stageAmounts(total: number, stages: QuoteStage[]) {
  let left = total;
  return stages.map((s, i) => {
    const amount = i === stages.length - 1 ? left : Math.round((total * s.percent) / 100);
    left -= amount;
    return { name: s.name, percent: s.percent, amount };
  });
}

export function describeQuoteConfig(c: QuoteConfig): string {
  return [
    `Currency: ${c.currency}, time zone: ${c.timezone}`,
    'Work that can be priced:',
    // Everything a visitor would read is here: this is what the owner approves.
    ...c.jobs.map((j) => {
      const about = j.description ? `\n  "${j.description}"` : '';
      return j.onRequest
        ? `- ${j.name}: price on request (photos and description)${[
            j.unit ? `, size in ${j.unit} (${j.minSize}–${j.maxSize})` : '',
            ...j.options.map((o) => `, option "${o.name}"`),
          ].join('')}${about}`
        : `- ${j.name}: ${[
            j.base ? `base ${fromMinor(j.base)}` : '',
            j.unit ? `${fromMinor(j.rate)} per ${j.unit} (${j.minSize}–${j.maxSize})` : '',
            j.minimum ? `at least ${fromMinor(j.minimum)}` : '',
            `shown as ±${j.spread}%`,
            j.priceFact ? `follows the fact "${j.priceFact}"` : '',
            ...j.options.map(
              (o) =>
                `option "${o.name}" +${fromMinor(o.price)}${o.perUnit ? ` per ${j.unit}` : ''}`,
            ),
          ]
            .filter(Boolean)
            .join(', ')}${about}`;
    }),
    `A quote can be accepted for ${c.validDays} days.`,
    c.stages.length
      ? `Paid in stages: ${c.stages.map((s) => `${s.name} ${s.percent}%`).join(', ')}.`
      : 'Paid all at once.',
    c.askReview ? 'The client is asked for a rating afterwards.' : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const attr = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The block on a page; the script is added when the page is served. */
export function quoteSnippet(
  siteSlug: string,
  url: string,
  title = 'Get an estimate',
  link = 'Ask for a price',
): string {
  return `<section style="max-width:40rem;margin:3rem auto;padding:0 1.25rem">
  <h2>${attr(title)}</h2>
  <div data-eolian-quote="${attr(siteSlug)}"><a href="${attr(url)}">${attr(link)}</a></div>
</section>`;
}
