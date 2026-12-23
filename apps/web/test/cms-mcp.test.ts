import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { createCmsExtension } from '../src/lib/cms/mcp';
import { handleMcpRequest } from '../src/lib/doctor/mcp';
import { MemoryStore } from '../src/lib/doctor/store';
import { sqliteD1 } from './support';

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

describe('usage counters', () => {
  it('counts calls and errors per tool for the admin panel', async () => {
    const { call, core } = await harness();
    const c = await call('site_create', { name: 'Cafe' });
    const tok = c.structuredContent.siteToken;
    await call('draft_write', { site_token: tok, files: [{ path: 'index.html', content: HTML }] });
    await call('draft_write', { site_token: 'bad', files: [] });
    const s = await core.admin.mcpStats(3);
    expect(s.tools.find((t) => t.tool === 'site_create')).toMatchObject({ calls: 1, errors: 0 });
    expect(s.tools.find((t) => t.tool === 'draft_write')).toMatchObject({ calls: 2, errors: 1 });
  });
});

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

describe('public URL is always returned', () => {
  for (const [label, domain, base] of [
    ['sandbox /s/ URL without a sites domain', undefined, 'https://eolian.test/s/'],
    ['subdomain with a sites domain', 'sites.example', 'https://'],
  ] as const) {
    it(`site_create, publish and rollback return the ${label}`, async () => {
      const { call } = await harness(5, domain);
      const c = await call('site_create', { name: 'Cafe' });
      const slug = c.structuredContent.site.slug as string;
      const expected = domain ? `https://${slug}.${domain}/` : `${base}${slug}/`;
      expect(c.structuredContent.site.url).toBe(expected);
      expect(c.content[0].text).toContain(expected);
      const site_token = c.structuredContent.siteToken;
      await call('draft_write', { site_token, files: [{ path: 'index.html', content: HTML }] });
      const pub = await call('publish', { site_token, message: 'Launch' });
      expect(pub.structuredContent.url).toBe(expected);
      expect(pub.content[0].text).toContain(`Live: ${expected}`);
      await call('draft_write', {
        site_token,
        files: [{ path: 'index.html', content: HTML.replace('<title>', '<title>v2 ') }],
      });
      await call('publish', { site_token, message: 'Second' });
      const rb = await call('rollback', { site_token, seq: 1 });
      expect(rb.structuredContent.url).toBe(expected);
    });
  }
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

describe('security: rate limit cannot be bypassed with a JSON-RPC batch', () => {
  it('a batch of site_create calls still stops at the limit', async () => {
    const db = sqliteD1();
    await applyMigrations(db);
    const core = createCore({ db, blobs: new MemoryBlobStore() });
    const store = new MemoryStore();
    const ext = createCmsExtension({
      core,
      origin: 'https://eolian.test',
      store,
      createPolicy: { scope: 'c', limit: 2, windowSeconds: 3600 },
    });
    const batch = Array.from({ length: 10 }, (_, i) => ({
      jsonrpc: '2.0',
      id: i + 1,
      method: 'tools/call',
      params: { name: 'site_create', arguments: { name: `Spam ${i}` } },
    }));
    const res = await handleMcpRequest(
      new Request('https://eolian.test/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' },
        body: JSON.stringify(batch),
      }),
      { store },
      ext,
    );
    const out = (await res.json()) as { result: { isError?: boolean } }[];
    const created = out.filter((r) => !r.result.isError).length;
    expect(created).toBe(2);
  });
});

describe('connector directory requirements', () => {
  it('every tool has a title, a short name and all three safety hints', async () => {
    const { rpc } = await harness();
    const list = await rpc('tools/list', {});
    for (const t of list.result.tools) {
      expect(t.name.length, t.name).toBeLessThanOrEqual(64);
      expect(t.title, t.name).toBeTruthy();
      for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) {
        expect(typeof t.annotations[hint], `${t.name}.${hint}`).toBe('boolean');
      }
    }
  });
});

describe('security: what visitors wrote stays with the owner', () => {
  const inbox = (call: Awaited<ReturnType<typeof harness>>['call'], site_token: string) =>
    Promise.all(
      ['forms_inbox', 'booking_list', 'quote_list'].map((name) => call(name, { site_token })),
    );
  const refused = (r: { isError?: boolean; content: { text: string }[] }) =>
    !!r.isError && r.content[0]!.text.includes('cannot read what visitors wrote');

  it('cuts off tokens made before the site got its owner, and upload keys', async () => {
    const { call, core } = await harness();
    const c = await call('site_create', { name: 'Cafe' });
    const before = c.structuredContent.siteToken as string;
    const id = c.structuredContent.site.id as string;
    // Nobody owns the site yet: the agent that made it still works as before.
    for (const r of await inbox(call, before)) expect(refused(r)).toBe(false);

    const account = await core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
    await core.claimSite(await core.createClaimCode(id), account.id);
    for (const r of await inbox(call, before)) expect(refused(r)).toBe(true);
    // Drafting still works: publishing needs the owner anyway.
    const write = await call('draft_write', {
      site_token: before,
      files: [{ path: 'index.html', content: HTML }],
    });
    expect(write.isError).toBeFalsy();

    await new Promise((r) => setTimeout(r, 5));
    const after = await core.issueSiteToken(id, 'from the dashboard');
    for (const r of await inbox(call, after)) expect(refused(r)).toBe(false);
    const upload = await core.issueSiteToken(id, 'upload key', 60_000);
    for (const r of await inbox(call, upload)) expect(refused(r)).toBe(true);
  });
});
