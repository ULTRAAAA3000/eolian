/** The zone this Worker is routed on (cloudflare.config.ts). */
export const DEFAULT_SITES_DOMAIN = 'eolian.fyi';

/**
 * Base domain of published sites. The SITES_DOMAIN variable only overrides it: when it was
 * required, a Worker deployed without it answered "Not found" for every site. Pasted forms such
 * as "https://eolian.fyi/" or "*.eolian.fyi" are accepted; anything unusable means the default.
 */
export function sitesDomainOf(value: string | undefined): string {
  const d = (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^\*?\.+|\.+$/g, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : DEFAULT_SITES_DOMAIN;
}

/**
 * Maps a request hostname to a site slug: `<slug>.<sitesDomain>`. One label only, so
 * `a.b.sites.example` is not a site. Custom domains are looked up in D1 instead (see index.ts).
 */
export function slugFromHost(hostHeader: string | null, sitesDomain: string): string | null {
  if (!hostHeader) return null;
  const host = hostHeader.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const domain = sitesDomain.toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!domain || !host.endsWith(`.${domain}`)) return null;
  const label = host.slice(0, -(domain.length + 1));
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(label) ? label : null;
}
