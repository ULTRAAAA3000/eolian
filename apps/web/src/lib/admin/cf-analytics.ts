import type { CfAnalyticsConfig } from './integrations';

/**
 * Cloudflare traffic for the zone (GraphQL Analytics API, read only). This is edge traffic:
 * it includes bots and crawlers, so treat it as "load", not as "visitors".
 */
const GRAPHQL = 'https://api.cloudflare.com/client/v4/graphql';

const QUERY = `query Traffic($zone: String!, $from: Date!, $to: Date!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      days: httpRequests1dGroups(limit: 400, orderBy: [date_ASC], filter: { date_geq: $from, date_leq: $to }) {
        dimensions { date }
        sum { requests pageViews bytes threats cachedRequests countryMap { clientCountryName requests } }
        uniq { uniques }
      }
    }
  }
}`;

export interface CfTraffic {
  range: { from: string; to: string };
  totals: { requests: number; pageViews: number; bytes: number; threats: number; cached: number };
  perDay: { day: string; count: number; uniques: number }[];
  countries: { country: string; requests: number }[];
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

interface Group {
  dimensions: { date: string };
  sum: {
    requests: number;
    pageViews: number;
    bytes: number;
    threats: number;
    cachedRequests: number;
    countryMap: { clientCountryName: string; requests: number }[];
  };
  uniq: { uniques: number };
}

export async function fetchCfTraffic(
  cfg: CfAnalyticsConfig,
  days: number,
  f: typeof fetch = fetch,
  now = Date.now(),
): Promise<CfTraffic> {
  const from = isoDay(now - (days - 1) * 86_400_000);
  const to = isoDay(now);
  const res = await f(GRAPHQL, {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { zone: cfg.zoneId, from, to } }),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      'Cloudflare refused the token. It needs "Zone > Analytics > Read" on this zone.',
    );
  }
  if (!res.ok) throw new Error(`Cloudflare answered ${res.status}.`);
  const j = (await res.json()) as {
    data?: { viewer?: { zones?: { days?: Group[] }[] } };
    errors?: { message?: string }[];
  };
  if (j.errors?.length) throw new Error(`Cloudflare: ${j.errors[0]?.message ?? 'query failed'}`);
  const groups = j.data?.viewer?.zones?.[0]?.days;
  if (!groups) throw new Error('Cloudflare returned no data for this zone id.');
  const byDay = new Map(groups.map((g) => [g.dimensions.date, g]));
  const perDay = Array.from({ length: days }, (_, i) => {
    const day = isoDay(now - (days - 1 - i) * 86_400_000);
    const g = byDay.get(day);
    return { day, count: g?.sum.requests ?? 0, uniques: g?.uniq.uniques ?? 0 };
  });
  const totals = { requests: 0, pageViews: 0, bytes: 0, threats: 0, cached: 0 };
  const countries = new Map<string, number>();
  for (const g of groups) {
    totals.requests += g.sum.requests;
    totals.pageViews += g.sum.pageViews;
    totals.bytes += g.sum.bytes;
    totals.threats += g.sum.threats;
    totals.cached += g.sum.cachedRequests;
    for (const c of g.sum.countryMap ?? []) {
      countries.set(c.clientCountryName, (countries.get(c.clientCountryName) ?? 0) + c.requests);
    }
  }
  return {
    range: { from, to },
    totals,
    perDay,
    countries: [...countries]
      .map(([country, requests]) => ({ country, requests }))
      .sort((a, b) => b.requests - a.requests)
      .slice(0, 10),
  };
}
