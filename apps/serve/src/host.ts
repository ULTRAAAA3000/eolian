/**
 * Maps a request hostname to a site slug: `<slug>.<sitesDomain>`. One label only, so
 * `a.b.sites.example` is not a site. Custom domains (stage 2.5) will be looked up in D1 instead.
 */
export function slugFromHost(hostHeader: string | null, sitesDomain: string): string | null {
  if (!hostHeader) return null;
  const host = hostHeader.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const domain = sitesDomain.toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!domain || !host.endsWith(`.${domain}`)) return null;
  const label = host.slice(0, -(domain.length + 1));
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(label) ? label : null;
}
