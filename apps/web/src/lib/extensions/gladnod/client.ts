import { ExtensionError } from '../types';

/**
 * Gladnod's partner API (gladnod repo, src/routes/partner.ts). One Bearer token per Eolian
 * account; it reaches only the sites Eolian added. Everything here runs on the server: the
 * token never goes to the browser.
 */
export const GLADNOD_ORIGIN = 'https://gladnod.cc';
const API = '/api/partner/v1/eolian';

export interface BannerConfig {
  mode: 'optin' | 'optout' | 'auto';
  layout: 'bar' | 'box' | 'modal';
  position: 'left' | 'right';
  theme: 'light' | 'dark' | 'yolk';
  accent: string;
  radius: number;
  lang: string;
  texts: Record<string, { title?: string; body?: string; oTitle?: string; oBody?: string }>;
  categories: { preferences: boolean; analytics: boolean; marketing: boolean };
  policyUrl: string;
  gcm: boolean;
  ms: boolean;
  gpc: boolean;
  block: boolean;
  google: boolean;
  elsewhere: 'notice' | 'none';
  css: string;
  reopen: boolean;
  icon: boolean;
  expiryDays: number;
}

export interface Connection {
  state: 'draft' | 'waiting' | 'working' | 'silent' | 'blocked' | 'broken';
  summary: string;
  fix: string | null;
  lastSeenAt: number | null;
}

export interface GladnodSite {
  id: string;
  key: string;
  name: string;
  domain: string;
  extraDomains: string[];
  scriptUrl: string;
  snippet: string;
  manageUrl: string;
  settingsUrl: string;
  publishedAt: number | null;
  lastSeenAt: number | null;
  connection?: Connection;
}

export interface Counts {
  all: number;
  none: number;
  custom: number;
  total: number;
}

export interface SiteStatus {
  site: GladnodSite;
  connection: Connection;
  week: { cur: Counts; prev: Counts };
  series: ({ day: string } & Counts)[];
  config: BannerConfig;
  badge?: boolean;
}

export interface Cookie {
  name: string;
  category: string;
  vendor: string | null;
  purpose: string | null;
  duration: string | null;
  source: string;
}

export interface ScanResult {
  pages: string[];
  vendors: { id: string; name: string; category: string; found: string; note?: string }[];
  cookies: {
    name: string;
    category: string;
    vendor?: string;
    purpose?: string;
    duration?: string;
  }[];
  installed: boolean;
  unreadable?: boolean;
  warnings: string[];
}

export interface AccountInfo {
  account: { email: string; name: string; plan: string; siteQuota: number };
  manageUrl: string;
  sites: GladnodSite[];
}

/** Thrown when Gladnod says the token is no longer valid: the person has to connect again. */
export class Reconnect extends ExtensionError {}

export function gladnodClient(
  token: string | null,
  f: typeof fetch = fetch,
  origin = GLADNOD_ORIGIN,
) {
  async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await f(`${origin}${API}${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ExtensionError('Gladnod could not be reached. Try again in a minute.');
    }
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      /* not JSON */
    }
    const err = (data as { error?: unknown } | null)?.error;
    if (res.status === 401 && token) {
      throw new Reconnect(
        'Gladnod no longer accepts this connection. Disconnect and connect again.',
      );
    }
    if (!res.ok) {
      throw new ExtensionError(typeof err === 'string' ? err : `Gladnod answered ${res.status}.`);
    }
    return data as T;
  }

  const enc = encodeURIComponent;
  return {
    /** Server to server: trade the one-time code from the Allow screen for the token. */
    exchange: (code: string, redirectUri: string) =>
      call<{ token: string; account: { email: string; name: string } }>('/token', 'POST', {
        code,
        redirect_uri: redirectUri,
      }),
    account: () => call<AccountInfo>('/account'),
    addSite: (domain: string, extraDomains: string[]) =>
      call<SiteStatus>('/sites', 'POST', { domain, extraDomains }),
    site: (key: string) => call<SiteStatus>(`/sites/${enc(key)}`),
    setDomains: (key: string, extraDomains: string[]) =>
      call<{ ok: true }>(`/sites/${enc(key)}/domains`, 'PUT', { extraDomains }),
    saveBanner: (key: string, config: Partial<BannerConfig>) =>
      call<{ ok: true; config: BannerConfig }>(`/sites/${enc(key)}/banner`, 'PUT', { config }),
    reconsent: (key: string) => call<{ ok: true }>(`/sites/${enc(key)}/reconsent`, 'POST'),
    cookies: (key: string) =>
      call<{
        cookies: Cookie[];
        scan: {
          finished_at: number;
          status: string;
          pages: number;
          result: ScanResult | null;
          error: string | null;
        } | null;
      }>(`/sites/${enc(key)}/cookies`),
    scan: (key: string) =>
      call<{ ok: boolean; error: string | null; result: ScanResult | null }>(
        `/sites/${enc(key)}/scan`,
        'POST',
      ),
    saveCookie: (
      key: string,
      c: { name: string; category: string; vendor?: string; purpose?: string; duration?: string },
    ) => call<{ ok: true }>(`/sites/${enc(key)}/cookies`, 'PUT', c),
    deleteCookie: (key: string, name: string) =>
      call<{ ok: true }>(`/sites/${enc(key)}/cookies/${enc(name)}`, 'DELETE'),
    unlink: (key: string) => call<{ ok: true }>(`/sites/${enc(key)}`, 'DELETE'),
    disconnect: () => call<{ ok: true }>('/connection', 'DELETE'),
  };
}

export type GladnodClient = ReturnType<typeof gladnodClient>;
