import { bareHost, canonicalPage, isPageLink, placeFor, sameSite } from './address';
import { transformPage, type PageFacts } from './html';

/**
 * The free look at a site before moving it: which pages it has, what would not survive the move,
 * and warnings the owner should read first. Plain requests only, no browser.
 */

export const MAX_PAGES = 20;

export interface Downloaded {
  url: URL;
  status: number;
  contentType: string;
  bytes: Uint8Array;
}
/** A request that has been checked for where it goes (apps/web/src/lib/transplant/net.ts). */
export type Download = (url: URL, maxBytes: number) => Promise<Downloaded>;

/** Sign-in, cart and system addresses of the old software: there is no page to move. */
const SYSTEM =
  /^\/(wp-login\.php|wp-admin|wp-json|xmlrpc\.php|feed|cart|checkout|my-account|logout)(\/|$)/i;

/**
 * The page of this site that a link leads to, with its place in the copy. `'unplaceable'`: a page
 * that cannot keep its address. Null: not a page to copy.
 */
export function pageAt(raw: URL, start: URL): { url: URL; file: string } | 'unplaceable' | null {
  if (!sameSite(raw, start) || !isPageLink(raw) || SYSTEM.test(raw.pathname)) return null;
  const url = canonicalPage(raw);
  // One scheme and host for all, those of the start page.
  url.protocol = start.protocol;
  url.hostname = start.hostname;
  url.port = '';
  const place = placeFor(url);
  return place ? { url, file: place.file } : 'unplaceable';
}

export interface Discovery {
  /** Pages to copy, the start page first. */
  pages: URL[];
  /** How many pages were found, including the ones over the limit. */
  found: number;
  /** Files of the pages over the limit. */
  over: string[];
  /** Addresses that cannot keep their place (query strings and the like). */
  unplaceable: string[];
}

const decoder = new TextDecoder();

