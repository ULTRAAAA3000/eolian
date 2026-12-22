import { CoreError } from '../errors';
import { validatePath } from '../paths';

/**
 * Addresses of a site that is moved in. Everything here is judged as hostile input: the person
 * types an address, and the pages of that site name further addresses.
 */

const HELP = 'Enter the address of your site, like https://www.example.com.';

/** The address a person typed: a public web address on the usual ports, nothing else. */
export function parseSiteUrl(input: string): URL {
  const raw = (input ?? '').trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new CoreError('invalid', HELP);
  }
  const host = url.hostname.toLowerCase();
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    url.port ||
    raw.length > 500 ||
    !/^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(host) ||
    /\.(local|localhost|internal|home|lan|arpa)$/.test(host) ||
    !/[a-z]/.test(host.slice(host.lastIndexOf('.') + 1))
  ) {
    throw new CoreError('invalid', HELP);
  }
  url.hash = '';
  return url;
}

export const bareHost = (hostname: string) => hostname.toLowerCase().replace(/^www\./, '');

/** True for the same site: the same host, with or without "www.". */
export const sameSite = (a: URL, b: URL) => bareHost(a.hostname) === bareHost(b.hostname);

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|yclid|mc_cid|mc_eid|ref)$/i;

/** True when a link leads to a page, not to a file. */
export function isPageLink(url: URL): boolean {
  const last = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
  const ext = /\.([a-z0-9]{1,5})$/i.exec(last)?.[1]?.toLowerCase();
  return !ext || ['html', 'htm', 'php', 'asp', 'aspx'].includes(ext);
}

/** One form for one page: no fragment and no tracking parameters. */
export function canonicalPage(url: URL): URL {
  const u = new URL(url);
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  return u;
}

export interface PagePlace {
  /** File of the site that holds the page. */
  file: string;
  /** Address the page has on Eolian. */
  address: string;
  /** True when the old address cannot be kept. */
  moved: boolean;
}

/** Where a page of the old site goes so that its address stays the same. Null: it cannot move. */
export function placeFor(url: URL): PagePlace | null {
  if (url.search) return null;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  path = path.replace(/\/{2,}/g, '/').replace(/^\//, '');
  const slash = path.endsWith('/');
  if (slash) path = path.slice(0, -1);
  let file: string;
  let moved = false;
  if (path === '') file = 'index.html';
  else if (/\.html?$/i.test(path) && !slash) file = path;
  else {
    const other = /\.(php|aspx?)$/i.exec(path);
    if (other) {
      path = path.slice(0, -other[0].length);
      moved = true;
      if (/(^|\/)index$/i.test(path)) path = path.replace(/\/?index$/i, '');
    }
    file = path ? `${path}/index.html` : 'index.html';
  }
  // Folders Eolian gives a meaning of its own.
  if (validatePath(file) || /^(collections|_templates|moved-assets)(\/|$)/i.test(file)) return null;
  const shown =
    file === 'index.html' ? '' : file.endsWith('/index.html') ? file.slice(0, -11) : file;
  return { file, address: `/${shown.split('/').map(encodeURIComponent).join('/')}`, moved };
}
