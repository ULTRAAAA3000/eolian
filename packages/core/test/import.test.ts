import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
  MemoryBlobStore,
  NeedsBuildError,
  applyMigrations,
  createCore,
  prepareSite,
  readArchive,
  writeTar,
} from '../src/index';
import { sqliteD1 } from './helpers';
import { zip } from './zip-helper';

const page = (body: string, extra = '') =>
  `<!doctype html><title>Cafe</title><meta name="description" content="x">${extra}<body>${body}</body>`;
const APP = page('<div id="root"></div>', '<script type="module" src="/assets/i.js"></script>');
const pkg = (o: object) => JSON.stringify(o);

const prepare = async (files: Record<string, string>, opts = {}, prefix = '') =>
  prepareSite(await readArchive(zip(files, prefix)), opts);
const paths = (p: { files: { path: string }[] }) => p.files.map((f) => f.path).sort();

async function newCore() {
  const db = sqliteD1();
  await applyMigrations(db);
  return createCore({ db, blobs: new MemoryBlobStore() });
}
const text = (b: Uint8Array | null) => new TextDecoder().decode(b!);

describe('prepareSite', () => {
  it('takes the build output of a project and leaves sources, maps and notes behind', async () => {
    const p = await prepare(
      {
        'package.json': pkg({ name: 'x', devDependencies: { vite: '6' } }),
        'src/main.tsx': 'x',
        'index.html': page('', '<script type="module" src="/src/main.tsx"></script>'),
        'dist/index.html': APP,
        'dist/assets/i.js': 'render()',
        'dist/assets/i.js.map': '{}',
        'node_modules/a/index.js': 'x',
      },
      {},
      'repo-main/',
    );
    expect(paths(p)).toEqual(['assets/i.js', 'index.html', 'site.json']);
    expect(p).toMatchObject({ root: 'dist', framework: 'Vite', spa: true, name: 'Cafe' });
    expect(JSON.parse(text(p.files.find((f) => f.path === 'site.json')!.content))).toEqual({
      name: 'Cafe',
      fallback: 'index.html',
    });
  });

  it('leaves out files a site may not hold, from a zip and from a tar', async () => {
    const enc = new TextEncoder();
    const files = { 'index.html': page('hi'), 'setup.exe': 'MZ', 'logo.png': 'not a picture' };
    const tar = writeTar(
      Object.entries(files).map(([path, v]) => ({ path, content: enc.encode(v) })),
    );
    for (const data of [zip(files), tar]) {
      const done = await prepareSite(await readArchive(data));
      expect(paths(done)).toEqual(['index.html', 'site.json']);
      expect(done.skipped.map((f) => f.path).sort()).toEqual(['logo.png', 'setup.exe']);
      expect(done.notes.join(' ')).toContain('Left out 2 file(s)');
    }
  });

  it('publishes a plain static folder, zipped with or without its top folder', async () => {
    const files = { 'index.html': page('hi'), 'about.html': page('about'), 'CLAUDE.md': 'notes' };
    for (const prefix of ['', 'my-site/']) {
      const p = await prepare(files, {}, prefix);
      expect(paths(p)).toEqual(['about.html', 'index.html', 'site.json']);
      expect(p.spa).toBe(false);
    }
  });

  it('says how to build a source project', async () => {
    const lovable = prepare({
      'package.json': pkg({
        scripts: { build: 'vite build' },
        devDependencies: { 'lovable-tagger': '1' },
      }),
      'index.html': page(
        '<div id="root"></div>',
        '<script type="module" src="/src/main.tsx"></script>',
      ),
      'public/robots.txt': '',
    });
    await expect(lovable).rejects.toBeInstanceOf(NeedsBuildError);
    await expect(lovable).rejects.toMatchObject({ build: { output: 'dist' } });
    await expect(
      prepare({ 'package.json': pkg({ dependencies: { next: '15' } }), 'app/page.tsx': 'x' }),
    ).rejects.toMatchObject({ build: { framework: 'Next.js', output: 'out' } });
  });

  it('asks which folder when several look like sites', async () => {
    const files = { 'a/index.html': page('a'), 'b/index.html': page('b') };
    await expect(prepare(files)).rejects.toThrow(/Several folders/);
    expect((await prepare(files, { subdir: 'b' })).root).toBe('b');
    await expect(prepare({ 'note.txt': 'x' })).rejects.toThrow(/index\.html/);
  });

  it('removes the Lovable editor script, and other hosts only on request', async () => {
    const html = page(
      '',
      '<script src="https://cdn.gpteng.co/gptengineer.js" type="module"></script><script src="https://stats.example/s.js"></script>',
    );
    const kept = await prepare({ 'index.html': html });
    expect(text(kept.files[0]!.content)).toContain('stats.example');
    expect(text(kept.files[0]!.content)).not.toContain('gpteng');
    const stripped = await prepare({ 'index.html': html }, { stripExternalScripts: true });
    expect(text(stripped.files[0]!.content)).not.toContain('<script');
  });

  it('reads tar.gz too and refuses oversized or unreadable uploads', async () => {
    const tar = writeTar([{ path: 'index.html', content: new TextEncoder().encode(page('t')) }]);
    const p = await prepareSite(await readArchive(new Uint8Array(gzipSync(tar))));
    expect(paths(p)).toContain('index.html');
    await expect(readArchive(new TextEncoder().encode('hello'))).rejects.toThrow(/zip/);
    const big = prepare({ 'index.html': page('x'), 'a.bin': 'x'.repeat(6 * 1024 * 1024) });
    await expect(big).rejects.toThrow(/limit for one file/);
  });

  it('does not let a zip that lies about its size unpack past it', async () => {
    const data = zip({ 'index.html': 'a'.repeat(100_000) });
    const view = new DataView(data.buffer, data.byteOffset);
    for (let i = 0; i < data.length - 4; i++)
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 10, true);
    await expect((await readArchive(data))[0]!.read()).rejects.toThrow(/more than it may/);
  });
});

