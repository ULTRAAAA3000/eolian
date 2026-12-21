import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { createVault } from '../src/lib/extensions/vault';
import {
  callbackUri,
  disconnect,
  finishConnect,
  startConnect,
  type ExtensionDeps,
} from '../src/lib/extensions/flow';
import { extensionById } from '../src/lib/extensions/registry';
import { gladnodClient, Reconnect } from '../src/lib/extensions/gladnod/client';
import {
  addBanner,
  bannerOf,
  hostsOf,
  removeBanner,
  syncDomains,
} from '../src/lib/extensions/gladnod/sites';
import { configFromForm, previewStyle } from '../src/lib/extensions/gladnod/banner';
import { sqliteD1 } from './support';

const DASH = 'https://dash.eolian.test';
const def = extensionById('gladnod')!;

interface Call {
  url: string;
  method: string;
  auth: string | null;
  body: unknown;
}
/** A tiny fake of Gladnod's partner API. */
function fakeGladnod() {
  const calls: Call[] = [];
  const sites = new Map<string, Record<string, unknown>>();
  const f: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const auth = new Headers(init?.headers).get('authorization');
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: url.pathname, method, auth, body });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
    const p = url.pathname.replace('/api/partner/v1/eolian', '');
    if (p === '/token') {
      return body.code === 'good' &&
        body.redirect_uri === `${DASH}/dashboard/extensions/gladnod/callback`
        ? json({
            ok: true,
            token: 'gnp_secrettoken0123456789',
            account: { email: 'pat@x.com', name: 'Pat' },
          })
        : json({ error: 'The code is wrong or expired. Connect again.' }, 400);
    }
    if (auth !== 'Bearer gnp_secrettoken0123456789') return json({ error: 'Not connected.' }, 401);
    if (p === '/account')
      return json({
        account: { email: 'pat@x.com', name: 'Pat', plan: 'Beta', siteQuota: 3 },
        manageUrl: 'https://gladnod.cc/app',
        sites: [...sites.values()],
      });
    if (p === '/sites' && method === 'POST') {
      const s = {
        id: 'g1',
        key: 'abc2345678',
        name: body.domain,
        domain: body.domain,
        extraDomains: body.extraDomains,
        scriptUrl: 'https://gladnod.cc/s/abc2345678.js',
        snippet: '',
        manageUrl: '',
        settingsUrl: 'https://gladnod.cc/app/sites/g1/settings',
        publishedAt: 1,
        lastSeenAt: null,
      };
      sites.set(s.key, s);
      return json({
        ok: true,
        site: s,
        connection: { state: 'waiting', summary: 'Waiting', fix: null, lastSeenAt: null },
        week: { cur: {}, prev: {} },
        series: [],
        config: {},
      });
    }
    const m = /^\/sites\/([^/]+)(\/domains)?$/.exec(p);
    if (m && method === 'PUT' && m[2]) {
      sites.get(m[1]!).extraDomains = body.extraDomains;
      return json({ ok: true });
    }
    if (m && method === 'DELETE') {
      sites.delete(m[1]!);
      return json({ ok: true });
    }
    if (p === '/connection') return json({ ok: true });
    return json({ error: 'nope' }, 404);
  };
  return { f, calls, sites };
}

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const vault = (await createVault('a-long-random-worker-secret-0123456789'))!;
  const g = fakeGladnod();
  const d: ExtensionDeps = { core, vault, dash: DASH, fetch: g.f };
  const account = await core.upsertAccount({ googleSub: 'g1', email: 'a@x.com' });
  const site = await core.createSite({ name: 'Cafe', accountId: account.id });
  return { d, core, account, site, g };
}

