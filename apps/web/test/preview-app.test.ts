import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { createCmsExtension } from '../src/lib/cms/mcp';
import { APP_MIME_TYPE, PREVIEW_APP_URI, VIEW_KEY } from '../src/lib/cms/preview-app';
import { handleMcpRequest } from '../src/lib/doctor/mcp';
import { MemoryStore } from '../src/lib/doctor/store';
import { sqliteD1 } from './support';

async function harness() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const store = new MemoryStore();
  const ext = createCmsExtension({
    core,
    origin: 'https://eolian.test',
    sitesDomain: 'sites.example',
    store,
  });
  const rpc = async (method: string, params: unknown) => {
    const res = await handleMcpRequest(
      new Request('https://eolian.test/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
      { store },
      ext,
    );
    return (await res.json()) as { result?: any; error?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const call = (name: string, args: Record<string, unknown>) =>
    rpc('tools/call', { name, arguments: args }).then((r) => r.result);
  return { core, rpc, call };
}

const HTML = '<!doctype html><title>Cafe</title><meta name="description" content="x"><h1>Hi</h1>';

describe('draft card (MCP Apps)', () => {
  it('announces the card on draft_preview and publish, and serves it', async () => {
    const { rpc } = await harness();
    const init = await rpc('initialize', { protocolVersion: '2025-06-18' });
    expect(init.result.capabilities.resources).toEqual({});
    const { tools } = (await rpc('tools/list', {})).result;
    const carded = tools.filter((t: { _meta?: unknown }) => t._meta).map((t: any) => t.name); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(carded.sort()).toEqual(['draft_preview', 'publish']);
    const listed = (await rpc('resources/list', {})).result.resources;
    expect(listed).toEqual([{ uri: PREVIEW_APP_URI, name: 'Draft card', mimeType: APP_MIME_TYPE }]);
    const [page] = (await rpc('resources/read', { uri: PREVIEW_APP_URI })).result.contents;
    expect(page.text).toContain('ui/initialize');
    expect(page.text).not.toContain('tools/call');
    expect((await rpc('resources/read', { uri: 'ui://eolian/other' })).error.code).toBe(-32002);
  });

  it('gives the card a review link only when the owner has to approve', async () => {
    const { core, call } = await harness();
    const made = await call('site_create', { name: 'Cafe' });
    const site_token = made.structuredContent.siteToken;
    const files = [{ path: 'index.html', content: HTML }];
    await call('draft_write', { site_token, files });
    const direct = await call('publish', { site_token, message: 'Launch' });
    expect(direct._meta[VIEW_KEY]).toMatchObject({ state: 'published', site: 'Cafe' });

    const account = await core.upsertAccount({
      googleSub: 'g1',
      email: 'o@example.com',
    });
    await core.claimSite(await core.createClaimCode(made.structuredContent.site.id), account.id);
    await call('draft_write', {
      site_token,
      files: [{ path: 'index.html', content: `${HTML}<p>New</p>` }],
    });
    const seen = await call('draft_preview', { site_token });
    expect(seen._meta[VIEW_KEY]).toMatchObject({
      state: 'draft',
      changes: [{ path: 'index.html', change: 'modified' }],
      reviewUrl: expect.stringContaining('/review'),
      previewUrl: expect.stringMatching(/^https:\/\/preview--/),
    });
    const asked = await call('publish', { site_token, message: 'New line' });
    expect(asked._meta[VIEW_KEY]).toMatchObject({ state: 'waiting' });
    expect(asked.structuredContent.status).toBe('awaiting_approval');
  });
});
