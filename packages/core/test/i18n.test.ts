import { describe, expect, it } from 'vitest';
import { sourceFingerprint, translatedFrom } from '../src/i18n';
import { callTool } from '../src/tools';
import { dec, setup, toolCtx } from './helpers';

const BASE = 'https://cafe.example/';

const page = (lang: string, title: string, body: string) =>
  `<!doctype html><html lang="${lang}"><head><title>${title}</title><meta name="description" content="${title}"></head><body><nav data-eol-languages></nav>${body}</body></html>`;

async function cafe() {
  const { core } = await setup();
  const site = await core.createSite({ name: 'Blue Door' });
  const ctx = toolCtx(core, site.id);
  const write = async (files: Record<string, string>) => {
    const r = await callTool(ctx, 'draft_write', {
      files: Object.entries(files).map(([path, content]) => ({ path, content })),
    });
    expect(r.isError).toBeFalsy();
  };
  const draft = async (path: string) => dec(await core.readFile(site.id, path, 'draft'));
  const language = async () => (await core.translations(site.id)).languages[0]!;
  const get = async (path: string) => {
    const r = await core.serve(site.id, path, { baseUrl: BASE });
    return { ...r, text: r.body ? dec(r.body) : '' };
  };
  const findings = async () => (await core.checkDraft(site.id)).filter((f) => f.code === 'C-014');
  await write({
    'site.json': JSON.stringify({ name: 'Blue Door', lang: 'en', languages: ['de'] }),
    'index.html': page('en', 'Home', '<p>Good coffee</p><a href="menu.html">Menu</a>'),
    'menu.html': page('en', 'Menu', '<p>Espresso</p>'),
  });
  return { core, site, ctx, write, draft, language, get, findings };
}

describe('languages', () => {
  it('lists missing pages and follows changes of the original', async () => {
    const s = await cafe();
    expect((await s.language()).missing.map((p) => p.path)).toEqual([
      'de/index.html',
      'de/menu.html',
    ]);
    expect((await s.findings())[0]!.message).toContain('2 page(s) not translated');

    await s.write({
      'de/index.html': page('de', 'Start', '<p>Guter Kaffee</p><a href="menu.html">Karte</a>'),
      'de/menu.html': page('de', 'Karte', '<p>Espresso</p>'),
    });
    expect((await s.language()).current).toHaveLength(2);
    expect(await s.findings()).toEqual([]);

    // Styling alone does not make a translation old.
    await s.write({ 'menu.html': page('en', 'Menu', '<p class="big">Espresso</p>') });
    expect((await s.language()).outdated).toEqual([]);

    await s.write({ 'menu.html': page('en', 'Menu', '<p>Espresso and cake</p>') });
    expect((await s.language()).outdated.map((p) => p.path)).toEqual(['de/menu.html']);

    // Adding a script to the translation is not translating it.
    const old = await s.draft('de/menu.html');
    await s.write({ 'de/menu.html': old.replace('</body>', '<script>1</script></body>') });
    expect((await s.language()).outdated).toHaveLength(1);

    await s.write({ 'de/menu.html': page('de', 'Karte', '<p>Espresso und Kuchen</p>') });
    expect((await s.language()).outdated).toEqual([]);
  });

  it('keeps an explicit fingerprint when the wording needs no change', async () => {
    const s = await cafe();
    await s.write({ 'de/menu.html': page('de', 'Karte', '<p>Espresso</p>') });
    await s.write({ 'menu.html': page('en', 'Menu', '<p>Espresso!</p>') });
    const [behind] = (await s.language()).outdated;
    const fixed = (await s.draft('de/menu.html')).replace(
      /content="[0-9a-f]{16}"/,
      `content="${behind!.fingerprint}"`,
    );
    await s.write({ 'de/menu.html': fixed });
    expect((await s.language()).outdated).toEqual([]);
    expect(translatedFrom(fixed)).toBe(sourceFingerprint(await s.draft('menu.html')));
  });

  it('warns about links that leave the language', async () => {
    const s = await cafe();
    await s.write({
      'de/index.html': page('de', 'Start', '<a href="../menu.html">Karte</a>'),
      'de/menu.html': page('de', 'Karte', '<p>Espresso</p>'),
    });
    expect((await s.findings()).map((f) => f.message).join()).toContain('../menu.html');
    await s.write({ 'de/menu.html': page('en', 'Karte', '<p>Espresso</p>') });
    expect((await s.findings()).map((f) => f.message).join()).toContain('<html lang="en">');
  });

  it('adds hreflang, the switcher, sitemap and llms.txt entries when served', async () => {
    const s = await cafe();
    await s.write({ 'de/menu.html': page('de', 'Karte', '<p>Espresso</p>') });
    await s.core.publish(s.site.id, { message: 'German menu' });

    const menu = (await s.get('/de/menu')).text;
    expect(menu).toContain(
      '<link rel="alternate" hreflang="en" href="https://cafe.example/menu.html">',
    );
    expect(menu).toContain('hreflang="x-default" href="https://cafe.example/menu.html"');
    expect(menu).toContain(
      '<a href="https://cafe.example/de/menu.html" hreflang="de" lang="de" aria-current="true">Deutsch</a>',
    );
    // A page with no translation gets no links.
    const home = (await s.get('/')).text;
    expect(home).not.toContain('hreflang');
    expect((await s.get('/sitemap.xml')).text).toContain('hreflang="de"');
    expect((await s.get('/llms.txt')).text).toContain('## Pages in German');

    // A new translation changes what the untouched original answers.
    const before = (await s.get('/')).headers.etag;
    await s.write({ 'de/index.html': page('de', 'Start', '<p>Kaffee</p>') });
    await s.core.publish(s.site.id, { message: 'German home' });
    const after = await s.get('/');
    expect(after.headers.etag).not.toBe(before);
    expect(after.text).toContain('https://cafe.example/de/');
  });

  it('leaves sites with one language alone and ignores odd values', async () => {
    const s = await cafe();
    await s.write({ 'site.json': JSON.stringify({ name: 'x', languages: ['English'] }) });
    expect((await s.findings()).map((f) => f.level)).toEqual(['warn']);
    await s.core.publish(s.site.id, { message: 'One language' });
    expect((await s.get('/')).text).not.toContain('hreflang');
    const r = await callTool(s.ctx, 'translation_status', {});
    expect(r.content[0]).toMatchObject({ type: 'text' });
  });
});