describe('gladnod extension', () => {
  it('is available and sends people to Gladnod with our callback and their state', () => {
    expect(def.status).toBe('available');
    const url = new URL(
      def.connect!.authorizeUrl({
        state: 'st',
        redirectUri: callbackUri({ dash: DASH } as ExtensionDeps, def),
      }),
    );
    expect(url.origin + url.pathname).toBe('https://gladnod.cc/connect/eolian');
    expect(url.searchParams.get('state')).toBe('st');
    expect(url.searchParams.get('return')).toBe(`${DASH}/dashboard/extensions/gladnod/callback`);
  });

  it('connects through the callback and stores the token sealed, never in meta', async () => {
    const { d, core, account } = await world();
    const start = startConnect(
      new Request(`${DASH}/dashboard/extensions/gladnod/connect`, {
        method: 'POST',
        headers: { origin: DASH },
      }),
      d,
      def,
    );
    const cookie = start.headers.get('set-cookie')!.split(';')[0]!;
    const state = cookie.split('.')[1]!;
    const res = await finishConnect(
      new Request(`${DASH}/dashboard/extensions/gladnod/callback?state=${state}&code=good`, {
        headers: { cookie },
      }),
      d,
      def,
      account,
    );
    expect(res.headers.get('location')).toContain('installed=1');
    const row = await core.getExtensionConnection(account.id, 'gladnod');
    expect(row?.meta).toEqual({ label: 'pat@x.com' });
    expect(JSON.stringify(row)).not.toContain('secrettoken');
  });

  it('a wrong code ends on the error page, nothing stored', async () => {
    const { d, core, account } = await world();
    const start = startConnect(
      new Request(`${DASH}/x`, { method: 'POST', headers: { origin: DASH } }),
      d,
      def,
    );
    const cookie = start.headers.get('set-cookie')!.split(';')[0]!;
    const res = await finishConnect(
      new Request(`${DASH}/cb?state=${cookie.split('.')[1]}&code=bad`, { headers: { cookie } }),
      d,
      def,
      account,
    );
    expect(res.headers.get('location')).toContain('error=failed');
    expect(await core.getExtensionConnection(account.id, 'gladnod')).toBeNull();
  });
});

describe('banner on a site', () => {
  it('adds the banner, serves its script first in head, follows domains, and removes cleanly', async () => {
    const { core, site, g } = await world();
    const client = gladnodClient('gnp_secrettoken0123456789', g.f);
    await core.writeDraft(site.id, [
      {
        path: 'index.html',
        content: new TextEncoder().encode('<html><head></head><body>hi</body></html>'),
      },
    ]);
    await core.publish(site.id, { author: 'user', message: 'x' });

    const hosts = hostsOf(site, 'eolian.site', []);
    expect(hosts.primary).toBe(`${site.slug}.eolian.site`);
    await addBanner({ core, client }, site, hosts);
    expect(g.calls.find((c) => c.method === 'POST' && c.url.endsWith('/sites'))?.body).toEqual({
      domain: hosts.primary,
      extraDomains: [],
    });
    const page = new TextDecoder().decode((await core.serve(site.id, '/')).body!);
    expect(page).toContain(
      '<head><script src="https://gladnod.cc/s/abc2345678.js" data-eolian-ext="gladnod"></script>',
    );

    // found again by its address
    const info = await client.account();
    const banner = bannerOf(info.sites, hosts)!;
    expect(banner.key).toBe('abc2345678');
    expect(bannerOf(info.sites, hostsOf(site, undefined, []))).toBeNull();

    // a custom domain that went live is passed on
    const withCustom = { primary: hosts.primary, extras: ['cafe.example.org'] };
    expect(await syncDomains(client, banner, withCustom)).toBe(true);
    expect(g.sites.get('abc2345678').extraDomains).toEqual(['cafe.example.org']);
    expect(await syncDomains(client, banner, withCustom)).toBe(false);

    await removeBanner({ core, client }, site, banner.key);
    expect(g.sites.size).toBe(0);
    expect(new TextDecoder().decode((await core.serve(site.id, '/')).body!)).not.toContain(
      'gladnod',
    );
  });

  it('refuses a script address outside gladnod.cc and works without a sites domain only by saying no', async () => {
    const { core, site } = await world();
    const evil: typeof fetch = async () =>
      new Response(JSON.stringify({ site: { scriptUrl: 'https://evil.example/x.js' } }), {
        status: 200,
      });
    const client = gladnodClient('gnp_secrettoken0123456789', evil);
    await expect(
      addBanner({ core, client }, site, { primary: 'a.eolian.site', extras: [] }),
    ).rejects.toThrow(/unexpected script/);
    expect(await core.headScriptsOf(site.id)).toEqual([]);
    await expect(addBanner({ core, client }, site, hostsOf(site, undefined, []))).rejects.toThrow(
      /sites domain/,
    );
  });
});

