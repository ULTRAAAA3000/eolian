import { CoreError } from './errors';
import type { Site } from './types';

/**
 * Sites hosted elsewhere ("connected" sites): the owner keeps their hosting and pastes a block
 * that loads Eolian's booking or estimate form. Eolian holds no files for them.
 */

export const HOSTED_ELSEWHERE =
  'This site is hosted elsewhere: Eolian keeps no files for it, so there is nothing to edit or publish here. Change its pages where they live.';

/** Published here, or running elsewhere: either way visitors can reach its forms. */
export const isOnline = (site: Pick<Site, 'liveCommitId' | 'externalUrl'>): boolean =>
  site.liveCommitId !== null || site.externalUrl !== null;

/** The address as kept: https or http, a real domain name, no sign-in, query or fragment. */
export function externalAddress(input: string): string {
  const typed = (input ?? '').trim();
  const refuse = () =>
    new CoreError('invalid', 'Give the address of the site, e.g. https://www.example.com.');
  if (!typed || typed.length > 300) throw refuse();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    throw refuse();
  }
  // The last label must have a letter, which rules out IP addresses.
  const named = /^([a-z0-9-]+\.)+[a-z0-9-]*[a-z][a-z0-9-]*$/.test(url.hostname);
  if (!/^https?:$/.test(url.protocol) || !named || url.username || url.password) throw refuse();
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}/`;
}

/** Whether a browser's Origin belongs to the connected address ("www." does not matter). */
export function sameWebsite(address: string, origin: string): boolean {
  const host = (v: string) => new URL(v).hostname.replace(/^www\./, '');
  try {
    return host(address) === host(origin);
  } catch {
    return false;
  }
}

/** What the owner pastes into their own page: the block and the script that draws it. */
export function embedCode(block: string, widgetUrl: string): string {
  return `${block}\n<script src="${widgetUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" charset="utf-8" defer></script>`;
}
