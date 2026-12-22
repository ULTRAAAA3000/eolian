import { validateCollection, type Item } from '../collections';
import { languagesOf, type Languages } from '../i18n';

/**
 * Public facts about a site, read from site.json. Everything here ends up in llms.txt,
 * robots.txt and JSON-LD, so it comes only from files the site already publishes. The site
 * brief is deliberately not used: it holds private notes for agents.
 */
export interface SiteInfo {
  name: string;
  description: string;
  lang: string;
  languages: Languages;
  currency: string;
  business: Record<string, unknown> | null;
  ai: {
    /** AI search and on-demand fetches by assistants. Default: allowed. */
    search: boolean | undefined;
    /** Use for model training. Unset: no preference is stated. */
    training: boolean | undefined;
  };
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export const str = (v: unknown, max = 500): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

export function readSiteInfo(siteJson: string | null, fallbackName: string): SiteInfo {
  let o: Record<string, unknown> = {};
  try {
    o = rec(JSON.parse(siteJson ?? '{}')) ?? {};
  } catch {
    // An invalid site.json blocks publishing; a draft preview just falls back to defaults.
  }
  const ai = rec(o.ai) ?? {};
  const flag = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
  const currency = str(o.currency, 3).toUpperCase();
  return {
    name: str(o.name, 120) || fallbackName,
    description: str(o.description),
    lang: str(o.lang, 20),
    languages: languagesOf(siteJson),
    currency: /^[A-Z]{3}$/.test(currency) ? currency : '',
    business: rec(o.business),
    ai: { search: flag(ai.search), training: flag(ai.training) },
  };
}

export function itemsOf(json: string): Item[] {
  return validateCollection(json) ? [] : (JSON.parse(json).items as Item[]);
}

export const titleOf = (item: Item) =>
  str(item.title ?? item.name ?? item.question ?? item.q ?? item.headline, 200);
