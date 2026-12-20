import { describe, expect, it } from 'vitest';
import { fetchCfTraffic } from '../src/lib/admin/cf-analytics';
import { accessToken, fetchGscSummary, signJwt } from '../src/lib/admin/gsc';
import { cached, loadCfConfig, loadGscConfig, type GscConfig } from '../src/lib/admin/integrations';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));

async function serviceAccount() {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(pkcs8)
    .match(/.{1,64}/g)!
    .join('\n')}\n-----END PRIVATE KEY-----\n`;
  const cfg: GscConfig = {
    clientEmail: 'reader@proj.iam.gserviceaccount.com',
    privateKey: pem,
    siteUrl: 'sc-domain:eolian.app',
  };
  return { cfg, pub: pair.publicKey };
}

describe('integration config', () => {
  it('accepts only well-formed settings', () => {
    const json = JSON.stringify({
      client_email: 'a@b.iam',
      private_key: '-----BEGIN PRIVATE KEY-----\nx',
    });
    expect(
      loadGscConfig({ GSC_SERVICE_ACCOUNT_JSON: json, GSC_SITE_URL: 'sc-domain:eolian.app' }),
    ).not.toBeNull();
    expect(
      loadGscConfig({ GSC_SERVICE_ACCOUNT_JSON: json, GSC_SITE_URL: 'https://eolian.app/' }),
    ).not.toBeNull();
    expect(
      loadGscConfig({ GSC_SERVICE_ACCOUNT_JSON: json, GSC_SITE_URL: 'eolian.app' }),
    ).toBeNull();
    expect(loadGscConfig({ GSC_SERVICE_ACCOUNT_JSON: json })).toBeNull();
    expect(
      loadGscConfig({ GSC_SERVICE_ACCOUNT_JSON: '{nope', GSC_SITE_URL: 'sc-domain:a.b' }),
    ).toBeNull();
    expect(
      loadCfConfig({ CF_ANALYTICS_TOKEN: 't', CF_ANALYTICS_ZONE_ID: 'a'.repeat(32) }),
    ).not.toBeNull();
    expect(loadCfConfig({ CF_ANALYTICS_TOKEN: 't', CF_ANALYTICS_ZONE_ID: 'short' })).toBeNull();
  });

  it('caches for the given time only', async () => {
    let n = 0;
    const load = async () => ++n;
    expect(await cached('k', 1000, load, 1)).toBe(1);
    expect(await cached('k', 1000, load, 500)).toBe(1);
    expect(await cached('k', 1000, load, 1500)).toBe(2);
  });
});

describe('Google Search Console', () => {
  it('signs a verifiable RS256 JWT for the service account', async () => {
    const { cfg, pub } = await serviceAccount();
    const jwt = await signJwt(cfg, 1_800_000_000);
    const [h, c, s] = jwt.split('.') as [string, string, string];
    const claims = JSON.parse(atob(c.replace(/-/g, '+').replace(/_/g, '/')));
    expect(claims).toMatchObject({
      iss: cfg.clientEmail,
      scope: 'https://www.googleapis.com/auth/webmasters.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      exp: 1_800_003_600,
    });
    const sig = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (x) =>
      x.charCodeAt(0),
    );
    expect(
      await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        pub,
        sig,
        new TextEncoder().encode(`${h}.${c}`),
      ),
    ).toBe(true);
  });

  it('builds the summary from the API answers', async () => {
    const { cfg } = await serviceAccount();
    const calls: { url: string; body?: unknown; auth?: string }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push({
        url: u,
        body: init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        auth: (init?.headers as Record<string, string> | undefined)?.authorization,
      });
      if (u.includes('oauth2.googleapis.com'))
        return Response.json({ access_token: 'tok', expires_in: 3600 });
      if (u.endsWith('/sitemaps'))
        return Response.json({
          sitemap: [
            {
              path: 'https://eolian.app/sitemap.xml',
              errors: '0',
              warnings: '1',
              lastDownloaded: '2026-12-19T01:00:00Z',
            },
          ],
        });
      const dims = (calls.at(-1)!.body as { dimensions: string[] }).dimensions[0];
      if (dims === 'date') {
        return Response.json({
          rows: [
            { keys: ['2026-12-18'], clicks: 4, impressions: 100, ctr: 0.04, position: 8 },
            { keys: ['2026-12-17'], clicks: 6, impressions: 300, ctr: 0.02, position: 4 },
          ],
        });
      }
      return Response.json({
        rows: [
          {
            keys: [dims === 'query' ? 'cms for ai' : 'https://eolian.app/'],
            clicks: 3,
            impressions: 40,
            ctr: 0.075,
            position: 5.5,
          },
        ],
      });
    }) as unknown as typeof fetch;

    const s = await fetchGscSummary(cfg, 7, f, NOW);
    expect(s.range).toEqual({ from: '2026-12-12', to: '2026-12-18' });
    expect(s.totals).toMatchObject({ clicks: 10, impressions: 400 });
    expect(s.totals.ctr).toBeCloseTo(0.025);
    expect(s.totals.position).toBeCloseTo(5); // weighted by impressions
    expect(s.perDay).toHaveLength(7);
    expect(s.perDay.at(-1)).toMatchObject({ day: '2026-12-18', count: 4 });
    expect(s.queries[0]!.key).toBe('cms for ai');
    expect(s.sitemaps[0]).toMatchObject({ warnings: 1, errors: 0 });
    const apiCall = calls.find((c) => c.url.includes('/searchAnalytics/query'))!;
    expect(apiCall.url).toContain(encodeURIComponent('sc-domain:eolian.app'));
    expect(apiCall.auth).toBe('Bearer tok');
    // the access token is reused, not requested again
    expect(calls.filter((c) => c.url.includes('oauth2.googleapis.com'))).toHaveLength(1);
    await accessToken(cfg, f, NOW + 1000);
    expect(calls.filter((c) => c.url.includes('oauth2.googleapis.com'))).toHaveLength(1);
  });

  it('explains a missing permission', async () => {
    const { cfg } = await serviceAccount();
    const f = (async (url: string) =>
      String(url).includes('oauth2')
        ? Response.json({ access_token: 'x2', expires_in: 1 })
        : new Response('no', { status: 403 })) as unknown as typeof fetch;
    await expect(
      fetchGscSummary({ ...cfg, clientEmail: 'other@x.iam' }, 7, f, NOW),
    ).rejects.toThrow(/Add other@x.iam as a user/);
  });
});

describe('Cloudflare analytics', () => {
  const cfg = { token: 'tkn', zoneId: 'a'.repeat(32) };
  it('maps the GraphQL answer into days, totals and countries', async () => {
    let sent: { variables: Record<string, string> } | undefined;
    let auth = '';
    const f = (async (_u: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      auth = (init.headers as Record<string, string>).authorization!;
      return Response.json({
        data: {
          viewer: {
            zones: [
              {
                days: [
                  {
                    dimensions: { date: '2026-12-19' },
                    sum: {
                      requests: 100,
                      pageViews: 40,
                      bytes: 2048,
                      threats: 2,
                      cachedRequests: 60,
                      countryMap: [
                        { clientCountryName: 'CZ', requests: 70 },
                        { clientCountryName: 'US', requests: 30 },
                      ],
                    },
                    uniq: { uniques: 12 },
                  },
                  {
                    dimensions: { date: '2026-12-20' },
                    sum: {
                      requests: 50,
                      pageViews: 10,
                      bytes: 1024,
                      threats: 0,
                      cachedRequests: 20,
                      countryMap: [{ clientCountryName: 'US', requests: 50 }],
                    },
                    uniq: { uniques: 5 },
                  },
                ],
              },
            ],
          },
        },
      });
    }) as unknown as typeof fetch;
    const t = await fetchCfTraffic(cfg, 7, f, NOW);
    expect(auth).toBe('Bearer tkn');
    expect(sent!.variables).toMatchObject({
      zone: cfg.zoneId,
      from: '2026-12-14',
      to: '2026-12-20',
    });
    expect(t.totals).toEqual({ requests: 150, pageViews: 50, bytes: 3072, threats: 2, cached: 80 });
    expect(t.perDay).toHaveLength(7);
    expect(t.perDay.at(-1)).toMatchObject({ day: '2026-12-20', count: 50, uniques: 5 });
    expect(t.countries).toEqual([
      { country: 'US', requests: 80 },
      { country: 'CZ', requests: 70 },
    ]);
  });

  it('turns API failures into readable errors', async () => {
    const mk = (res: Response) => (async () => res) as unknown as typeof fetch;
    await expect(
      fetchCfTraffic(cfg, 7, mk(new Response('', { status: 403 })), NOW),
    ).rejects.toThrow(/Analytics > Read/);
    await expect(
      fetchCfTraffic(cfg, 7, mk(Response.json({ errors: [{ message: 'bad zone' }] })), NOW),
    ).rejects.toThrow(/bad zone/);
    await expect(
      fetchCfTraffic(cfg, 7, mk(Response.json({ data: { viewer: { zones: [] } } })), NOW),
    ).rejects.toThrow(/no data/);
  });
});
