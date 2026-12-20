import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  MemoryBlobStore,
  applyMigrations,
  createCore,
  type SqlDatabase,
  type SqlStatement,
} from '@eolian/core';
import { createCmsExtension } from '../src/lib/cms/mcp';
import { handleMcpRequest } from '../src/lib/doctor/mcp';
import { MemoryStore } from '../src/lib/doctor/store';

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

async function harness(createLimit = 5, sitesDomain?: string) {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const store = new MemoryStore();
  const ext = createCmsExtension({
    core,
    origin: 'https://eolian.test',
    sitesDomain,
    store,
    createPolicy: { scope: 'c', limit: createLimit, windowSeconds: 3600 },
  });
  let n = 0;
  const rpc = async (method: string, params: unknown, headers: Record<string, string> = {}) => {
    const res = await handleMcpRequest(
      new Request('https://eolian.test/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
      }),
      { store },
      ext,
    );
    return (await res.json()) as { result?: any; error?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const call = (name: string, args: Record<string, unknown>, headers?: Record<string, string>) =>
    rpc('tools/call', { name, arguments: args }, headers).then((r) => r.result);
  return { core, rpc, call };
}

const HTML = '<!doctype html><title>Cafe</title><meta name="description" content="x"><h1>Hi</h1>';

describe('site addresses', () => {
  it('uses <slug>.<sites domain> when configured', async () => {
    const { call } = await harness(5, 'sites.example');
    const c = await call('site_create', { name: 'Cafe' });
    const tok = c.structuredContent.siteToken;
    await call('draft_write', { site_token: tok, files: [{ path: 'index.html', content: HTML }] });
    const pub = await call('publish', { site_token: tok, message: 'Launch' });
    expect(pub.content[0].text).toContain(
      `https://${c.structuredContent.site.slug}.sites.example/`,
    );
  });
});

describe('CMS tools on /mcp', () => {
  it('lists Doctor and CMS tools together; every CMS tool but site_create asks for a token', async () => {
    const { rpc } = await harness();
    const tools = (await rpc('tools/list', {})).result.tools as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['doctor_check', 'site_create', 'publish']));
    for (const t of tools.filter(
      (x) => !x.name.startsWith('doctor_') && x.name !== 'site_create',
    )) {
      expect(t.inputSchema.properties.site_token).toBeDefined();
    }
  });

  it('anonymous publish end to end, with the token as an argument or as Bearer', async () => {
    const { call, core } = await harness();
    const created = await call('site_create', { name: 'Cafe' });
    const token = created.structuredContent.siteToken as string;
    expect(token).toMatch(/^eol_/);

    expect((await call('files_list', {})).isError).toBe(true); // no token
    expect((await call('files_list', { site_token: 'eol_wrong' })).isError).toBe(true);

    await call('draft_write', {
      site_token: token,
      files: [{ path: 'index.html', content: HTML }],
    });
    const pub = await call('publish', { site_token: token, message: 'Launch' });
    expect(pub.isError).toBeFalsy();
    expect(pub.content[0].text).toContain('https://eolian.test/s/');

    // Bearer works too
    const hist = await call('history', {}, { authorization: `Bearer ${token}` });
    expect(hist.content[0].text).toContain('Launch');

    const slug = created.structuredContent.site.slug as string;
    const site = await core.getSiteBySlug(slug);
    expect((await core.serve(site!.id, '/')).status).toBe(200);
  });

  it('keeps sites apart: a token only opens its own site', async () => {
    const { call } = await harness();
    const a = (await call('site_create', { name: 'A' })).structuredContent;
    const b = (await call('site_create', { name: 'B' })).structuredContent;
    const res = await call('files_list', { site_token: a.siteToken, site: b.site.id });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('does not give access');
  });

  it('rate-limits site creation per client', async () => {
    const { call } = await harness(2);
    expect((await call('site_create', { name: 'one' })).isError).toBeFalsy();
    expect((await call('site_create', { name: 'two' })).isError).toBeFalsy();
    const third = await call('site_create', { name: 'three' });
    expect(third.isError).toBe(true);
    expect(third.content[0].text).toContain('Too many');
  });

  it('still blocks publishing a broken draft over MCP', async () => {
    const { call } = await harness();
    const { siteToken } = (await call('site_create', { name: 'X' })).structuredContent;
    await call('draft_write', {
      site_token: siteToken,
      files: [
        { path: 'index.html', content: HTML.replace('<h1>Hi</h1>', '<a href="/nope">x</a>') },
      ],
    });
    const r = await call('publish', { site_token: siteToken, message: 'try' });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('C-001');
  });
});
