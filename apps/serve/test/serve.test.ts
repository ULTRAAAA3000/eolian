import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  MemoryBlobStore,
  applyMigrations,
  createCore,
  type R2BucketLike,
  type SqlDatabase,
  type SqlStatement,
} from '@eolian/core';
import { handleFetch, handleScheduled, type Env } from '../src';
import { sitesDomainOf, slugFromHost } from '../src/host';

function sqliteD1(): SqlDatabase {
  const sqlite = new DatabaseSync(':memory:');
  const stmt = (sql: string, params: unknown[] = []): SqlStatement => ({
    bind: (...v) => stmt(sql, v),
    first: async <T>() => (sqlite.prepare(sql).get(...(params as never[])) as T) ?? null,
    run: async () => ({
      meta: { changes: Number(sqlite.prepare(sql).run(...(params as never[])).changes) },
    }),
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...(params as never[])) as T[] }),
  });
  return {
    prepare: (s) => stmt(s),
    async batch(list) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of list) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

/** R2-shaped wrapper over MemoryBlobStore. */
function fakeR2(store: MemoryBlobStore): R2BucketLike {
  return {
    put: (k, v) => store.put(k, v),
    get: async (k) => {
      const b = await store.get(k);
      return b
        ? {
            arrayBuffer: async () =>
              b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer,
          }
        : null;
    },
    delete: (k) => store.delete(k),
  };
}

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const blobs = new MemoryBlobStore();
  const env: Env = { CMS_DB: db, CMS_FILES: fakeR2(blobs), SITES_DOMAIN: 'sites.test' };
  const core = createCore({ db, blobs });
  const site = await core.createSite({ name: 'Cafe', accountId: 'acc' });
  const enc = (s: string) => new TextEncoder().encode(s);
  await core.writeDraft(site.id, [
    {
      path: 'index.html',
      content: enc(
        '<!doctype html><title>Cafe</title><meta name="description" content="d"><a href="menu">Menu</a>',
      ),
    },
    {
      path: 'menu.html',
      content: enc('<!doctype html><title>Menu</title><meta name="description" content="d">'),
    },
  ]);
  await core.publish(site.id, { message: 'v1', author: 'user' });
  return { env, core, db, site, host: `${site.slug}.sites.test` };
}

describe('slugFromHost', () => {
  it('accepts exactly one label under the sites domain', () => {
    expect(slugFromHost('Cafe-ab12.Sites.Test:443', 'sites.test')).toBe('cafe-ab12');
    expect(slugFromHost('sites.test', 'sites.test')).toBeNull();
    expect(slugFromHost('a.b.sites.test', 'sites.test')).toBeNull();
    expect(slugFromHost('evilsites.test', 'sites.test')).toBeNull();
    expect(slugFromHost('x.other.test', 'sites.test')).toBeNull();
    expect(slugFromHost('-x.sites.test', 'sites.test')).toBeNull();
    expect(slugFromHost(null, 'sites.test')).toBeNull();
  });
});

