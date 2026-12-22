import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryBlobStore,
  applyMigrations,
  createCore,
  type R2BucketLike,
  type SqlDatabase,
  type SqlStatement,
} from '@eolian/core';
import { handleFetch, handleScheduled, type Env } from '../src';
import { raiseAlerts } from '../src/alerts';
import { cached, isShared } from '../src/cache';

/** Real SQL on node:sqlite, counting the statements run and able to fail like an outage. */
function sqliteD1() {
  const sqlite = new DatabaseSync(':memory:');
  const seen = { statements: 0, down: false };
  const run = <T>(go: () => T): T => {
    seen.statements++;
    if (seen.down) throw new Error('D1_ERROR: unavailable');
    return go();
  };
  const stmt = (sql: string, params: unknown[] = []): SqlStatement => ({
    bind: (...v) => stmt(sql, v),
    first: async <T>() => run(() => (sqlite.prepare(sql).get(...(params as never[])) as T) ?? null),
    run: async () =>
      run(() => ({
        meta: { changes: Number(sqlite.prepare(sql).run(...(params as never[])).changes) },
      })),
    all: async <T>() =>
      run(() => ({ results: sqlite.prepare(sql).all(...(params as never[])) as T[] })),
  });
  const db: SqlDatabase = {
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
  return { db, seen };
}

function fakeR2(store: MemoryBlobStore, seen = { reads: 0 }): R2BucketLike {
  return {
    put: (k, v) => store.put(k, v),
    get: async (k) => {
      seen.reads++;
      const b = await store.get(k);
      return b ? { arrayBuffer: async () => b.slice().buffer as ArrayBuffer } : null;
    },
    delete: (k) => store.delete(k),
  };
}

/** What the Workers Cache API does, as far as the Worker relies on it. */
function fakeCache() {
  const stored = new Map<string, Response>();
  return {
    stored,
    match: async (key: Request) => stored.get(key.url)?.clone(),
    put: async (key: Request, res: Response) => void stored.set(key.url, res),
  };
}

const enc = (s: string) => new TextEncoder().encode(s);
const page = (title: string, body = '') =>
  `<!doctype html><html><head><title>${title}</title><meta name="description" content="d"></head><body>${body}</body></html>`;

let cache: ReturnType<typeof fakeCache>;
beforeEach(() => {
  cache = fakeCache();
  (globalThis as { caches?: unknown }).caches = { default: cache };
});
afterEach(() => {
  delete (globalThis as { caches?: unknown }).caches;
});

async function world(owner: string | null = 'acc') {
  const { db, seen } = sqliteD1();
  await applyMigrations(db);
  const blobs = new MemoryBlobStore();
  const r2 = { reads: 0 };
  const env: Env = { CMS_DB: db, CMS_FILES: fakeR2(blobs, r2), SITES_DOMAIN: 'sites.test' };
  const core = createCore({ db, blobs });
  const site = await core.createSite({ name: 'Cafe', accountId: owner ?? undefined });
  const put = async (files: Record<string, string>) => {
    await core.writeDraft(
      site.id,
      Object.entries(files).map(([path, text]) => ({ path, content: enc(text) })),
    );
    return core.publish(site.id, { message: 'v', author: 'user' });
  };
  await put({ 'index.html': page('Cafe', 'first'), 'menu.css': 'body{}' });
  const get = async (path = '/', headers: Record<string, string> = {}) => {
    const waits: Promise<unknown>[] = [];
    const res = await handleFetch(
      new Request(`https://${site.slug}.sites.test${path}`, { headers }),
      env,
      { waitUntil: (p) => waits.push(p) },
    );
    await Promise.all(waits);
    return res;
  };
  return { env, core, db, seen, r2, blobs, site, put, get };
}

describe('edge cache', () => {
  it('answers a second visit with one query and no file read', async () => {
    const { get, seen, r2 } = await world();
    const first = await get('/menu.css?v=1');
    seen.statements = 0;
    r2.reads = 0;
    const second = await get('/menu.css?utm_source=x');
    expect(await second.text()).toBe(await first.text());
    expect(seen.statements).toBe(1);
    expect(r2.reads).toBe(0);
    for (const name of ['content-type', 'etag', 'cache-control', 'x-content-type-options'])
      expect(second.headers.get(name)).toBe(first.headers.get(name));
    expect(second.headers.get('cache-control')).toContain('s-maxage=300');
    second.headers.forEach((_, name) => expect(name).not.toContain('x-eolian'));
  });

  it('answers 304, also to the weak etag a compressing edge hands out', async () => {
    const { get } = await world();
    const etag = (await get()).headers.get('etag')!;
    for (const tag of [etag, `W/${etag}`]) {
      const again = await get('/', { 'if-none-match': tag });
      expect(again.status).toBe(304);
      expect(await again.text()).toBe('');
    }
  });

  it('shows a publish and a rollback at once', async () => {
    const { get, put, core, site } = await world();
    expect(await (await get()).text()).toContain('first');
    const v1 = (await core.history(site.id)).commits[0]!;
    await put({ 'index.html': page('Cafe', 'second') });
    expect(await (await get()).text()).toContain('second');
    await core.rollback(site.id, { toCommitId: v1.id, author: 'user' });
    expect(await (await get()).text()).toContain('first');
  });

  it('stops serving a suspended site at once, cached or not', async () => {
    const { get, db, site } = await world();
    expect((await get()).status).toBe(200);
    await db.prepare(`UPDATE sites SET status = 'suspended' WHERE id = ?`).bind(site.id).run();
    const res = await get();
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('This site is not available.');
  });

  it('follows a cookie banner being added and removed', async () => {
    const { get, core, site } = await world();
    await get();
    await core.setHeadScript(site.id, 'gladnod', 'https://cdn.example.com/banner.js');
    expect(await (await get()).text()).toContain('banner.js');
    await core.removeHeadScript(site.id, 'gladnod');
    expect(await (await get()).text()).not.toContain('banner.js');
  });

  it('follows a changed fact of Canon', async () => {
    const { get, put, core, site } = await world();
    await put({ 'index.html': page('Cafe', '<p data-fact="phone">000</p>') });
    const facts = (value: string) =>
      core.setFact(site.id, { id: 'phone', type: 'phone', label: 'Phone', value });
    await facts('+420 111 111 111');
    expect(await (await get()).text()).toContain('111 111 111');
    await facts('+420 222 222 222');
    expect(await (await get()).text()).toContain('222 222 222');
  });

  it('keeps Markdown and HTML apart', async () => {
    const { get } = await world();
    await get();
    const md = await get('/', { accept: 'text/markdown' });
    expect(md.headers.get('content-type')).toContain('text/markdown');
    expect((await get('/', { accept: 'text/markdown' })).headers.get('vary')).toBe('Accept');
    expect((await get()).headers.get('content-type')).toContain('text/html');
  });

  it('drops the report line as soon as the site is claimed', async () => {
    const { get, core, site, db } = await world(null);
    expect(await (await get()).text()).toContain('/report?site=');
    await db
      .prepare(
        `UPDATE sites SET account_id = 'acc', status = 'claimed', expires_at = NULL WHERE id = ?`,
      )
      .bind(site.id)
      .run();
    expect(await (await get()).text()).not.toContain('/report?site=');
    expect((await core.getSite(site.id)).accountId).toBe('acc');
  });

  it('does not keep missing pages', async () => {
    const { get } = await world();
    expect((await get('/nope')).status).toBe(404);
    expect(cache.stored.size).toBe(0);
  });

  it('never keeps an answer made for one person', async () => {
    const answer = (headers: Record<string, string>) =>
      cached({
        cache,
        key: new Request('https://sites.test/__edge/x'),
        ttl: 60,
        ifNoneMatch: null,
        render: async () => ({ status: 200, headers, body: enc('members only') }),
        stillCurrent: async () => true,
      });
    await answer({ 'cache-control': 'private, no-store' });
    await answer({ 'cache-control': 'public, max-age=0', 'set-cookie': 'a=b' });
    await answer({});
    expect(cache.stored.size).toBe(0);
    await answer({ 'cache-control': 'public, max-age=0, s-maxage=300, must-revalidate' });
    expect(cache.stored.size).toBe(1);
    expect(isShared({ 'cache-control': 'public, no-cache' })).toBe(false);
  });

  it('never stores a draft preview', async () => {
    const { get, core, env, site } = await world();
    await get();
    const before = cache.stored.size;
    await core.writeDraft(site.id, [
      { path: 'index.html', content: enc(page('Cafe', 'secret draft')) },
    ]);
    const label = await core.previewLabel(site.id);
    const res = await handleFetch(new Request(`https://${label}.sites.test/`), env);
    expect(await res.text()).toContain('secret draft');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await (await get()).text()).toContain('first');
    expect(cache.stored.size).toBe(before);
  });

  it('refuses an unsafe draft every time it is asked for, and sends the bare domain home', async () => {
    const { core, env, site } = await world();
    await core.writeDraft(site.id, [
      {
        path: 'index.html',
        content: enc(
          page(
            'PayPal',
            '<h1>PayPal</h1><form action="https://evil.example/x"><input type="email"><input type="password"></form>',
          ),
        ),
      },
    ]);
    const label = await core.previewLabel(site.id);
    for (let n = 0; n < 2; n++) {
      const res = await handleFetch(new Request(`https://${label}.sites.test/`), env);
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    const home = await handleFetch(new Request('https://sites.test/__edge/x'), env);
    expect(home.status).toBe(302);
    expect(cache.stored.size).toBe(0);
  });

  it('does not keep a page of a site that changed while it was made', async () => {
    const { get, put, core, site, blobs } = await world();
    const read = blobs.get.bind(blobs);
    let once = true;
    blobs.get = async (key) => {
      const bytes = await read(key);
      if (once) {
        once = false;
        await put({ 'index.html': page('Cafe', 'second') });
      }
      return bytes;
    };
    await get();
    expect(cache.stored.size).toBe(0);
    expect(await (await get()).text()).toContain('second');
    expect((await core.getSite(site.id)).liveCommitId).toBeTruthy();
  });

  it('keeps sites and domains apart', async () => {
    const { get, env, core } = await world();
    await get();
    const other = await core.createSite({ name: 'Other', accountId: 'acc' });
    await core.writeDraft(other.id, [{ path: 'index.html', content: enc(page('Other', 'mine')) }]);
    await core.publish(other.id, { message: 'v', author: 'user' });
    const res = await handleFetch(new Request(`https://${other.slug}.sites.test/`), env);
    expect(await res.text()).toContain('mine');
    expect(cache.stored.size).toBe(2);
  });

  it('counts visits answered from the cache', async () => {
    const { get, core, site } = await world();
    const visit = { 'user-agent': 'Mozilla/5.0 (X11) Firefox', 'cf-connecting-ip': '1.2.3.4' };
    await get('/', visit);
    await get('/', visit);
    expect((await core.analyticsReport(site.id)).views).toBe(2);
  });

  it('keeps cached pages up through a short database outage', async () => {
    const { get, seen } = await world();
    await get();
    seen.down = true;
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('first');
  });

  it('serves without a cache that fails', async () => {
    const { get } = await world();
    cache.match = async () => {
      throw new Error('cache down');
    };
    expect((await get()).status).toBe(200);
  });
});

describe('cron', () => {
  const at = (minute: number) => minute * 60_000;
  const jobs = async (core: Awaited<ReturnType<typeof world>>['core']) =>
    (await core.admin.listJobs()).map((j) => j.job);

  it('runs heavy cleanups on their own minutes only', async () => {
    const { env, core } = await world();
    await handleScheduled(env, at(60 * 1000 + 2));
    expect(await jobs(core)).toContain('live_check');
    expect(await jobs(core)).not.toContain('purge_analytics');
    expect(await jobs(core)).not.toContain('collect_orphan_blobs');
    await handleScheduled(env, at(60 * 1000 + 27));
    expect(await jobs(core)).toContain('purge_analytics');
  });

  it('copies files and the database when a backup bucket is bound', async () => {
    const { env } = await world();
    const backup = new MemoryBlobStore();
    env.CMS_BACKUP = fakeR2(backup);
    const original = Date.now;
    Date.now = () => original() + 120_000;
    try {
      await handleScheduled(env);
    } finally {
      Date.now = original;
    }
    const keys = [...backup.map.keys()];
    expect(keys.some((k) => k.endsWith('manifest.json'))).toBe(true);
    expect(keys.some((k) => !k.startsWith('db/'))).toBe(true);
  });

  it('goes on after a failing job, then reports the run as failed', async () => {
    const { env, core } = await world();
    env.CMS_BACKUP = {
      put: async () => {
        throw new Error('bucket is gone');
      },
      get: async () => null,
      delete: async () => {},
    };
    await expect(handleScheduled(env)).rejects.toThrow('backup_database');
    expect(await jobs(core)).toContain('live_check');

    const sent: { to: string; text: string }[] = [];
    const mailer = {
      send: async (m: { to: string; text: string }) => {
        sent.push(m);
        return { status: 'sent' as const };
      },
    };
    env.ALERT_EMAIL = 'owner@example.com';
    // One failure is not worth a letter, two are.
    expect(await raiseAlerts(env, core, mailer)).toEqual({ sent: 0 });
    await expect(handleScheduled(env)).rejects.toThrow();
    expect(await raiseAlerts(env, core, mailer)).toEqual({ sent: 1 });
    expect(sent[0]!.text).toContain('backup_database');
    // Not again for a day.
    expect(await raiseAlerts(env, core, mailer)).toEqual({ sent: 0 });
  });
});
