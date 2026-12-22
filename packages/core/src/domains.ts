import { CoreError } from './errors';
import type { LookupTxt } from './dns';
import type { SqlDatabase, SqlStatement, Runtime } from './ports';

export type DomainStatus = 'pending' | 'active' | 'failed';

export interface CustomDomain {
  hostname: string;
  siteId: string;
  status: DomainStatus;
  /** Opaque id at the certificate/edge provider (Cloudflare custom hostname id). */
  providerId: string | null;
  /** DNS records the owner must create, as reported by the provider. */
  dnsRecords: { type: string; name: string; value: string }[];
  error: string | null;
  createdAt: number;
  /** Value the owner publishes in the TXT record; unique to this site and hostname. */
  token: string;
  /** Set once the TXT record was seen. Unverified claims expire and are never served. */
  verifiedAt: number | null;
  /** First time a re-check did not find the record of a verified domain. */
  missingSince: number | null;
}

interface Row {
  hostname: string;
  site_id: string;
  status: DomainStatus;
  provider_id: string | null;
  dns_records: string;
  error: string | null;
  created_at: number;
  verify_token: string;
  verified_at: number | null;
  missing_since: number | null;
}

const toDomain = (r: Row): CustomDomain => ({
  hostname: r.hostname,
  siteId: r.site_id,
  status: r.status,
  providerId: r.provider_id,
  dnsRecords: JSON.parse(r.dns_records || '[]'),
  error: r.error,
  createdAt: r.created_at,
  token: r.verify_token,
  verifiedAt: r.verified_at,
  missingSince: r.missing_since,
});

export const MAX_DOMAINS_PER_SITE = 3;

/** An unverified claim is dropped after this long, so nobody can sit on a name. */
export const CLAIM_TTL_MS = 72 * 3600_000;
/** Verified domains are looked up again this often. */
export const RECHECK_MS = 24 * 3600_000;
/** How long the record of a verified domain may be missing before the domain is switched off. */
export const MISSING_GRACE_MS = 3 * 24 * 3600_000;

/** The TXT record that proves control of a hostname. */
export const challengeRecord = (hostname: string, token: string) => ({
  type: 'TXT',
  name: `_eolian-challenge.${hostname}`,
  value: `eolian-verify=${token}`,
});

/** Returns the normalised hostname or an error message. Only real, public DNS names. */
export function normalizeHostname(input: string): { hostname: string } | { error: string } {
  const h = input.trim().toLowerCase().replace(/\.$/, '');
  if (h.length > 253 || !h.includes('.'))
    return { error: 'Enter a full domain such as www.example.com.' };
  if (!/^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(h))
    return { error: 'That does not look like a valid domain name.' };
  if (/^\d+(\.\d+){3}$/.test(h) || /\.(local|localhost|internal|test|invalid|example)$/.test(h))
    return { error: 'Use a public domain you own.' };
  if (!/[a-z]/.test(h.slice(h.lastIndexOf('.') + 1)))
    return { error: 'That does not look like a valid domain name.' };
  return { hostname: h };
}