describe('serve worker', () => {
  it('serves the open draft at its preview address until it is published', async () => {
    const { env, core, site, host } = await world();
    const html = '<!doctype html><title>New</title><meta name="description" content="d">';
    await core.writeDraft(site.id, [
      { path: 'index.html', content: new TextEncoder().encode(html) },
    ]);
    const url = `https://${await core.previewLabel(site.id)}.sites.test/`;
    const res = await handleFetch(new Request(url), env);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>New</title>');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    const live = await handleFetch(new Request(`https://${host}/`), env);
    expect(await live.text()).toContain('<title>Cafe</title>');

    await core.publish(site.id, { message: 'v2', author: 'user' });
    const gone = await handleFetch(new Request(url), env);
    expect(gone.status).toBe(404);
    expect(await gone.text()).toContain('preview has ended');
  });

  it('serves the live version by hostname, with ETag and HEAD', async () => {
    const { env, host } = await world();
    const res = await handleFetch(new Request(`https://${host}/`), env);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>Cafe</title>');
    expect((await handleFetch(new Request(`https://${host}/menu`), env)).status).toBe(200);
    const etag = res.headers.get('etag')!;
    const again = await handleFetch(
      new Request(`https://${host}/`, { headers: { 'if-none-match': etag } }),
      env,
    );
    expect(again.status).toBe(304);
    const head = await handleFetch(new Request(`https://${host}/`, { method: 'HEAD' }), env);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect(
      (await handleFetch(new Request(`https://${host}/`, { method: 'POST' }), env)).status,
    ).toBe(405);
  });

  it('does not serve unknown hosts, unpublished, expired or suspended sites, or an unconfigured domain', async () => {
    const { env, core, db, host, site } = await world();
    expect((await handleFetch(new Request('https://nope.sites.test/'), env)).status).toBe(404);
    expect((await handleFetch(new Request('https://example.org/'), env)).status).toBe(404);
    expect(
      (await handleFetch(new Request(`https://${host}/`), { ...env, SITES_DOMAIN: undefined }))
        .status,
    ).toBe(404);
    const empty = await core.createSite({ name: 'Empty', accountId: 'a' });
    expect((await handleFetch(new Request(`https://${empty.slug}.sites.test/`), env)).status).toBe(
      404,
    );
    await db.prepare(`UPDATE sites SET expires_at = 1 WHERE id = ?`).bind(site.id).run();
    // cache window: a fresh isolate sees the change
    await new Promise((r) => setTimeout(r, 5_100));
    expect((await handleFetch(new Request(`https://${host}/`), env)).status).toBe(410);
  }, 15_000);

  it('runs the scheduled jobs (migrations, purge, live check) without a domain being reachable', async () => {
    const { env, db, site, core } = await world();
    await db.prepare(`UPDATE commits SET created_at = created_at - 120000`).run();
    const r = await handleScheduled(env);
    expect(r.verified).toMatchObject({ checked: 1, ok: 1 });
    expect(r.purged).toBe(0);
    const jobs = await core.admin.listJobs();
    expect(jobs.map((j) => j.job).sort()).toEqual([
      'abuse_scan',
      'collect_orphan_blobs',
      'live_check',
      'purge_analytics',
      'purge_auth_data',
      'purge_bookings',
      'purge_circle',
      'purge_expired_sites',
      'purge_quotes',
      'purge_transplants',
      'recheck_domains',
      'watch',
    ]);
    expect(jobs.every((j) => j.lastOk)).toBe(true);
    // only the run that did work left an event behind
    expect((await core.admin.listJobEvents()).map((e) => e.job)).toEqual(['live_check']);
    expect(
      (
        await db
          .prepare(`SELECT verify_state FROM commits WHERE site_id = ?`)
          .bind(site.id)
          .first<{ verify_state: string }>()
      )?.verify_state,
    ).toBe('ok');
  });
});

describe('visitor statistics', () => {
  it('counts pages a browser opens, not previews, prefetches, missing pages or assets', async () => {
    const { env, core, site, host } = await world();
    const open = (path: string, headers: Record<string, string> = {}) =>
      handleFetch(
        new Request(`https://${host}${path}`, {
          headers: {
            'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0',
            'cf-connecting-ip': '203.0.113.7',
            ...headers,
          },
        }),
        env,
      );
    await open('/?utm_source=flyer', { 'sec-fetch-dest': 'document' });
    await open('/menu.html');
    await open('/', { 'sec-fetch-dest': 'iframe' });
    await open('/', { 'sec-purpose': 'prefetch' });
    await open('/nope');
    await open('/sitemap.xml');
    const r = await core.analyticsReport(site.id);
    expect(r.pages).toEqual([
      { name: '/', count: 1 },
      { name: '/menu', count: 1 },
    ]);
    expect(r.visitors).toBe(1);
    expect(r.sources).toEqual([{ name: 'flyer', count: 1 }]);
  });
});

