import type { Core, CustomDomain, Site } from '@eolian/core';
import { ExtensionError } from '../types';
import { GLADNOD_ORIGIN, type GladnodClient, type GladnodSite, type SiteStatus } from './client';

/** The id Eolian uses for Gladnod in extension storage and head scripts. */
export const EXT_ID = 'gladnod';

export interface Hosts {
  /** The address Gladnod knows the site by. Null when this server has no sites domain. */
  primary: string | null;
  /** Active custom domains: the banner must be allowed to record answers there too. */
  extras: string[];
}

/** The hostnames a site answers on. Sites share one host without a sites domain, so they can't each have a banner. */
export function hostsOf(
  site: Site,
  sitesDomain: string | undefined,
  domains: CustomDomain[],
): Hosts {
  return {
    primary: sitesDomain ? `${site.slug}.${sitesDomain}` : null,
    extras: domains.filter((d) => d.status === 'active').map((d) => d.hostname),
  };
}

/** Gladnod's banner for a site, found by its address. */
export const bannerOf = (sites: GladnodSite[], hosts: Hosts): GladnodSite | null =>
  hosts.primary ? (sites.find((s) => s.domain === hosts.primary) ?? null) : null;

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Only Gladnod's own script may be loaded into a visitor's page on our say-so. */
function trustedScript(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ExtensionError('Gladnod sent an unexpected script address.');
  }
  if (u.origin !== GLADNOD_ORIGIN)
    throw new ExtensionError('Gladnod sent an unexpected script address.');
  return u.toString();
}

/** Create (or take over) the banner for a site and have Eolian load its script. */
export async function addBanner(
  d: { core: Core; client: GladnodClient },
  site: Site,
  hosts: Hosts,
): Promise<SiteStatus> {
  if (!hosts.primary) {
    throw new ExtensionError(
      'Banners need a sites domain on this server, which is not set up yet.',
    );
  }
  const r = await d.client.addSite(hosts.primary, hosts.extras);
  await d.core.setHeadScript(site.id, EXT_ID, trustedScript(r.site.scriptUrl));
  return r;
}

/** A linked banner whose script is not loaded (after a reconnect, say) gets it back. */
export async function ensureScript(core: Core, site: Site, banner: GladnodSite): Promise<void> {
  const have = await core.headScriptsOf(site.id);
  if (!have.some((h) => h.extensionId === EXT_ID)) {
    await core.setHeadScript(site.id, EXT_ID, trustedScript(banner.scriptUrl));
  }
}

/** Stop loading the banner on the site and let Gladnod forget the link. The banner stays in the Gladnod account. */
export async function removeBanner(
  d: { core: Core; client: GladnodClient },
  site: Site,
  key: string,
): Promise<void> {
  await d.core.removeHeadScript(site.id, EXT_ID);
  await d.client.unlink(key);
}

/** Keep Gladnod's list of allowed hostnames equal to the site's active domains. */
export async function syncDomains(
  client: GladnodClient,
  banner: GladnodSite,
  hosts: Hosts,
): Promise<boolean> {
  if (sameList(banner.extraDomains, hosts.extras)) return false;
  await client.setDomains(banner.key, hosts.extras);
  banner.extraDomains = hosts.extras;
  return true;
}

/** On disconnect: no site loads the banner script any more. */
export async function forgetAllBanners(core: Core, accountId: string): Promise<void> {
  for (const s of await core.listSitesForAccount(accountId)) {
    await core.removeHeadScript(s.id, EXT_ID);
  }
}
