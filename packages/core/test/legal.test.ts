import { describe, expect, it } from 'vitest';
import { callTool, legalStatus, writeLegalPages, type Core, type Site } from '../src';
import { enc, setup, toolCtx } from './helpers';

const page = (body: string) =>
  `<!doctype html><html><head><title>Cafe</title><meta name="description" content="Cafe"><link rel="stylesheet" href="style.css"></head><body>${body}<footer><p>Cafe</p></footer></body></html>`;
const FORM =
  '<form method="post" action="https://eolian.app/f/cafe/contact"><input name="email"><textarea name="message"></textarea><input name="_gotcha"></form>';
const FACTS = {
  name: 'Blue Door s.r.o.',
  address: 'Dlouhá 1, 110 00 Praha',
  email: 'hi@bluedoor.cz',
  country: 'CZ',
};

async function cafe(body = FORM, siteJson = '{"name":"Cafe"}') {
  const { core } = await setup();
  const site = await core.createSite({ name: 'Cafe' });
  await core.writeDraft(site.id, [
    { path: 'index.html', content: enc(page(body)) },
    { path: 'style.css', content: enc('body{margin:0}') },
    { path: 'site.json', content: enc(siteJson) },
  ]);
  return { core, site };
}

const read = async (core: Core, site: Site, path: string) =>
  new TextDecoder().decode(await core.readFile(site.id, path, 'draft'));

describe('legal pages', () => {
  it('writes drafts from the facts and from what the pages do', async () => {
    const { core, site } = await cafe();
    expect((await core.checkDraft(site.id)).map((f) => f.code)).toContain('C-014');

    const r = await writeLegalPages(core, site, { facts: FACTS });
    expect(r.written).toEqual(['privacy.html', 'cookies.html', 'imprint.html']);
    expect(r.missing).toEqual([]);
    expect(r.linked).toEqual(['index.html']);

    const privacy = await read(core, site, 'privacy.html');
    expect(privacy).toContain('Blue Door s.r.o.');
    expect(privacy).toContain('email, message');
    expect(privacy).toContain('Resend');
    expect(privacy).toContain('uoou.gov.cz');
    expect(privacy).toContain('data-eolian-draft');
    expect(privacy).toContain('href="style.css"');
    expect(privacy).not.toContain('Gladnod');
    expect(await read(core, site, 'index.html')).toContain('href="/imprint"');
    expect(await read(core, site, 'site.json')).toContain('"legal"');

    const findings = await core.checkDraft(site.id);
    expect(findings.filter((f) => f.level === 'block')).toEqual([]);
    expect(findings.map((f) => f.code)).not.toContain('C-014');
    expect(findings.filter((f) => f.code === 'C-015')).toHaveLength(3);
    await core.publish(site.id, { message: 'Legal', author: 'user' });
  });

  it('runs again without changes, follows new features, and keeps hand edits', async () => {
    const { core, site } = await cafe();
    await writeLegalPages(core, site, { facts: FACTS });
    const again = await writeLegalPages(core, site);
    expect(again.written).toEqual([]);
    expect(again.linked).toEqual([]);

    await core.setHeadScript(site.id, 'gladnod', 'https://gladnod.com/s/abc.js');
    const banner = await writeLegalPages(core, site);
    expect(banner.written).toEqual(['privacy.html', 'cookies.html']);
    expect(await read(core, site, 'cookies.html')).toContain('#gladnod-settings');

    const mine = (await read(core, site, 'imprint.html')).replace('Praha', 'Brno');
    await core.writeDraft(site.id, [{ path: 'imprint.html', content: enc(mine) }]);
    const kept = await writeLegalPages(core, site, { facts: { name: 'New name' } });
    expect(kept.kept).toEqual(['imprint.html']);
    expect(await read(core, site, 'imprint.html')).toContain('Brno');
    const forced = await writeLegalPages(core, site, { overwrite: true });
    expect(forced.written).toContain('imprint.html');
  });

  it('removes the draft notice only when marked as read, and does not bring it back', async () => {
    const { core, site } = await cafe();
    await writeLegalPages(core, site, { facts: FACTS });
    await writeLegalPages(core, site, { reviewed: true });
    expect(await read(core, site, 'privacy.html')).not.toContain('data-eolian-draft');
    await writeLegalPages(core, site);
    expect((await legalStatus(core, site)).pages.every((p) => !p.draftNotice)).toBe(true);
  });

  it('marks gaps, escapes facts, speaks Czech and warns about embeds', async () => {
    const { core, site } = await cafe(
      '<iframe src="https://www.youtube.com/embed/x"></iframe>',
      '{"name":"Kavárna","lang":"cs","business":{"email":"a@b.cz","address":{"streetAddress":"Dlouhá 1","addressLocality":"Praha"}}}',
    );
    const r = await writeLegalPages(core, site, { facts: { companyId: '<b>123</b>' } });
    expect(r.missing.map((m) => m.key)).toEqual(['name']);
    const imprint = await read(core, site, 'imprint.html');
    expect(imprint).toContain('Provozovatel');
    expect(imprint).toContain('Dlouhá 1, Praha');
    expect(imprint).toContain('&lt;b&gt;123&lt;/b&gt;');
    expect(imprint).toContain('[Doplňte: název]');
    expect(await read(core, site, 'cookies.html')).toContain('YouTube');
    expect((await core.checkDraft(site.id)).map((f) => f.code)).toContain('C-016');
  });

  it('is an agent tool that stops at the draft', async () => {
    const { core } = await setup();
    const ctx = toolCtx(core);
    const created = await callTool(ctx, 'site_create', { name: 'Cafe' });
    const id = (created.structuredContent as { site: { id: string } }).site.id;
    await callTool(ctx, 'draft_write', {
      site: id,
      files: [
        { path: 'index.html', content: page('Hi') },
        { path: 'style.css', content: 'body{margin:0}' },
      ],
    });
    const r = await callTool(ctx, 'legal_pages', { site: id, name: 'Me' });
    expect(r.isError).toBeFalsy();
    expect(r.content[0]!.text).toContain('not legal advice');
    expect((await core.getSite(id)).liveCommitId).toBeNull();
    expect((await core.checkDraft(id)).filter((f) => f.level === 'block')).toEqual([]);
  });
});