describe('custom domains', () => {
  it('serves a site on an active custom hostname only', async () => {
    const { env, core, site } = await world();
    await core.addDomain(site.id, 'www.cafe-shop.com');
    expect((await handleFetch(new Request('https://www.cafe-shop.com/'), env)).status).toBe(404);
    await new Promise((r) => setTimeout(r, 5_100)); // negative result is cached briefly
    const { token } = (await core.getDomain(site.id, 'www.cafe-shop.com'))!;
    await core.verifyDomain(site.id, 'www.cafe-shop.com', async () => [`eolian-verify=${token}`]);
    await core.updateDomain(site.id, 'www.cafe-shop.com', { status: 'active' });
    const res = await handleFetch(new Request('https://WWW.cafe-shop.com/'), env);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>Cafe</title>');
    // works even if no sites domain is configured
    const bare = { ...env, SITES_DOMAIN: undefined };
    expect((await handleFetch(new Request('https://www.cafe-shop.com/menu'), bare)).status).toBe(
      200,
    );
  }, 15_000);
});

describe('sites domain setting', () => {
  it('works without the variable and forgives pasted forms', () => {
    for (const v of [
      undefined,
      '',
      'nonsense',
      'eolian.fyi',
      'https://eolian.fyi/',
      '*.eolian.fyi',
    ])
      expect(sitesDomainOf(v)).toBe('eolian.fyi');
    expect(sitesDomainOf('sites.test')).toBe('sites.test');
  });

  it('serves a published site when SITES_DOMAIN is missing, and says why when it cannot', async () => {
    const db = sqliteD1();
    await applyMigrations(db);
    const blobs = new MemoryBlobStore();
    const core = createCore({ db, blobs });
    const env = { CMS_DB: db, CMS_FILES: fakeR2(blobs) } as Env;
    const site = await core.createSite({ name: 'Кафе' });
    const get = (host: string, scheme = 'https') =>
      handleFetch(new Request(`${scheme}://${host}/`), env);
    expect(await (await get('none-000000.eolian.fyi')).text()).toContain('no site at this address');
    const draft = await core.createSite({ name: 'Draft' });
    expect(await (await get(`${draft.slug}.eolian.fyi`)).text()).toContain('not been published');
    const html =
      '<html lang="en"><title>x</title><meta name="description" content="x"><h1>Hi</h1></html>';
    await core.writeDraft(site.id, [
      { path: 'index.html', content: new TextEncoder().encode(html) },
    ]);
    await core.publish(site.id, { message: 'v1', author: 'user' });
    const ok = await get(`${site.slug}.eolian.fyi`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain('Hi');
    const plain = await get(`${site.slug}.eolian.fyi`, 'http');
    expect(plain.status).toBe(301);
    expect(plain.headers.get('location')).toBe(`https://${site.slug}.eolian.fyi/`);
  });
});

describe('security: the bare sites domain', () => {
  it('leads to Eolian instead of an empty address', async () => {
    const { env } = await world();
    for (const host of ['sites.test', 'www.sites.test']) {
      const res = await handleFetch(new Request(`http://${host}/anything`), env);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('https://eolian.app/');
    }
  });
});

describe('the "Made with Eolian" line', () => {
  it('shows under a claimed site until the owner switches it off', async () => {
    const { env, core, site, host } = await world();
    const page = async () => (await handleFetch(new Request(`https://${host}/`), env)).text();
    expect(await page()).toContain('href="https://eolian.app/?ref=badge"');
    await core.setBadge(site.id, false);
    expect(await page()).not.toContain('data-eolian-badge');
  });

  it('is not added to an unclaimed site, which has the report line', async () => {
    const { env, core } = await world();
    const anon = await core.createSite({ name: 'Temp' });
    await core.writeDraft(anon.id, [
      {
        path: 'index.html',
        content: new TextEncoder().encode(
          '<!doctype html><title>T</title><meta name="description" content="d">',
        ),
      },
    ]);
    await core.publish(anon.id, { message: 'v1', author: 'user' });
    const html = await (
      await handleFetch(new Request(`https://${anon.slug}.sites.test/`), env)
    ).text();
    expect(html).toContain('data-eolian-report');
    expect(html).not.toContain('data-eolian-badge');
  });
});
