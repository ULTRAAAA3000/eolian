/**
 * The free look at any site by its address: the home page and a few pages it links to for legal
 * details, read as HTML. Public addresses only, size and count capped. Nothing is kept.
 */
import {
  buildReport,
  CoreError,
  pageText,
  siteSignals,
  type Download,
  type Passport,
  type WardenReport,
} from '@eolian/core';
import { guardedDownload, isOwnHost } from '../transplant/net';

const MAX_PAGE_BYTES = 1_500_000;
const MAX_PAGES = 6;
const WANTED =
  /privacy|datenschutz|imprint|impressum|legal|terms|conditions|contact|about|return|refund|withdraw|cancel|cookie|osobn|obchodn|kontakt/i;
/** Consent tools Warden recognises on other people's sites. */
const BANNERS =
  /cookiebot|onetrust|usercentrics|iubenda|cookieyes|cookie-?consent|cookie-?banner|cookie-?notice|complianz|klaro|didomi|quantcast|termly|gladnod|cookiehub|osano/i;

export interface UrlCheck {
  url: string;
  pages: string[];
  report: WardenReport;
  /** The home page shows almost no text without scripts, so much cannot be seen. */
  thin: boolean;
}

export function normalizeAddress(input: string): URL {
  const raw = input.trim();
  if (!raw || raw.length > 500) throw new CoreError('invalid', 'Give the address of a website.');
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new CoreError('invalid', 'That is not a web address.');
  }
  if (!url.hostname.includes('.') || url.username || url.password)
    throw new CoreError('invalid', 'That is not a web address.');
  url.hash = '';
  return url;
}

const OWN = 'That site is on Eolian: its owner can check it with Warden in the dashboard.';

export const wardenDownload = (ownHosts: string[]) =>
  guardedDownload({ ownHosts, agent: 'EolianWarden', ownMessage: OWN });

const sameSite = (a: URL, b: URL) =>
  a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '');

export async function checkAddress(
  input: string,
  passport: Passport | null,
  download: Download = wardenDownload([]),
  now = Date.now(),
): Promise<UrlCheck> {
  const start = normalizeAddress(input);
  if (isOwnHost(start.hostname, [])) throw new CoreError('invalid', OWN);
  const read = async (url: URL) => {
    const res = await download(url, MAX_PAGE_BYTES);
    if (res.status >= 400 || !/text\/html|application\/xhtml/i.test(res.contentType)) return null;
    return { url: res.url, html: pageText(res) };
  };
  const home = await read(start).catch((e: unknown) => {
    if (e instanceof CoreError && e.code === 'limit')
      throw new CoreError('limit', 'That page is too large for Warden to read.');
    throw e;
  });
  if (!home) throw new CoreError('invalid', 'Warden could not read a web page at that address.');

  const found = siteSignals({
    pages: [{ path: 'index.html', html: home.html }],
    styles: [],
    headScripts: [],
    legal: {},
  });
  if (!found.pages[0])
    throw new CoreError('invalid', 'That page is built in a way Warden cannot read.');
  const queue: string[] = [];
  for (const link of found.pages[0].links) {
    if (!link.href || !WANTED.test(`${link.href} ${link.text}`)) continue;
    let next: URL;
    try {
      next = new URL(link.href, home.url);
    } catch {
      continue;
    }
    next.hash = '';
    if (!/^https?:$/.test(next.protocol) || !sameSite(next, home.url)) continue;
    if (next.href !== home.url.href && !queue.includes(next.href)) queue.push(next.href);
  }

  const pages = [{ path: home.url.pathname.slice(1) || 'index.html', html: home.html }];
  // Together, so a slow site cannot keep the visitor waiting page after page.
  const more = await Promise.all(
    queue.slice(0, MAX_PAGES - 1).map((url) =>
      read(new URL(url)).catch((e: unknown) => {
        // One unreachable page does not end the check.
        if (e instanceof CoreError) return null;
        throw e;
      }),
    ),
  );
  for (const page of more)
    if (page && sameSite(page.url, home.url))
      pages.push({ path: page.url.pathname.slice(1) || 'index.html', html: page.html });

  const signals = siteSignals({ pages, styles: [], headScripts: [], legal: {} });
  signals.cookieBanner = pages.some((p) => BANNERS.test(p.html));
  const text = signals.pages[0]!.text.trim();
  return {
    url: home.url.href,
    pages: pages.map((p) => p.path),
    report: buildReport(signals, { passport, now }),
    thin: text.length < 200 && /<script\b/i.test(home.html),
  };
}
