import { CoreError } from './errors';
import type { SqlDatabase, Runtime } from './ports';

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
}

interface Row {
  hostname: string;
  site_id: string;
  status: DomainStatus;
  provider_id: string | null;
  dns_records: string;
  error: string | null;
  created_at: number;
}

const toDomain = (r: Row): CustomDomain => ({
  hostname: r.hostname,
  siteId: r.site_id,
  status: r.status,
  providerId: r.provider_id,
  dnsRecords: JSON.parse(r.dns_records || '[]'),
  error: r.error,
  createdAt: r.created_at,
});

export const MAX_DOMAINS_PER_SITE = 3;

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
  async function addDomain(
    siteId: string,
    input: string,
    opts: { reserved?: string[] } = {},
  ): Promise<CustomDomain> {
    const n = normalizeHostname(input);
    if ('error' in n) throw new CoreError('invalid', n.error);
    for (const r of opts.reserved ?? []) {
      if (n.hostname === r || n.hostname.endsWith(`.${r}`))
        throw new CoreError('invalid', 'This domain is reserved by Eolian.');
    }
    const count = await db
      .prepare(`SELECT COUNT(*) AS n FROM custom_domains WHERE site_id = ?`)
      .bind(siteId)
      .first<{ n: number }>();
    if ((count?.n ?? 0) >= MAX_DOMAINS_PER_SITE)
      throw new CoreError(
        'limit',
        `A site can have at most ${MAX_DOMAINS_PER_SITE} custom domains.`,
      );
    const taken = await db
      .prepare(`SELECT site_id FROM custom_domains WHERE hostname = ?`)
      .bind(n.hostname)
      .first<{ site_id: string }>();
    if (taken) throw new CoreError('conflict', 'This domain is already connected to a site.');
    await db
      .prepare(
        `INSERT INTO custom_domains (hostname, site_id, status, dns_records, created_at) VALUES (?, ?, 'pending', '[]', ?)`,
      )
      .bind(n.hostname, siteId, rt.now())
      .run();
    return (await getDomain(n.hostname))!;
  }

  async function getDomain(hostname: string): Promise<CustomDomain | null> {
    const r = await db
      .prepare(`SELECT * FROM custom_domains WHERE hostname = ?`)
      .bind(hostname)
      .first<Row>();
    return r ? toDomain(r) : null;
  }

  async function listDomains(siteId: string): Promise<CustomDomain[]> {
    const r = await db
      .prepare(`SELECT * FROM custom_domains WHERE site_id = ? ORDER BY created_at`)
      .bind(siteId)
      .all<Row>();
    return r.results.map(toDomain);
  }

  async function updateDomain(
    hostname: string,
    patch: {
      status?: DomainStatus;
      providerId?: string | null;
      dnsRecords?: CustomDomain['dnsRecords'];
      error?: string | null;
    },
  ): Promise<void> {
    const cur = await getDomain(hostname);
    if (!cur) return;
    await db
      .prepare(
        `UPDATE custom_domains SET status = ?, provider_id = ?, dns_records = ?, error = ? WHERE hostname = ?`,
      )
      .bind(
        patch.status ?? cur.status,
        patch.providerId === undefined ? cur.providerId : patch.providerId,
        JSON.stringify(patch.dnsRecords ?? cur.dnsRecords),
        patch.error === undefined ? cur.error : patch.error,
        hostname,
      )
      .run();
  }

  async function removeDomain(siteId: string, hostname: string): Promise<void> {
    await db
      .prepare(`DELETE FROM custom_domains WHERE hostname = ? AND site_id = ?`)
      .bind(hostname, siteId)
      .run();
  }

  /** The site that an *active* custom domain points to, or null. */
  async function siteIdForHostname(hostname: string): Promise<string | null> {
    const r = await db
      .prepare(`SELECT site_id FROM custom_domains WHERE hostname = ? AND status = 'active'`)
      .bind(hostname.toLowerCase())
      .first<{ site_id: string }>();
    return r?.site_id ?? null;
  }

  return { addDomain, getDomain, listDomains, updateDomain, removeDomain, siteIdForHostname };
}
