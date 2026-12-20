/**
 * Optional data sources for the Traffic page (docs/admin.md, stage 4). Both are off until their
 * secrets exist; the page then explains what to set. Secrets are only read here and never
 * sent to the browser.
 */
export interface GscConfig {
  clientEmail: string;
  privateKey: string;
  /** "sc-domain:eolian.app" (domain property) or "https://eolian.app/" (URL-prefix property). */
  siteUrl: string;
}

export interface CfAnalyticsConfig {
  token: string;
  zoneId: string;
}

export interface Integrations {
  gsc: GscConfig | null;
  cf: CfAnalyticsConfig | null;
}

export interface IntegrationEnv {
  GSC_SERVICE_ACCOUNT_JSON?: string;
  GSC_SITE_URL?: string;
  CF_ANALYTICS_TOKEN?: string;
  CF_ANALYTICS_ZONE_ID?: string;
}

export function loadGscConfig(e: IntegrationEnv): GscConfig | null {
  const raw = (e.GSC_SERVICE_ACCOUNT_JSON ?? '').trim();
  const siteUrl = (e.GSC_SITE_URL ?? '').trim();
  if (!raw || !siteUrl) return null;
  if (!/^(sc-domain:[a-z0-9.-]+|https?:\/\/[^\s]+\/)$/i.test(siteUrl)) return null;
  try {
    const j = JSON.parse(raw) as { client_email?: unknown; private_key?: unknown };
    if (typeof j.client_email !== 'string' || typeof j.private_key !== 'string') return null;
    if (!j.private_key.includes('BEGIN PRIVATE KEY')) return null;
    return { clientEmail: j.client_email, privateKey: j.private_key, siteUrl };
  } catch {
    return null;
  }
}

export function loadCfConfig(e: IntegrationEnv): CfAnalyticsConfig | null {
  const token = (e.CF_ANALYTICS_TOKEN ?? '').trim();
  const zoneId = (e.CF_ANALYTICS_ZONE_ID ?? '').trim();
  return token && /^[a-f0-9]{32}$/i.test(zoneId) ? { token, zoneId } : null;
}

export const loadIntegrations = (e: IntegrationEnv): Integrations => ({
  gsc: loadGscConfig(e),
  cf: loadCfConfig(e),
});

/** Small in-memory cache so reloading the page does not spend API quota. Per Worker instance. */
const cache = new Map<string, { at: number; value: unknown }>();
export async function cached<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  now = Date.now(),
): Promise<T> {
  const hit = cache.get(key);
  if (hit && now - hit.at < ttlMs) return hit.value as T;
  const value = await load();
  if (cache.size > 20) cache.clear();
  cache.set(key, { at: now, value });
  return value;
}