export function createDomains(db: SqlDatabase, rt: Runtime) {
  const release = (providerId: string): SqlStatement =>
    db
      .prepare(`INSERT OR IGNORE INTO domain_releases (provider_id, created_at) VALUES (?, ?)`)
      .bind(providerId, rt.now());

  async function purgeExpiredClaims(): Promise<number> {
    const r = await db
      .prepare(`DELETE FROM custom_domains WHERE verified_at IS NULL AND created_at <= ?`)
      .bind(rt.now() - CLAIM_TTL_MS)
      .run();
    return r.meta?.changes ?? 0;
  }

  async function addDomain(
    siteId: string,
    input: string,
    /** `token`: a TXT value this account already publishes for the name (Transplant). */
    opts: { reserved?: string[]; token?: string } = {},
  ): Promise<CustomDomain> {
    const n = normalizeHostname(input);
    if ('error' in n) throw new CoreError('invalid', n.error);
    for (const r of opts.reserved ?? []) {
      if (n.hostname === r || n.hostname.endsWith(`.${r}`))
        throw new CoreError('invalid', 'This domain is reserved by Eolian.');
    }
    await purgeExpiredClaims();
    // Claims of other sites never block: only the TXT record decides who gets the name.
    if (await getDomain(siteId, n.hostname))
      throw new CoreError('conflict', 'This domain is already on this site.');
    const count = await db
      .prepare(`SELECT COUNT(*) AS n FROM custom_domains WHERE site_id = ?`)
      .bind(siteId)
      .first<{ n: number }>();
    if ((count?.n ?? 0) >= MAX_DOMAINS_PER_SITE)
      throw new CoreError(
        'limit',
        `A site can have at most ${MAX_DOMAINS_PER_SITE} custom domains.`,
      );
    await db
      .prepare(
        `INSERT INTO custom_domains (hostname, site_id, status, dns_records, verify_token, created_at) VALUES (?, ?, 'pending', '[]', ?, ?)`,
      )
      .bind(n.hostname, siteId, opts.token ?? rt.id('v').slice(2), rt.now())
      .run();
    return (await getDomain(siteId, n.hostname))!;
  }

  async function getDomain(siteId: string, hostname: string): Promise<CustomDomain | null> {
    const r = await db
      .prepare(`SELECT * FROM custom_domains WHERE hostname = ? AND site_id = ?`)
      .bind(hostname, siteId)
      .first<Row>();
    return r ? toDomain(r) : null;
  }

  async function listDomains(siteId: string): Promise<CustomDomain[]> {
    const r = await db
      .prepare(
        `SELECT * FROM custom_domains WHERE site_id = ? AND (verified_at IS NOT NULL OR created_at > ?) ORDER BY created_at`,
      )
      .bind(siteId, rt.now() - CLAIM_TTL_MS)
      .all<Row>();
    return r.results.map(toDomain);
  }

  /** Records what the certificate provider says about a domain. */
  async function updateDomain(
    siteId: string,
    hostname: string,
    patch: {
      status?: DomainStatus;
      providerId?: string | null;
      dnsRecords?: CustomDomain['dnsRecords'];
      error?: string | null;
    },
  ): Promise<void> {
    const cur = await getDomain(siteId, hostname);
    if (!cur) return;
    await db
      .prepare(
        `UPDATE custom_domains SET status = ?, provider_id = ?, dns_records = ?, error = ? WHERE hostname = ? AND site_id = ?`,
      )
      .bind(
        patch.status ?? cur.status,
        patch.providerId === undefined ? cur.providerId : patch.providerId,
        JSON.stringify(patch.dnsRecords ?? cur.dnsRecords),
        patch.error === undefined ? cur.error : patch.error,
        hostname,
        siteId,
      )
      .run();
  }

  /**
   * Looks for the TXT record. Finding it verifies the claim and removes every other claim on the
   * name, including a verified one: whoever controls the DNS now owns the domain.
   */
  async function verifyDomain(
    siteId: string,
    hostname: string,
    lookup: LookupTxt,
  ): Promise<{ verified: boolean; message?: string }> {
    await purgeExpiredClaims();
    const d = await getDomain(siteId, hostname);
    if (!d) return { verified: false, message: 'This claim has expired. Add the domain again.' };
    const want = challengeRecord(d.hostname, d.token);
    let found: boolean;
    try {
      found = (await lookup(want.name)).includes(want.value);
    } catch {
      return { verified: false, message: 'DNS did not answer. Try again in a minute.' };
    }
    if (!found) {
      if (d.verifiedAt !== null) return { verified: true };
      return {
        verified: false,
        message: `The TXT record at ${want.name} was not found yet. DNS changes can take a while.`,
      };
    }
    const others = await db
      .prepare(`SELECT provider_id FROM custom_domains WHERE hostname = ? AND site_id != ?`)
      .bind(d.hostname, siteId)
      .all<{ provider_id: string | null }>();
    const now = rt.now();
    await db.batch([
      ...others.results.flatMap((o) => (o.provider_id ? [release(o.provider_id)] : [])),
      db
        .prepare(`DELETE FROM custom_domains WHERE hostname = ? AND site_id != ?`)
        .bind(d.hostname, siteId),
      db
        .prepare(
          `UPDATE custom_domains SET verified_at = COALESCE(verified_at, ?), checked_at = ?, missing_since = NULL WHERE hostname = ? AND site_id = ?`,
        )
        .bind(now, now, d.hostname, siteId),
    ]);
    return { verified: true };
  }

  /**
   * Cron: looks verified domains up again. A record missing for MISSING_GRACE_MS switches the
   * domain off and releases its certificate, so a name that changed hands stops being served.
   * A lookup that fails proves nothing and is ignored.
   */
  async function recheckDomains(
    lookup: LookupTxt,
    limit = 10,
  ): Promise<{ checked: number; lapsed: number; expired: number }> {
    const expired = await purgeExpiredClaims();
    const due = await db
      .prepare(
        `SELECT * FROM custom_domains WHERE verified_at IS NOT NULL AND checked_at <= ? ORDER BY checked_at LIMIT ?`,
      )
      .bind(rt.now() - RECHECK_MS, limit)
      .all<Row>();
    let lapsed = 0;
    for (const r of due.results) {
      const want = challengeRecord(r.hostname, r.verify_token);
      const now = rt.now();
      let found: boolean | null;
      try {
        found = (await lookup(want.name)).includes(want.value);
      } catch {
        found = null;
      }
      const missingSince =
        found === null ? r.missing_since : found ? null : (r.missing_since ?? now);
      if (found === false && missingSince !== null && now - missingSince >= MISSING_GRACE_MS) {
        // Back to an unverified claim with the same token, so restoring the record is enough.
        await db.batch([
          ...(r.provider_id ? [release(r.provider_id)] : []),
          db
            .prepare(
              `UPDATE custom_domains SET status = 'failed', provider_id = NULL, verified_at = NULL, missing_since = NULL, created_at = ?, error = ? WHERE hostname = ? AND site_id = ?`,
            )
            .bind(
              now,
              'The TXT record disappeared, so this domain was switched off. Restore it and check again.',
              r.hostname,
              r.site_id,
            ),
        ]);
        lapsed++;
        continue;
      }
      await db
        .prepare(
          `UPDATE custom_domains SET checked_at = ?, missing_since = ? WHERE hostname = ? AND site_id = ?`,
        )
        .bind(now, missingSince, r.hostname, r.site_id)
        .run();
    }
    return { checked: due.results.length, lapsed, expired };
  }

  async function removeDomain(siteId: string, hostname: string): Promise<void> {
    await db
      .prepare(`DELETE FROM custom_domains WHERE hostname = ? AND site_id = ?`)
      .bind(hostname, siteId)
      .run();
  }

  /** Certificates that no domain needs any more and still have to be deleted at the provider. */
  async function listDomainReleases(limit = 10): Promise<string[]> {
    const r = await db
      .prepare(`SELECT provider_id FROM domain_releases ORDER BY created_at LIMIT ?`)
      .bind(limit)
      .all<{ provider_id: string }>();
    return r.results.map((x) => x.provider_id);
  }

  async function queueDomainRelease(providerId: string): Promise<void> {
    await release(providerId).run();
  }

  async function doneDomainRelease(providerId: string): Promise<void> {
    await db.prepare(`DELETE FROM domain_releases WHERE provider_id = ?`).bind(providerId).run();
  }

  /** The site that a verified, active custom domain points to, or null. */
  async function siteIdForHostname(hostname: string): Promise<string | null> {
    const r = await db
      .prepare(
        `SELECT site_id FROM custom_domains WHERE hostname = ? AND status = 'active' AND verified_at IS NOT NULL`,
      )
      .bind(hostname.toLowerCase())
      .first<{ site_id: string }>();
    return r?.site_id ?? null;
  }

  return {
    addDomain,
    getDomain,
    listDomains,
    updateDomain,
    verifyDomain,
    recheckDomains,
    removeDomain,
    listDomainReleases,
    queueDomainRelease,
    doneDomainRelease,
    siteIdForHostname,
  };
}