describe('disconnect', () => {
  it('stops every banner script, tells Gladnod, and deletes the key', async () => {
    const { d, core, account, site, g } = await world();
    const sealed = await d.vault.seal(account.id, 'gladnod', 'gnp_secrettoken0123456789');
    await core.setExtensionConnection(account.id, 'gladnod', { sealed });
    await core.setHeadScript(site.id, 'gladnod', 'https://gladnod.cc/s/abc2345678.js');
    expect(await disconnect(d, def, account)).toBe(true);
    expect(await core.headScriptsOf(site.id)).toEqual([]);
    expect(
      g.calls.some(
        (c) =>
          c.method === 'DELETE' &&
          c.url.endsWith('/connection') &&
          c.auth === 'Bearer gnp_secrettoken0123456789',
      ),
    ).toBe(true);
    expect(await core.getExtensionConnection(account.id, 'gladnod')).toBeNull();
  });

  it('still disconnects when Gladnod is down', async () => {
    const { d, core, account } = await world();
    d.fetch = async () => {
      throw new Error('offline');
    };
    const sealed = await d.vault.seal(account.id, 'gladnod', 'gnp_secrettoken0123456789');
    await core.setExtensionConnection(account.id, 'gladnod', { sealed });
    expect(await disconnect(d, def, account)).toBe(true);
  });
});

describe('client', () => {
  it('turns a 401 into "connect again" and keeps Gladnod\'s own error words', async () => {
    const g = fakeGladnod();
    await expect(gladnodClient('gnp_wrong', g.f).account()).rejects.toBeInstanceOf(Reconnect);
    await expect(gladnodClient('gnp_secrettoken0123456789', g.f).site('missing')).rejects.toThrow(
      'nope',
    );
  });
});

describe('banner form', () => {
  const current = {
    mode: 'optin',
    layout: 'box',
    position: 'left',
    theme: 'light',
    accent: '#1D1A5C',
    radius: 16,
    lang: 'auto',
    texts: { de: { title: 'Hallo' } },
    categories: { preferences: true, analytics: true, marketing: true },
    policyUrl: '',
    gcm: true,
    ms: true,
    gpc: true,
    block: false,
    google: true,
    elsewhere: 'notice',
    css: 'p{}',
    reopen: true,
    icon: true,
    expiryDays: 182,
  } as never;
  it('carries over what the form does not show and reads checkboxes', () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({
      mode: 'auto',
      elsewhere: 'none',
      lang: 'de',
      expiryDays: '90',
      layout: 'bar',
      position: 'right',
      theme: 'dark',
      accent: '#ff0000',
      radius: '4',
      title: 'Cookies',
      body: '',
      policyUrl: 'https://x.com/p',
      cat_analytics: 'on',
      gcm: 'on',
    }))
      f.set(k, v);
    const c = configFromForm(f, current) as Record<string, unknown>;
    expect(c).toMatchObject({
      mode: 'auto',
      elsewhere: 'none',
      lang: 'de',
      expiryDays: 90,
      layout: 'bar',
      theme: 'dark',
      accent: '#ff0000',
      radius: 4,
      gcm: true,
      gpc: false,
      block: false,
      reopen: false,
    });
    expect(c.categories).toEqual({ preferences: false, analytics: true, marketing: false });
    expect(c.texts).toEqual({ de: { title: 'Hallo' }, en: { title: 'Cookies' } });
    expect(c.css).toBe('p{}');
    expect(c.google).toBe(true);
  });
  it('the preview never trusts a colour', () => {
    const s = previewStyle({ ...(current as object), accent: 'red;background:url(x)' } as never);
    expect(JSON.stringify(s)).not.toContain('url(x)');
  });
});