describe('importSite', () => {
  it('serves app routes with index.html, and keeps missing files missing', async () => {
    const core = await newCore();
    const site = await core.createSite({ name: 'App' });
    const prepared = await prepare({
      'index.html': APP.replace('<div id="root">', '<a href="/about">About</a><div id="root">'),
      'assets/i.js': `const api="http://localhost/";${'x'.repeat(3000)}`,
    });
    const { warnings } = await core.importSite(site.id, prepared, { message: 'Imported' });
    expect(warnings.map((w) => w.code)).toContain('C-002');
    for (const path of ['/', '/about', '/shop/item-1', '/blog/']) {
      const r = await core.serve(site.id, path);
      expect(r.status).toBe(200);
      expect(text(r.body)).toContain('id="root"');
    }
    expect((await core.serve(site.id, '/assets/gone.js')).status).toBe(404);
  });

  it('keeps collections and site.json that were made on Eolian', async () => {
    const core = await newCore();
    const site = await core.createSite({ name: 'Cafe' });
    const enc = new TextEncoder();
    await core.writeDraft(site.id, [
      { path: 'index.html', content: enc.encode(page('old')) },
      { path: 'old.html', content: enc.encode(page('old')) },
      { path: 'site.json', content: enc.encode('{"name":"Cafe","lang":"cs"}') },
      { path: 'collections/menu.json', content: enc.encode('{"items":[]}') },
    ]);
    await core.publish(site.id, { message: 'First' });
    await core.importSite(site.id, await prepare({ 'index.html': page('new') }), {
      message: 'Imported',
    });
    const files = (await core.listFiles(site.id)).map((f) => f.path);
    expect(files).toEqual(['collections/menu.json', 'index.html', 'site.json']);
    expect(text(await core.readFile(site.id, 'site.json'))).toContain('"cs"');
    expect((await core.serve(site.id, '/nope')).status).toBe(404);
  });

  it('stops an expired upload key', async () => {
    const core = await newCore();
    const site = await core.createSite({ name: 'Cafe' });
    expect(await core.siteForToken(await core.issueSiteToken(site.id, 'k', 60_000))).not.toBeNull();
    expect(await core.siteForToken(await core.issueSiteToken(site.id, 'k', -1))).toBeNull();
  });
});
