import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { zip } from '../../../packages/core/test/zip-helper';
import { createCmsExtension } from '../src/lib/cms/mcp';
import { handleMcpRequest } from '../src/lib/doctor/mcp';
import { MemoryStore } from '../src/lib/doctor/store';
import { archiveUrl, parseGitUrl } from '../src/lib/import/git';
import { handleDeploy } from '../src/lib/import/http';
import { sqliteD1 } from './support';

const page = (body: string) =>
  `<!doctype html><title>Cafe</title><meta name="description" content="x"><h1>${body}</h1>`;

const repos: Record<string, Record<string, string>> = {
  'https://codeload.github.com/ann/site/zip/HEAD': { 'site-main/index.html': page('Hi') },
  'https://codeload.github.com/ann/app/zip/HEAD': {
    'app-main/package.json': '{"scripts":{"build":"vite build"},"devDependencies":{"vite":"6"}}',
  },
};
const fetchImpl = (async (url: string) => {
  const files = repos[url];
  return files
    ? new Response(zip(files) as BodyInit, { headers: { 'content-type': 'application/zip' } })
    : new Response('404', { status: 404 });
}) as unknown as typeof fetch;

async function harness() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const store = new MemoryStore();
  const deploy = (body: Uint8Array | null, query = '', token?: string) =>
    handleDeploy(
      new Request(`https://eolian.test/api/deploy${query}`, {
        method: 'POST',
        headers: token ? { authorization: `Bearer ${token}` } : {},
        body: body as BodyInit | null,
      }),
      {
        core,
        store,
        fetchImpl,
        liveUrl: (s) => `https://${s.slug}.sites.test/`,
        claimUrl: (c) => `https://dash.test/claim?c=${c}`,
        reviewUrl: (s) => `https://dash.test/dashboard/${s.id}/review`,
      },
    );
  const ext = createCmsExtension({ core, origin: 'https://eolian.test', store, fetchImpl });
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await handleMcpRequest(
      new Request('https://eolian.test/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      }),
      { store },
      ext,
    );
    return ((await res.json()) as { result: any }).result; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { core, deploy, call };
}

describe('repository links', () => {
  it('builds download addresses only for GitHub and GitLab', () => {
    const at = (u: string) => archiveUrl(parseGitUrl(u));
    expect(at('github.com/ann/site.git')).toBe('https://codeload.github.com/ann/site/zip/HEAD');
    expect(parseGitUrl('https://github.com/ann/site/tree/dev/web/app')).toMatchObject({
      ref: 'dev',
      subdir: 'web/app',
    });
    expect(at('https://gitlab.com/g/sub/site/-/tree/main')).toBe(
      'https://gitlab.com/g/sub/site/-/archive/main/site-main.zip',
    );
    for (const bad of [
      'https://evil.test/a/b',
      'https://github.com.evil.test/a/b',
      'https://github.com/a',
      'file:///etc/passwd',
      'https://github.com/a/b/tree/..%2f..',
    ]) {
      expect(() => parseGitUrl(bad), bad).toThrow();
    }
  });
});

describe('POST /api/deploy', () => {
  it('makes a claimable site from an upload, then updates it with its token', async () => {
    const { deploy, core } = await harness();
    const first = await deploy(zip({ 'index.html': page('One') }));
    expect(first.status).toBe(200);
    const a = (await first.json()) as Record<string, string>;
    expect(a.url).toContain('.sites.test/');
    expect(a.claimUrl).toContain('/claim?c=');
    expect(a.siteToken).toMatch(/^eol_/);

    const second = await deploy(zip({ 'index.html': page('Two') }), '', a.siteToken);
    const b = (await second.json()) as Record<string, unknown>;
    expect(b).toMatchObject({ url: a.url, version: 2 });
    expect(b.siteToken).toBeUndefined();
    const site = await core.siteForToken(a.siteToken!);
    expect(new TextDecoder().decode(await core.readFile(site!.id, 'index.html'))).toContain('Two');
  });

  it('refuses bad uploads without leaving a site behind', async () => {
    const { deploy, core } = await harness();
    const blocked = await deploy(zip({ 'index.html': page('<a href="gone.html">x</a>') }));
    expect(blocked.status).toBe(422);
    expect(await blocked.json()).toMatchObject({ findings: [{ code: 'C-001' }] });
    const source = await deploy(null, '?git=https://github.com/ann/app');
    expect(await source.json()).toMatchObject({ needsBuild: { output: 'dist' } });
    expect((await deploy(new Uint8Array())).status).toBe(422);
    expect((await deploy(zip({ 'index.html': page('x') }), '', 'eol_nope')).status).toBe(401);
    expect((await core.admin.overview()).sites.total).toBe(0);
  });
});

describe('import_site over MCP', () => {
  it('publishes a repository and returns the link, claim link and token', async () => {
    const { call } = await harness();
    const r = await call('import_site', { git_url: 'https://github.com/ann/site' });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent.message).toContain(r.structuredContent.claimUrl);
    expect(r.structuredContent.siteToken).toMatch(/^eol_/);

    const again = await call('import_site', {
      git_url: 'https://github.com/ann/site',
      site_token: r.structuredContent.siteToken,
    });
    expect(again.structuredContent.site).toEqual(r.structuredContent.site);
    const other = await call('import_site', {
      git_url: 'https://github.com/ann/site',
      site: r.structuredContent.site.id,
    });
    expect(other.isError).toBe(true);
  });

  it('answers a source project with the GitHub workflow', async () => {
    const { call } = await harness();
    const r = await call('import_site', { git_url: 'https://github.com/ann/app' });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.message).toContain('secrets.EOLIAN_TOKEN');
  });

  it('gives a one-hour upload command for a site', async () => {
    const { call } = await harness();
    const c = await call('site_create', { name: 'Cafe' });
    const r = await call('upload_key', { site_token: c.structuredContent.siteToken });
    expect(r.structuredContent.command).toContain('/api/deploy');
  });
});

describe('uploads to a site that has an owner', () => {
  it('wait for the owner instead of going live, and a newer upload replaces them', async () => {
    const { deploy, core } = await harness();
    const account = await core.upsertAccount({ googleSub: 'g', email: 'o@example.com' });
    const site = await core.createSite({ name: 'Owned', accountId: account.id });
    const token = await core.issueSiteToken(site.id, 'ci');

    for (const title of ['One', 'Two']) {
      const res = await deploy(zip({ 'index.html': page(title) }), '', token);
      expect(res.status).toBe(202);
      expect(await res.json()).toMatchObject({
        status: 'awaiting_approval',
        reviewUrl: `https://dash.test/dashboard/${site.id}/review`,
      });
    }
    expect((await core.getSite(site.id)).liveCommitId).toBeNull();
    const draft = await core.draftStatus(site.id);
    await core.approvePublish(site.id, draft.rev);
    expect(new TextDecoder().decode(await core.readFile(site.id, 'index.html'))).toContain('Two');
  });
});
