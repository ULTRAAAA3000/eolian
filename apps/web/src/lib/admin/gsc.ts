import { toB64 } from './crypto';
import type { GscConfig } from './integrations';

/**
 * Google Search Console, read only. A service account (added as a user of the property in
 * Search Console) signs a JWT with WebCrypto, trades it for a short-lived access token and
 * calls the Search Analytics API. No refresh tokens, no user consent screen.
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const API = 'https://www.googleapis.com/webmasters/v3/sites';

const b64url = (b: Uint8Array) =>
  toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const textB64url = (s: string) => b64url(new TextEncoder().encode(s));

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----[A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

export async function signJwt(cfg: GscConfig, nowSec: number): Promise<string> {
  const head = textB64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = textB64url(
    JSON.stringify({
      iss: cfg.clientEmail,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(cfg.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(`${head}.${claims}`),
  );
  return `${head}.${claims}.${b64url(new Uint8Array(sig))}`;
}

let token: { value: string; exp: number; email: string } | null = null;
let pending: { email: string; promise: Promise<string> } | null = null;

/** One token request at a time: the page asks for several reports in parallel. */
export async function accessToken(
  cfg: GscConfig,
  f: typeof fetch = fetch,
  now = Date.now(),
): Promise<string> {
  if (token && token.email === cfg.clientEmail && token.exp - 60_000 > now) return token.value;
  if (pending?.email === cfg.clientEmail) return pending.promise;
  const promise = (async () => {
    const res = await f(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: await signJwt(cfg, Math.floor(now / 1000)),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Google sign-in for the service account failed (${res.status}).`);
    const j = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new Error('Google did not return an access token.');
    token = {
      value: j.access_token,
      exp: now + (j.expires_in ?? 3600) * 1000,
      email: cfg.clientEmail,
    };
    return j.access_token;
  })().finally(() => {
    pending = null;
  });
  pending = { email: cfg.clientEmail, promise };
  return promise;
}

export interface GscRow {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscSummary {
  range: { from: string; to: string };
  totals: { clicks: number; impressions: number; ctr: number; position: number };
  perDay: { day: string; count: number; impressions: number }[];
  queries: GscRow[];
  pages: GscRow[];
  sitemaps: { path: string; lastDownloaded: string | null; errors: number; warnings: number }[];
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function api<T>(
  cfg: GscConfig,
  f: typeof fetch,
  now: number,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await f(`${API}/${encodeURIComponent(cfg.siteUrl)}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${await accessToken(cfg, f, now)}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 403) {
    throw new Error(
      `Search Console refused access. Add ${cfg.clientEmail} as a user of the property ${cfg.siteUrl}.`,
    );
  }
  if (!res.ok) throw new Error(`Search Console answered ${res.status}.`);
  return (await res.json()) as T;
}

interface ApiRows {
  rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[];
}

export async function fetchGscSummary(
  cfg: GscConfig,
  days: number,
  f: typeof fetch = fetch,
  now = Date.now(),
): Promise<GscSummary> {
  // Search Console data trails by about two days.
  const to = isoDay(now - 2 * 86_400_000);
  const from = isoDay(now - (days + 1) * 86_400_000);
  const q = (dimensions: string[], rowLimit: number) =>
    api<ApiRows>(cfg, f, now, '/searchAnalytics/query', {
      startDate: from,
      endDate: to,
      dimensions,
      rowLimit,
    });
  const [byDay, byQuery, byPage, maps] = await Promise.all([
    q(['date'], 120),
    q(['query'], 15),
    q(['page'], 15),
    api<{
      sitemap?: {
        path: string;
        lastDownloaded?: string;
        errors?: string | number;
        warnings?: string | number;
      }[];
    }>(cfg, f, now, '/sitemaps').catch(() => ({ sitemap: [] })),
  ]);
  const rows = (r: ApiRows): GscRow[] =>
    (r.rows ?? []).map((x) => ({
      key: x.keys[0] ?? '',
      clicks: x.clicks,
      impressions: x.impressions,
      ctr: x.ctr,
      position: x.position,
    }));
  const daily = rows(byDay);
  const map = new Map(daily.map((d) => [d.key, d]));
  const perDay = Array.from({ length: days }, (_, i) => {
    const day = isoDay(now - (days + 1 - i) * 86_400_000);
    const d = map.get(day);
    return { day, count: d?.clicks ?? 0, impressions: d?.impressions ?? 0 };
  });
  const clicks = daily.reduce((a, d) => a + d.clicks, 0);
  const impressions = daily.reduce((a, d) => a + d.impressions, 0);
  const position = impressions
    ? daily.reduce((a, d) => a + d.position * d.impressions, 0) / impressions
    : 0;
  return {
    range: { from, to },
    totals: { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position },
    perDay,
    queries: rows(byQuery),
    pages: rows(byPage),
    sitemaps: (maps.sitemap ?? []).map((s) => ({
      path: s.path,
      lastDownloaded: s.lastDownloaded ?? null,
      errors: Number(s.errors ?? 0),
      warnings: Number(s.warnings ?? 0),
    })),
  };
}
