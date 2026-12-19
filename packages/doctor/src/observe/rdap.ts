import type { RdapObservation } from '../types';
import { safeFetch, type SafeFetchDeps } from '../ssrf';

/**
 * RDAP lookup. Privacy: RDAP responses contain `entities` (registrant/admin/tech
 * contacts). We deliberately read only status, events, nameservers and the registrar's
 * organisation name, and never keep, log or return the rest.
 */

const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const FALLBACK_BASE = 'https://rdap.org/';

interface Bootstrap {
  services: [string[], string[]][];
}

let bootstrapCache: { at: number; map: Map<string, string> } | undefined;
const BOOTSTRAP_TTL_MS = 6 * 60 * 60 * 1000;

/** Test hook. */
export function resetRdapCache(): void {
  bootstrapCache = undefined;
}

async function loadBootstrap(deps: SafeFetchDeps): Promise<Map<string, string>> {
  if (bootstrapCache && Date.now() - bootstrapCache.at < BOOTSTRAP_TTL_MS)
    return bootstrapCache.map;
  const res = await safeFetch(BOOTSTRAP_URL, {
    ...deps,
    headers: { accept: 'application/json' },
    limits: { ...deps.limits, maxBytes: 1024 * 1024 },
  });
  const map = new Map<string, string>();
  if (res.final?.status === 200) {
    try {
      const json = JSON.parse(res.final.body) as Bootstrap;
      for (const [tlds, urls] of json.services) {
        const base = urls.find((u) => u.startsWith('https://')) ?? urls[0];
        if (!base) continue;
        for (const t of tlds) map.set(t.toLowerCase(), base.endsWith('/') ? base : `${base}/`);
      }
    } catch {
      /* fall through with empty map: we use the fallback aggregator */
    }
  }
  if (map.size > 0) bootstrapCache = { at: Date.now(), map };
  return map;
}

interface RdapJson {
  status?: string[];
  events?: { eventAction?: string; eventDate?: string }[];
  nameservers?: { ldhName?: string }[];
  entities?: { roles?: string[]; vcardArray?: unknown[] }[];
}

/** "client hold" / "clientHold" / "CLIENT_HOLD" -> "clientHold". */
export function normaliseStatus(s: string): string {
  const parts = s
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean);
  return parts
    .map((p, i) =>
      i === 0 ? p.charAt(0).toLowerCase() + p.slice(1) : p.charAt(0).toUpperCase() + p.slice(1),
    )
    .join('');
}

function registrarName(entities: RdapJson['entities']): string | undefined {
  const reg = entities?.find((e) => e.roles?.includes('registrar'));
  const vcard = reg?.vcardArray?.[1];
  if (!Array.isArray(vcard)) return undefined;
  const fn = (vcard as unknown[][]).find((p) => p[0] === 'fn');
  return typeof fn?.[3] === 'string' ? fn[3] : undefined;
}

export function parseRdap(json: RdapJson): RdapObservation {
  const event = (a: string) => json.events?.find((e) => e.eventAction === a)?.eventDate;
  const registrar = registrarName(json.entities);
  return {
    state: 'ok',
    statuses: [...new Set((json.status ?? []).map(normaliseStatus))],
    registeredAt: event('registration'),
    expiresAt: event('expiration'),
    updatedAt: event('last changed'),
    nameservers: [
      ...new Set(
        (json.nameservers ?? [])
          .map((n) => (n.ldhName ?? '').toLowerCase().replace(/\.$/, ''))
          .filter(Boolean),
      ),
    ],
    ...(registrar ? { registrar } : {}),
  };
}

export async function observeRdap(domain: string, deps: SafeFetchDeps): Promise<RdapObservation> {
  const tld = domain.slice(domain.lastIndexOf('.') + 1);
  let base: string | undefined;
  try {
    base = (await loadBootstrap(deps)).get(tld);
  } catch {
    base = undefined;
  }
  const url = `${base ?? FALLBACK_BASE}domain/${encodeURIComponent(domain)}`;
  const res = await safeFetch(url, {
    ...deps,
    headers: { accept: 'application/rdap+json, application/json' },
  });
  if (res.error || !res.final) {
    return {
      state: 'unavailable',
      statuses: [],
      nameservers: [],
      error: res.error?.message ?? 'RDAP unavailable',
    };
  }
  if (res.final.status === 404) return { state: 'not_found', statuses: [], nameservers: [] };
  if (res.final.status !== 200) {
    return {
      state: 'unavailable',
      statuses: [],
      nameservers: [],
      error: `RDAP HTTP ${res.final.status}`,
    };
  }
  try {
    return parseRdap(JSON.parse(res.final.body) as RdapJson);
  } catch {
    return {
      state: 'unavailable',
      statuses: [],
      nameservers: [],
      error: 'RDAP returned invalid JSON',
    };
  }
}
