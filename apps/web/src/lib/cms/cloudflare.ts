import type { DomainStatus } from '@eolian/core';

/**
 * Cloudflare for SaaS "custom hostnames": a customer's domain points (CNAME) at our fallback
 * hostname and Cloudflare issues and renews its certificate. Needs a zone with SaaS enabled
 * and an API token limited to "SSL and Certificates: Edit" on that zone.
 */
export interface SaasConfig {
  token: string;
  zoneId: string;
  /** Hostname customers point their CNAME at, e.g. "domains.eolian.fyi". */
  target: string;
}

export interface HostnameState {
  providerId: string;
  status: DomainStatus;
  dnsRecords: { type: string; name: string; value: string }[];
  error: string | null;
}

interface CfHostname {
  id: string;
  hostname: string;
  status: string;
  ssl?: {
    status?: string;
    validation_errors?: { message?: string }[];
    validation_records?: { txt_name?: string; txt_value?: string }[];
  };
  ownership_verification?: { type?: string; name?: string; value?: string };
  verification_errors?: string[];
}

export function stateOf(r: CfHostname, cfg: SaasConfig): HostnameState {
  const dns: HostnameState['dnsRecords'] = [{ type: 'CNAME', name: r.hostname, value: cfg.target }];
  const o = r.ownership_verification;
  if (o?.type === 'txt' && o.name && o.value)
    dns.push({ type: 'TXT', name: o.name, value: o.value });
  for (const v of r.ssl?.validation_records ?? []) {
    if (v.txt_name && v.txt_value) dns.push({ type: 'TXT', name: v.txt_name, value: v.txt_value });
  }
  const sslFailed = ['validation_timed_out', 'deleted', 'issuance_pending_blocked'].includes(
    r.ssl?.status ?? '',
  );
  const hostFailed = ['blocked', 'moved', 'deleted'].includes(r.status);
  const active = r.status === 'active' && r.ssl?.status === 'active';
  const msg =
    r.verification_errors?.[0] ??
    r.ssl?.validation_errors?.[0]?.message ??
    (hostFailed || sslFailed ? 'Verification failed.' : null);
  return {
    providerId: r.id,
    status: active ? 'active' : hostFailed || sslFailed ? 'failed' : 'pending',
    dnsRecords: dns,
    error: active ? null : msg,
  };
}

async function call<T>(cfg: SaasConfig, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${cfg.zoneId}${path}`, {
    method,
    headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as {
    success?: boolean;
    result?: T;
    errors?: { message?: string }[];
  } | null;
  if (!res.ok || !json?.success) {
    throw new Error(json?.errors?.[0]?.message ?? `Cloudflare API error ${res.status}`);
  }
  return json.result as T;
}

/** Creates the hostname, or takes over the one the zone already has under this name. */
export async function createHostname(cfg: SaasConfig, hostname: string): Promise<HostnameState> {
  try {
    const r = await call<CfHostname>(cfg, 'POST', '/custom_hostnames', {
      hostname,
      ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
    });
    return stateOf(r, cfg);
  } catch (e) {
    const found = await call<CfHostname[]>(
      cfg,
      'GET',
      `/custom_hostnames?hostname=${encodeURIComponent(hostname)}`,
    ).catch(() => []);
    const existing = found.find((h) => h.hostname === hostname);
    if (!existing) throw e;
    return stateOf(existing, cfg);
  }
}

export async function checkHostname(cfg: SaasConfig, id: string): Promise<HostnameState> {
  return stateOf(
    await call<CfHostname>(cfg, 'GET', `/custom_hostnames/${encodeURIComponent(id)}`),
    cfg,
  );
}

export async function deleteHostname(cfg: SaasConfig, id: string): Promise<void> {
  await call<unknown>(cfg, 'DELETE', `/custom_hostnames/${encodeURIComponent(id)}`);
}