/** Text of a page in the encoding it declares: many older sites are not UTF-8. */
export function pageText(res: Pick<Downloaded, 'contentType' | 'bytes'>): string {
  const named =
    /charset\s*=\s*["']?([\w-]+)/i.exec(res.contentType)?.[1] ??
    /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(
      decoder.decode(res.bytes.subarray(0, 2048)),
    )?.[1];
  try {
    return new TextDecoder(named ?? 'utf-8').decode(res.bytes);
  } catch {
    return decoder.decode(res.bytes);
  }
}

async function sitemapUrls(origin: URL, download: Download): Promise<URL[]> {
  const out: URL[] = [];
  const queue = [new URL('/sitemap.xml', origin)];
  for (let i = 0; i < queue.length && i < 4 && out.length < 500; i++) {
    let res: Downloaded;
    try {
      res = await download(queue[i]!, 1024 * 1024);
    } catch {
      continue;
    }
    if (res.status !== 200) continue;
    const xml = decoder.decode(res.bytes);
    const isIndex = /<sitemapindex\b/i.test(xml);
    for (const m of xml.matchAll(/<loc>\s*([^<\s]{1,2000})\s*<\/loc>/gi)) {
      let url: URL;
      try {
        url = new URL(m[1]!.replace(/&amp;/g, '&'));
      } catch {
        continue;
      }
      if (!sameSite(url, origin)) continue;
      (isIndex ? queue : out).push(url);
      if (out.length >= 500) break;
    }
  }
  return out;
}

export function linksOf(html: string, page: URL): URL[] {
  const out: URL[] = [];
  transformPage(html, page, {
    asset: () => null,
    link: (u) => (out.push(u), null),
    form: () => null,
  });
  return out;
}

export async function discover(
  start: URL,
  homeHtml: string,
  download: Download,
): Promise<Discovery> {
  const pages: URL[] = [];
  const files = new Set<string>();
  const unplaceable = new Set<string>();
  const add = (raw: URL) => {
    const at = pageAt(raw, start);
    if (at === 'unplaceable') {
      if (unplaceable.size < 50) unplaceable.add(raw.pathname + raw.search);
      return;
    }
    if (!at || files.has(at.file) || files.size >= 500) return;
    files.add(at.file);
    pages.push(at.url);
  };
  add(start);
  add(new URL('/', start));
  // Menu links come before the sitemap: they are the pages the owner thinks of as the site.
  for (const u of linksOf(homeHtml, start)) add(u);
  for (const u of await sitemapUrls(start, download)) add(u);
  return {
    pages: pages.slice(0, MAX_PAGES),
    found: pages.length,
    over: pages.slice(MAX_PAGES).map((u) => placeFor(u)!.file),
    unplaceable: [...unplaceable],
  };
}

const BUILDERS: [string, RegExp][] = [
  ['Wix', /static\.wixstatic\.com|static\.parastorage\.com|content="Wix\.com/i],
  ['Squarespace', /squarespace(-cdn)?\.com|<!-- This is Squarespace/i],
  ['Webflow', /data-wf-(page|site)|content="Webflow/i],
  ['WordPress', /\/wp-(content|includes)\/|content="WordPress/i],
  ['Tilda', /tildacdn\.|data-tilda/i],
  ['Shopify', /cdn\.shopify\.com/i],
  ['Weebly', /editmysite\.com|weebly/i],
  ['GoDaddy', /img1\.wsimg\.com|content="Go Daddy/i],
];

const BUILDER_FONTS =
  /static\.wixstatic\.com\/ufonts|static\.parastorage\.com\/[^\s"'<>]{0,300}fonts|use\.typekit\.net|p\.typekit\.net|fonts\.squarespace-cdn|static1\.squarespace\.com\/static\/fonts|fast\.fonts\.net/i;

export interface ScanResult {
  url: string;
  title: string;
  builder: string | null;
  pages: string[];
  found: number;
  forms: { message: number; search: number; login: number; payment: number };
  /** Things that will not work after the move, in words for the owner. */
  lost: string[];
  warnings: string[];
}

/** What a look at the start page tells. */
export function describe(start: URL, html: string, facts: PageFacts, found: Discovery): ScanResult {
  const forms = { message: 0, search: 0, login: 0, payment: 0 };
  for (const f of facts.forms) forms[f.type]++;
  const lost: string[] = [];
  const warnings: string[] = [];
  if (facts.scripts)
    lost.push(
      'Scripts are not copied, so things that move or react (sliders, pop-ups, chat widgets, some menus) may stay still.',
    );
  if (/add[\s-]to[\s-]cart|woocommerce|cdn\.shopify\.com|\/cart\b|snipcart/i.test(html))
    lost.push('The shop: carts, checkout and products do not move.');
  if (forms.login || /\/(login|my-account|sign-in)\b/i.test(html))
    lost.push('Sign-in and personal accounts do not move.');
  if (forms.payment) lost.push('Payment forms do not move.');
  if (forms.search) lost.push('Search inside the site does not move.');
  if (facts.droppedFrames.length)
    lost.push(
      `Embedded frames from ${[...new Set(facts.droppedFrames)].slice(0, 4).join(', ')} are left out. YouTube, Vimeo and maps stay.`,
    );
  if (facts.words < 30)
    warnings.push(
      'The start page has little text without scripts. It will be opened in a real browser, and pages its menu draws there are added to the copy. Check the result carefully.',
    );
  if (BUILDER_FONTS.test(html))
    warnings.push(
      'Some fonts come from your site builder or a font service and may only be licensed there. Replace them unless you own a licence.',
    );
  const builder = BUILDERS.find(([, re]) => re.test(html))?.[0] ?? null;
  if (builder)
    warnings.push(
      `Photos and fonts that came with a ${builder} template may only be licensed for ${builder}. Use your own.`,
    );
  if (found.unplaceable.length)
    lost.push(
      found.unplaceable.length === 1
        ? '1 address with "?" or unusual characters cannot keep its place.'
        : `${found.unplaceable.length} addresses with "?" or unusual characters cannot keep their place.`,
    );
  return {
    url: start.toString(),
    title: facts.title || bareHost(start.hostname),
    builder,
    pages: found.pages.map((u) => u.pathname),
    found: found.found,
    forms,
    lost,
    warnings,
  };
}
