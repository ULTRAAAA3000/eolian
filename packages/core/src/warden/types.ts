/**
 * Warden: watches a site against requirements written once, with country layers that switch them
 * on. It only monitors. It never says a site complies with the law.
 */

export const WARDEN_DISCLAIMER =
  'Warden only monitors your site. It is not legal advice and does not guarantee compliance.';

/** Layers with rules. Everywhere else gets the universal layer only, and the screen says so. */
export const LAYERS = ['WORLD', 'EU', 'UK', 'US'] as const;
export type Layer = (typeof LAYERS)[number];

export const LAYER_NAMES: Record<Layer, string> = {
  WORLD: 'Everywhere',
  EU: 'European Union',
  UK: 'United Kingdom',
  US: 'United States',
};

export const MARKETS = ['EU', 'UK', 'US', 'OTHER'] as const;
export type Market = (typeof MARKETS)[number];

export const SELLS = ['goods', 'services', 'subscriptions', 'digital'] as const;
export type Sells = (typeof SELLS)[number];

export interface Passport {
  /** Two-letter code of the country the business is registered in; '' when not said. */
  base: string;
  markets: Market[];
  sells: Sells[];
  /** Sells to private people, not only to businesses. */
  consumers: boolean;
  /** Customers order, accept or pay on the site. */
  online: boolean;
  /** The site is meant for, or likely used by, children. */
  kids: boolean;
  /** Fewer than 10 people and at most EUR 2 million a year. */
  small: boolean;
}

export type AnswerValue = 'yes' | 'no' | 'na';

export interface Answer {
  value: AnswerValue;
  /** The requirement's revision and what was seen on the site when the owner answered. */
  rev: number;
  evidence: string;
  at: number;
}

export type ItemState = 'violated' | 'ask' | 'ok' | 'manual';

export interface Source {
  layer: Layer;
  label: string;
  url: string;
}

export interface Item {
  id: string;
  title: string;
  /** Plain reason the requirement exists. */
  why: string;
  fix: string;
  sources: Source[];
  /** ISO date the sources were last checked, by an AI. */
  verified: string;
  /** Not re-checked for too long: a hint only, never blocks. */
  stale: boolean;
  state: ItemState;
  detail: string;
  /** Pages where it was seen. */
  paths: string[];
  /** The question the owner answers, for items a program cannot decide. */
  question?: string;
  answered?: AnswerValue;
  /** What the answer is tied to; changes when the site changes. */
  evidence: string;
  /** A failed automatic check: the owner may make it block publishing. */
  blockable: boolean;
  blocking: boolean;
  /** A fix Warden can write into the draft. */
  draftFix?: DraftFix;
}

export type DraftFix = 'lang' | 'zoom' | 'withdraw';

export interface Report {
  layers: Layer[];
  /** True when the business or customers are somewhere Warden has no country rules. */
  unlayered: boolean;
  items: Item[];
  /** Pages Warden could not read. */
  unread: string[];
  counts: { violated: number; ask: number; ok: number; manual: number };
  checkedAt: number;
}
