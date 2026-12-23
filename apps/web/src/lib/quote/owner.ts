/** What the owner's dashboard does with Quote. Every caller has checked the session and the site. */
import {
  CoreError,
  isOnline,
  fromMinor,
  QUOTE_LIMITS,
  quoteSnippet,
  type Core,
  type QuoteConfig,
  type Site,
} from '@eolian/core';
import { pickLang, siteLang } from '../slot/lang';
import type { NotifyDeps } from '../slot/notify';
import { mailClient, requestUrl } from './notify';

export const WIDGET_PATH = '/quote/widget.js';

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

const rows = <T>(max: number, read: (i: number) => T | null): T[] =>
  Array.from({ length: max }, (_, i) => read(i)).filter((x): x is T => x !== null);

/** The settings form: numbered rows, a cleared name removes the row. */
export function configFromForm(form: FormData): unknown {
  return {
    currency: text(form, 'currency'),
    timezone: text(form, 'timezone'),
    validDays: text(form, 'validDays'),
    askReview: form.has('askReview'),
    jobs: rows(QUOTE_LIMITS.jobs, (i) => {
      const k = (name: string) => text(form, `job-${i}-${name}`);
      return k('name')
        ? {
            id: k('id'),
            name: k('name'),
            description: k('description'),
            base: k('base'),
            unit: k('unit'),
            rate: k('rate'),
            minSize: k('minSize'),
            maxSize: k('maxSize'),
            minimum: k('minimum'),
            spread: k('spread'),
            onRequest: form.has(`job-${i}-onRequest`),
            priceFact: k('priceFact'),
            options: rows(QUOTE_LIMITS.options, (n) =>
              k(`option-${n}-name`)
                ? {
                    id: k(`option-${n}-id`),
                    name: k(`option-${n}-name`),
                    price: k(`option-${n}-price`),
                    perUnit: form.has(`job-${i}-option-${n}-perUnit`),
                  }
                : null,
            ),
          }
        : null;
    }),
    stages: rows(QUOTE_LIMITS.stages, (i) =>
      text(form, `stage-${i}-name`)
        ? { name: text(form, `stage-${i}-name`), percent: text(form, `stage-${i}-percent`) }
        : null,
    ),
  };
}

export const linesFromForm = (form: FormData) =>
  rows(QUOTE_LIMITS.lines, (i) =>
    text(form, `line-${i}-label`)
      ? {
          label: text(form, `line-${i}-label`),
          qty: text(form, `line-${i}-qty`),
          unit: text(form, `line-${i}-unit`),
          price: text(form, `line-${i}-price`),
        }
      : null,
  );

export const STARTER: QuoteConfig = {
  currency: 'CZK',
  timezone: 'Europe/Prague',
  jobs: [],
  validDays: 14,
  stages: [],
  askReview: true,
};

export { fromMinor };

export async function switchQuote(
  core: Core,
  origin: string,
  site: Site,
  on: boolean,
): Promise<void> {
  if (on) {
    if (!(await core.getQuoteSite(site.id)))
      throw new CoreError('blocked', 'Save your prices first.');
    if (!isOnline(site)) throw new CoreError('blocked', 'Publish the site first.');
    await core.setHeadScript(site.id, 'quote', `${origin}${WIDGET_PATH}`);
    await core.setQuoteEnabled(site.id, true);
  } else {
    await core.setQuoteEnabled(site.id, false);
    await core.removeHeadScript(site.id, 'quote');
  }
}

export async function switchOffEverywhere(core: Core, accountId: string): Promise<void> {
  for (const s of await core.listSitesForAccount(accountId)) {
    await core.setQuoteEnabled(s.id, false);
    await core.removeHeadScript(s.id, 'quote');
  }
}

const BLOCK_WORDS = {
  en: ['Get an estimate', 'Ask for a price'],
  cs: ['Spočítat cenu', 'Poptat cenu'],
  ru: ['Узнать стоимость', 'Запросить расчёт'],
} as const;

/** Puts the form at the end of a page, above its footer, as a draft. */
export async function addBlock(core: Core, origin: string, site: Site, path: string) {
  if (!/\.html?$/i.test(path)) throw new CoreError('invalid', 'Pick a page.');
  const html = new TextDecoder().decode(await core.readFile(site.id, path, 'draft'));
  if (html.includes('data-eolian-quote'))
    throw new CoreError('conflict', 'That page already has the estimate form.');
  const [title, link] = BLOCK_WORDS[pickLang(await siteLang(core, site.id))];
  const block = `${quoteSnippet(site.slug, requestUrl({ origin }, site.slug), title, link)}\n`;
  const at = [/<footer[\s>]/gi, /<\/main>/gi, /<\/body>/gi]
    .map((re) => [...html.matchAll(re)].at(-1)?.index)
    .find((i) => i !== undefined);
  const next = at === undefined ? html + block : html.slice(0, at) + block + html.slice(at);
  await core.writeDraft(site.id, [{ path, content: new TextEncoder().encode(next) }]);
}

/** Sends the saved draft. 'silent': the client has it on their page but no email went out. */
export async function sendToClient(
  d: NotifyDeps,
  site: Site,
  id: string,
): Promise<'sent' | 'silent'> {
  // The client's link would not open, and a stopped site must not write to people.
  if (site.status !== 'claimed') throw new CoreError('blocked', 'This site is stopped right now.');
  const r = await d.core.sendQuote(site.id, id);
  return (await mailClient(d, site, r, 'quote', await d.core.quoteLink(r))) ? 'sent' : 'silent';
}

export async function finish(d: NotifyDeps, site: Site, id: string): Promise<void> {
  if (!(await d.core.finishQuote(site.id, id))) return;
  const r = (await d.core.getQuoteRequest(site.id, id))!;
  if ((await d.core.getQuoteSite(site.id))?.config.askReview)
    await mailClient(d, site, r, 'review', await d.core.quoteLink(r));
}
