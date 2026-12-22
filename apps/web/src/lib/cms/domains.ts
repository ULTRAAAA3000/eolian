import type { Core, CustomDomain, LookupTxt } from '@eolian/core';
import { checkHostname, createHostname, deleteHostname, type SaasConfig } from './cloudflare';

/**
 * Connects the TXT proof (core) to Cloudflare for SaaS. A certificate is only ever requested for
 * a verified domain, so unproven claims cost nothing and cannot occupy a name at the edge.
 */

/** Deletes certificates nothing uses any more. Failures stay queued for the next visit. */
export async function releaseHostnames(core: Core, saas: SaasConfig): Promise<void> {
  for (const id of await core.listDomainReleases()) {
    try {
      await deleteHostname(saas, id);
    } catch (e) {
      if (!/not found/i.test((e as Error).message)) continue;
    }
    await core.doneDomainRelease(id);
  }
}

/** Releases one certificate now, or queues it if Cloudflare does not answer. */
export async function releaseHostname(core: Core, saas: SaasConfig, id: string): Promise<void> {
  await core.queueDomainRelease(id);
  await releaseHostnames(core, saas);
}

/** Brings a verified domain up to date with Cloudflare, requesting the certificate if needed. */
export async function syncDomain(core: Core, saas: SaasConfig, d: CustomDomain): Promise<void> {
  if (d.verifiedAt === null) return;
  try {
    const state = d.providerId
      ? await checkHostname(saas, d.providerId)
      : await createHostname(saas, d.hostname);
    await core.updateDomain(d.siteId, d.hostname, state);
    // The zone may have handed back a certificate that was still waiting to be deleted.
    await core.doneDomainRelease(state.providerId);
  } catch (e) {
    if (d.providerId) return; // a status refresh that failed: keep what we know
    await core.updateDomain(d.siteId, d.hostname, {
      status: 'pending',
      error: `The certificate could not be requested yet: ${(e as Error).message}`,
    });
  }
}

/** The owner's "Check" button. Returns what still has to happen, if anything. */
export async function checkDomain(
  deps: { core: Core; saas: SaasConfig; lookup: LookupTxt },
  siteId: string,
  hostname: string,
): Promise<string | null> {
  const r = await deps.core.verifyDomain(siteId, hostname, deps.lookup);
  if (!r.verified) return r.message ?? 'Not verified yet.';
  // Before asking for a certificate: a name taken over from another site must be free first.
  await releaseHostnames(deps.core, deps.saas);
  const d = await deps.core.getDomain(siteId, hostname);
  if (d) await syncDomain(deps.core, deps.saas, d);
  return null;
}

/** Names no owner may claim: Eolian's own and the target that custom domains point to. */
export const reservedHosts = (cms: {
  origin: string;
  dashOrigin: string;
  sitesDomain?: string;
  saas?: { target: string };
}): string[] =>
  [
    cms.sitesDomain,
    'eolian.fyi',
    'eolian.app',
    new URL(cms.origin).hostname,
    new URL(cms.dashOrigin).hostname,
    cms.saas?.target,
  ].filter((d): d is string => !!d);
