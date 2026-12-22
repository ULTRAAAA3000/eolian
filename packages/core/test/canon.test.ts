import { describe, expect, it } from 'vitest';
import {
  applyMigrations,
  callTool,
  collectFacts,
  fillFacts,
  scanLive,
  visibleWords,
  weakens,
  type CanonDoc,
} from '../src';
import { PAGE, dec, enc, setup, toolCtx } from './helpers';

async function owned() {
  const env = await setup();
  const account = await env.core.upsertAccount({ googleSub: 'g', email: 'o@x.com', name: 'O' });
  const site = await env.core.createSite({ name: 'Barber', accountId: account.id });
  await env.core.setPublishMode(site.id, 'auto');
  const write = (path: string, html: string) =>
    env.core.writeDraft(site.id, [{ path, content: enc(html) }]);
  const publish = () => env.core.publish(site.id, { message: 'v' });
  const get = async (path = '/', opts = {}) => {
    const r = await env.core.serve(site.id, path, { baseUrl: 'https://b.example/', ...opts });
    return { ...r, text: r.body ? dec(r.body) : '' };
  };
  return { ...env, account, site, write, publish, get };
}

const price = {
  id: 'price.haircut',
  type: 'price',
  label: 'Haircut',
  value: '450',
  currency: 'CZK',
};
const phone = { id: 'phone', type: 'phone', label: 'Phone', value: '+420 123 456 789' };

const doc = (facts: CanonDoc['facts'], timezone = 'UTC'): CanonDoc => ({
  timezone,
  facts,
  rules: [],
});

describe('facts on pages', () => {
  const now = Date.UTC(2027, 0, 1);
  const fill = (html: string, facts: CanonDoc['facts']) => fillFacts(html, doc(facts), { now });
  const eur = { id: 'p', type: 'price' as const, label: 'P', value: '1250.5', currency: 'EUR' };

  it('swaps only the number and keeps the way it was written', () => {
    expect(fill('<span data-fact="p">od 1 000 €</span>', [eur])).toBe(
      '<span data-fact="p">od 1 250,50 €</span>',
    );
    expect(fill('<html lang="en"><span data-fact="p">€1,000.00</span>', [eur])).toContain(
      '€1,250.50',
    );
    expect(fill('<b data-fact="p"><em>25</em> €</b>', [{ ...eur, value: '30' }])).toBe(
      '<b data-fact="p"><em>30</em> €</b>',
    );
  });

  it('writes the price anew when the sign no longer fits', () => {
    const out = fill('<html lang="en"><span data-fact="p">25 €</span>', [
      { ...eur, value: '600', currency: 'CZK' },
    ]);
    expect(out).not.toContain('€');
    expect(out).toContain('600');
  });

  it('keeps phone links, icons and escapes what a value says', () => {
    const out = fill(
      '<a data-fact="phone" href="tel:111"><svg><path/></svg> +420 111 111 111</a>',
      [phone as never],
    );
    expect(out).toContain('href="tel:+420123456789"');
    expect(out).toContain('<svg><path/></svg> +420 123 456 789');
    expect(
      fill('<p data-fact="t">x</p>', [
        { id: 't', type: 'text', label: 'T', value: 'a & "b" </p>' },
      ]),
    ).toBe('<p data-fact="t">a &amp; "b" &lt;/p&gt;</p>');
  });

  it('writes hours in the language of the page, or one day of them', () => {
    const hours = {
      id: 'hours',
      type: 'hours' as const,
      label: 'H',
      value: '',
      hours: {
        mon: [[540, 1080]] as [number, number][],
        tue: [[540, 1080]] as [number, number][],
        sat: [[600, 840]] as [number, number][],
      },
    };
    expect(fill('<html lang="en"><p data-fact="hours">?</p>', [hours])).toContain(
      'Mon–Tue 09:00–18:00, Sat 10:00–14:00',
    );
    expect(
      fill('<html lang="cs"><td data-fact="hours" data-fact-day="sun">?</td>', [hours]),
    ).toContain('>Zavřeno<');
  });

  it('leaves a translation the fact has no words for', () => {
    const terms = { id: 't', type: 'text' as const, label: 'T', value: 'Cancel a day ahead' };
    const html = '<html lang="de"><p data-fact="t">Einen Tag vorher absagen</p>';
    expect(fill(html, [terms])).toBe(html);
    expect(fill(html, [{ ...terms, i18n: { de: 'Bis 24 h vorher' } }])).toContain(
      'Bis 24 h vorher',
    );
  });

  it('takes ended facts and their blocks off the page', () => {
    const offer = { id: 'offer', type: 'text' as const, label: 'O', value: 'Spring -20%' };
    const html = '<div data-fact-show="offer"><h2>Sale</h2></div><p data-fact="offer">x</p>';
    expect(fill(html, [{ ...offer, until: '2027-01-01' }])).toContain('Sale');
    expect(fill(html, [{ ...offer, until: '2026-12-31' }])).toBe('');
  });
});

describe('who decides', () => {
  it('holds an agent’s facts and rules until the owner confirms what they tick', async () => {
    const { core, site } = await owned();
    await core.proposeCanon(site.id, {
      facts: [price, phone],
      rules: [{ kind: 'ban', phrases: ['free'] }],
    });
    let canon = (await core.getCanon(site.id))!;
    expect(canon.doc.facts).toHaveLength(0);
    expect(canon.doc.rules).toHaveLength(0);
    await expect(core.resolveCanonProposal(site.id, [], canon.rev - 1)).rejects.toThrow(/changed/);
    await core.resolveCanonProposal(site.id, ['fact:price.haircut', 'rule:r1'], canon.rev);
    canon = (await core.getCanon(site.id))!;
    expect(canon.doc.facts.map((f) => f.id)).toEqual(['price.haircut']);
    expect(canon.doc.rules.map((r) => r.id)).toEqual(['r1']);
    expect(canon.proposed).toBeNull();

    // Removing a rule is only ever a wish when it comes from an agent.
    await core.proposeCanon(site.id, { removeRules: ['r1'] });
    canon = (await core.getCanon(site.id))!;
    expect(canon.doc.rules).toHaveLength(1);
    expect(canon.proposed!.rules.r1).toBeNull();
    const history = await core.canonHistory(site.id);
    expect(history).toHaveLength(2);
    expect(history.every((h) => h.actor === 'agent')).toBe(true);
  });

  it('has no tool that changes facts or rules directly', async () => {
    const { core, site } = await owned();
    const ctx = toolCtx(core, site.id);
    const r = await callTool(ctx, 'canon_propose', {
      facts: [price],
      rules: [{ kind: 'ban', phrases: ['zdarma'], words: 'Neslibovat zdarma' }],
    });
    expect(r.content[0]!.text).toContain('NOT IN FORCE YET');
    expect(r.content[0]!.text).toContain('Publishing stops if a page says "zdarma"');
    expect((await core.getCanon(site.id))!.doc.facts).toHaveLength(0);
    const read = await callTool(ctx, 'canon_get', {});
    expect(read.content[0]!.text).toContain('wait for the owner');
  });

  it('asks an unclaimed site to be claimed first', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Anon' });
    const r = await callTool(toolCtx(core, site.id), 'canon_propose', { facts: [price] });
    expect(r.isError).toBe(true);
  });
});

describe('publishing against the rules', () => {
  it('stops banned phrases, however they are dressed, in pages and lists', async () => {
    const { core, site, write, publish } = await owned();
    await core.setRule(site.id, { kind: 'ban', phrases: ['бесплатно', 'guarant*'] });
    await write('index.html', PAGE('Home', '<p>Всё бес<b>плат</b>но!</p>'));
    await expect(publish()).rejects.toMatchObject({ code: 'blocked' });
    await write('index.html', PAGE('Home', '<img src="#" alt="Guaranteed"><p>небесплатно</p>'));
    await expect(publish()).rejects.toMatchObject({ code: 'blocked' });
    await write('index.html', PAGE('Home', '<p>небесплатно</p><script>"guarantee"</script>'));
    await publish();
    await core.writeDraft(site.id, [
      {
        path: 'collections/menu.json',
        content: enc(JSON.stringify({ items: [{ id: 'a', title: 'Guarantee' }] })),
      },
    ]);
    await expect(publish()).rejects.toMatchObject({ code: 'blocked' });
  });

  it('requires a fact on every page', async () => {
    const { core, site, write, publish } = await owned();
    await core.setFact(site.id, phone);
    await core.setRule(site.id, { kind: 'require', fact: 'phone' });
    await write('index.html', PAGE('Home', '<a href="tel:+420123456789">call</a>'));
    await write('about.html', PAGE('About'));
    const findings = await core.checkDraft(site.id);
    expect(findings.filter((f) => f.code === 'C-019').map((f) => f.path)).toEqual(['about.html']);
    await write('about.html', PAGE('About', '<p data-fact="phone">+420 123 456 789</p>'));
    await publish();
  });

  it('stops a bound place that says something else, and only warns about an old value', async () => {
    const { core, site, write, publish } = await owned();
    await core.setFact(site.id, price);
    await write('index.html', PAGE('Home', '<span data-fact="price.haircut">500 Kč</span>'));
    const blocked = await core.checkDraft(site.id);
    expect(blocked.find((f) => f.code === 'C-020')?.message).toContain('450 CZK');
    await write('index.html', PAGE('Home', '<span data-fact="price.haircut">450 Kč</span>'));
    await publish();

    await core.setFact(site.id, { ...price, value: '500' });
    await write('other.html', PAGE('Other'));
    const after = await core.checkDraft(site.id);
    expect(after.filter((f) => f.level === 'block')).toEqual([]);
    expect(after.find((f) => f.code === 'C-021')?.message).toContain('earlier value');
    await publish();
  });

  it('only warns about numbers bound to nothing', async () => {
    const { core, site, write, publish } = await owned();
    await core.setFact(site.id, price);
    await core.setFact(site.id, phone);
    await write('index.html', PAGE('Home', '<p>Shave 300 Kč, call +420 999 999 999</p>'));
    const found = await core.checkDraft(site.id);
    expect(found.filter((f) => f.code === 'C-022')).toHaveLength(2);
    expect(found.every((f) => f.level === 'warn')).toBe(true);
    await publish();
  });

  it('does not let an agent restore a version the rules forbid', async () => {
    const { core, site, write, publish } = await owned();
    await write('index.html', PAGE('Home', 'free'));
    const first = await publish();
    await write('index.html', PAGE('Home', 'paid'));
    await publish();
    await core.setRule(site.id, { kind: 'ban', phrases: ['free'] });
    await expect(core.rollback(site.id, { toCommitId: first.commit.id })).rejects.toThrow(/rules/);
    await core.rollback(site.id, { toCommitId: first.commit.id, author: 'user' });
  });
});

describe('what visitors and machines see', () => {
  const HTML = PAGE(
    'Home',
    '<span data-fact="price.haircut">450 Kč</span> <a data-fact="phone" href="tel:1">+420 123 456 789</a>',
  );

  it('shows the new value without a publish, with a new cache tag', async () => {
    const { core, site, write, publish, get } = await owned();
    await core.setFact(site.id, price);
    await core.setFact(site.id, phone);
    await write('index.html', HTML);
    await publish();
    const before = await get();
    await core.setFact(site.id, { ...price, value: '500' });
    const after = await get('/', { ifNoneMatch: before.headers.etag });
    expect(after.status).toBe(200);
    expect(after.text).toContain('500 Kč');
    expect(after.text).toContain('"telephone":"+420 123 456 789"');
    expect((await get('/llms.txt')).text).toContain('- Haircut: 500 CZK');
    expect((await get('/llms.txt')).text).toContain('- telephone: +420 123 456 789');
    expect((await get('/index.md')).text).toContain('500 Kč');
    expect(dec((await core.exportSite(site.id)).tar)).toContain('500 Kč');
    // The stored file is the agent's own.
    expect(dec(await core.readFile(site.id, 'index.html'))).toContain('450 Kč');
  });

  it('hides an ended fact and tells the owner once', async () => {
    const env = await owned();
    const { core, site, write, publish, get } = env;
    await core.setFact(site.id, { ...price, until: '2027-01-20' });
    await write('index.html', HTML);
    await publish();
    expect((await get()).text).toContain('450 Kč');
    expect(await core.endedFacts()).toEqual([]);
    // The test clock starts 2027-01-15 and moves a second per call.
    await env.db
      .prepare(
        `UPDATE canon_sites SET doc = REPLACE(doc, '2027-01-20', '2027-01-15'), next_end = 1`,
      )
      .run();
    expect((await get()).text).toContain('450 Kč');
    await env.db
      .prepare(
        `UPDATE canon_sites SET doc = REPLACE(doc, '2027-01-15', '2027-01-14'), told_until = 0`,
      )
      .run();
    expect((await get()).text).not.toContain('450 Kč');
    const [ended] = await core.endedFacts();
    expect(ended!.facts.map((f) => f.id)).toEqual(['price.haircut']);
    expect(await core.claimEnded(site.id)).toBe(true);
    expect(await core.endedFacts()).toEqual([]);
  });

  it('serves a site without facts exactly as before', async () => {
    const { write, publish, get } = await owned();
    await write('index.html', PAGE('Home', '<span data-fact="nothing">450</span>'));
    await publish();
    const r = await get();
    expect(r.text).toContain('data-fact="nothing">450<');
    expect(r.headers.etag).not.toMatch(/-c\d/);
  });
});

describe('editing and booking', () => {
  it('turns a price typed over on the page into the new fact', async () => {
    const { core, site, write } = await owned();
    await core.setFact(site.id, price);
    await write(
      'index.html',
      PAGE('Home', '<p>Cut <span data-fact="price.haircut">450 Kč</span></p>'),
    );
    const page = await core.editablePage(site.id, 'index.html');
    const region = page.regions.find((r) => r.tag === 'p')!;
    const same = await core.factChangesOf(site.id, 'index.html', [
      { id: region.id, html: region.html.replace('Cut', 'Haircut') },
    ]);
    expect(same).toEqual([]);
    const changed = await core.factChangesOf(site.id, 'index.html', [
      { id: region.id, html: region.html.replace('450', '520') },
    ]);
    expect(changed.map((f) => f.value)).toEqual(['520']);
  });

  it('shows the current value in the editor', async () => {
    const { core, site, write } = await owned();
    await core.setFact(site.id, price);
    await write('index.html', PAGE('Home', '<p data-fact="price.haircut">450 Kč</p>'));
    await core.setFact(site.id, { ...price, value: '500' });
    expect((await core.editablePage(site.id, 'index.html')).document).toContain('500 Kč');
  });

  it('takes linked booking prices and hours from the facts', async () => {
    const { core, site } = await owned();
    await core.setFact(site.id, price);
    await core.setFact(site.id, {
      id: 'hours',
      type: 'hours',
      label: 'Hours',
      hours: { mon: '10:00-12:00' },
    });
    await core.saveSlotConfig(site.id, {
      timezone: 'Europe/Prague',
      services: [{ name: 'Haircut', price: 'old', priceFact: 'price.haircut' }],
      staff: [{ name: 'Jan', hours: { tue: '09:00-10:00' }, hoursFact: 'hours' }],
    });
    let slot = (await core.getSlot(site.id))!;
    expect(slot.config.services[0]!.price).toBe('450 CZK');
    expect(slot.config.staff[0]!.hours).toEqual({ mon: [[600, 720]] });
    await core.setFact(site.id, { ...price, value: '480' });
    slot = (await core.getSlot(site.id))!;
    expect(slot.config.services[0]!.price).toBe('480 CZK');
    // An agent that describes the staff again keeps the link.
    await callTool(toolCtx(core, site.id), 'booking_setup', {});
  });
});

describe('moving a site here and leaving', () => {
  it('collects contacts an old site states and binds its links', () => {
    const { facts, pages } = collectFacts([
      {
        path: 'index.html',
        html: '<a href="tel:+420123456789">+420 123 456 789</a><a href="mailto:a@b.cz?x=1">Write</a><script type="application/ld+json">{"@type":"HairSalon","telephone":"+420123456789","openingHours":["Mo-Fr 09:00-18:00"]}</script>',
      },
    ]);
    expect(facts.map((f) => f.id).sort()).toEqual(['email', 'hours', 'phone']);
    expect(pages[0]!.html).toContain('data-fact="phone"');
    expect(pages[0]!.html).toContain('data-fact="email"');
  });

  it('erases facts and history with the account and migrates twice without harm', async () => {
    const { core, site, account, db } = await owned();
    await core.setFact(site.id, price);
    await core.deleteAccount(account.id);
    for (const t of ['canon_sites', 'canon_history'])
      expect((await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())!.n).toBe(
        0,
      );
    expect(await applyMigrations(db)).toEqual([]);
  });
});

describe('ways around the rules', () => {
  const blockedBy = async (
    env: Awaited<ReturnType<typeof owned>>,
    code: string,
    path?: string,
  ): Promise<boolean> =>
    (await env.core.checkDraft(env.site.id)).some(
      (f) => f.code === code && f.level === 'block' && (!path || f.path === path),
    );

  it('reads a banned word wherever a visitor or a search result would', async () => {
    const env = await owned();
    await env.core.setRule(env.site.id, { kind: 'ban', phrases: ['free', "don't pay"] });
    for (const body of [
      '<p>fr&shy;ee</p>',
      '<p>fr&#101e</p>',
      '<p>fr\u2063ee</p>',
      '<p>Don’t pay</p>',
      '<iframe srcdoc="&lt;p&gt;Free&lt;/p&gt;"></iframe>',
      '<div><template shadowrootmode="open"><p>Free</p></template></div>',
      '<script type="application/ld+json">{"@type":"Offer","description":"Free"}</script>',
      '<input value="Free">',
    ]) {
      await env.write('index.html', PAGE('Home', body));
      expect(await blockedBy(env, 'C-018'), body).toBe(true);
    }
    for (const body of ['<p>freedom</p>', '<template><p>Free</p></template>', '<!-- free -->']) {
      await env.write('index.html', PAGE('Home', body));
      expect(await blockedBy(env, 'C-018'), body).toBe(false);
    }
    for (const [path, text] of [
      ['badge.svg', '<svg xmlns="http://www.w3.org/2000/svg"><text>Free</text></svg>'],
      ['feed.xml', '<rss><title><![CDATA[Free]]></title></rss>'],
      ['collections/menu.json', JSON.stringify({ items: [{ id: 'a', text: 'Cut\nfree' }] })],
    ]) {
      await env.write(path!, text!);
      expect(await blockedBy(env, 'C-018', path), path).toBe(true);
      await env.core.writeDraft(env.site.id, [{ path: path!, delete: true }]);
    }
    // Ids and file names are not words on a page.
    await env.write(
      'collections/menu.json',
      JSON.stringify({ items: [{ id: 'free-cut', title: 'Cut', image: 'images/free.jpg' }] }),
    );
    expect(await blockedBy(env, 'C-018')).toBe(false);
  });

  it('does not take a hidden, empty or renamed place for a required one', async () => {
    const env = await owned();
    await env.core.setFact(env.site.id, phone);
    await env.core.setRule(env.site.id, { kind: 'require', fact: 'phone', pages: ['index.html'] });
    for (const body of [
      '<template><b data-fact="phone">+420 123 456 789</b></template>',
      '<a data-fact="phone" href="/contact.html">Call us</a>',
      '<br data-fact="phone">',
      '<!-- <a href="tel:+420123456789">x</a> -->',
    ]) {
      await env.write('index.html', PAGE('Home', body));
      expect(await blockedBy(env, 'C-019'), body).toBe(true);
    }
    for (const body of [
      '<a data-fact="phone" href="tel:1">Call us</a>',
      '<p>Tel. 123 456 789</p>',
      '<p data-fact="phone">+420 123 456 789</p>',
    ]) {
      await env.write('index.html', PAGE('Home', body));
      expect(await blockedBy(env, 'C-019'), body).toBe(false);
    }
    await env.core.writeDraft(env.site.id, [
      { path: 'index.html', delete: true },
      { path: 'home.html', content: enc(PAGE('Home', '<p data-fact="phone">1</p>')) },
    ]);
    expect(await blockedBy(env, 'C-019', 'index.html')).toBe(true);
  });

  it('wants a required phrase on the page, not in its description', async () => {
    const env = await owned();
    await env.core.setRule(env.site.id, { kind: 'require', text: 'Licence 123' });
    await env.write('google123.html', 'google-site-verification: google123.html');
    await env.write('index.html', PAGE('Home', '<img src="#" alt="Licence 123">'));
    expect(await blockedBy(env, 'C-019', 'index.html')).toBe(true);
    await env.write('index.html', PAGE('Home', '<p>Licence&nbsp;<b>123</b></p>'));
    expect(await blockedBy(env, 'C-019')).toBe(false);
  });

  it('refuses rules that would check nothing or something else', async () => {
    const { core, site } = await owned();
    await expect(
      core.proposeCanon(site.id, { rules: [{ kind: 'require', fact: 'phone' }] }),
    ).rejects.toThrow(/no fact/);
    await expect(
      core.proposeCanon(site.id, { rules: [{ kind: 'require', text: 'x y', pages: ['menu'] }] }),
    ).rejects.toThrow(/menu\.html/);
    // The owner ticks the rule and not the fact it needs.
    await core.proposeCanon(site.id, {
      facts: [phone],
      rules: [{ kind: 'require', fact: 'phone' }],
    });
    const { rev } = (await core.getCanon(site.id))!;
    await expect(core.resolveCanonProposal(site.id, ['rule:r1'], rev)).rejects.toThrow(/together/);
    await core.resolveCanonProposal(site.id, ['rule:r1', 'fact:phone'], rev);
    await expect(core.removeFact(site.id, 'phone')).rejects.toThrow(/Remove the rule first/);
  });

  it('counts every removal and every reworded note as loosening', () => {
    const note = { id: 'r1', kind: 'note' as const, words: 'Formal tone' };
    expect(weakens(note, null)).toBe(true);
    expect(weakens(note, { ...note, words: 'Any tone' })).toBe(true);
    expect(weakens(undefined, note)).toBe(false);
  });

  it('holds banned words in the booking settings, in any shape', async () => {
    const { core, site } = await owned();
    await core.setRule(site.id, { kind: 'ban', phrases: ['cheap, fast'] });
    const r = await callTool(toolCtx(core, site.id), 'booking_setup', {
      services: [{ name: 'Cheap, fast cut' }],
      staff: [{ name: 'Jan', hours: { mon: '09:00-10:00' } }],
    });
    expect(r.isError).toBe(true);
    expect(await core.getSlot(site.id)).toBeNull();
  });

  it('reads accented entities', () => {
    expect(visibleWords('<p>Zav&rcaron;eno &Eacute;</p>').trim()).toBe('Zavřeno É');
  });
});

describe('facts that go live without a publish', () => {
  it('never say what a rule forbids, whoever writes them', async () => {
    const { core, site, write } = await owned();
    const terms = { id: 'terms', type: 'text', label: 'Terms', value: 'Pay on the spot' };
    await core.setFact(site.id, terms);
    await core.setRule(site.id, { kind: 'ban', phrases: ['free'] });
    await expect(core.setFact(site.id, { ...terms, value: 'Free!' })).rejects.toThrow(/forbids/);
    await expect(
      core.setFact(site.id, { ...terms, i18n: { de: 'Free Eintritt' } }),
    ).rejects.toThrow(/forbids/);
    await expect(
      core.proposeCanon(site.id, { facts: [{ ...terms, value: 'Free!' }] }),
    ).rejects.toThrow(/forbids/);
    await expect(core.setRule(site.id, { kind: 'ban', phrases: ['spot'] })).rejects.toThrow(
      /forbids/,
    );
    // Refused in the editor before the draft changes.
    await write('index.html', PAGE('Home', '<p data-fact="terms">Pay on the spot</p>'));
    const region = (await core.editablePage(site.id, 'index.html')).regions.find(
      (r) => r.tag === 'p',
    )!;
    await expect(
      core.factChangesOf(site.id, 'index.html', [{ id: region.id, html: 'Free' }]),
    ).rejects.toThrow(/forbids/);
  });

  it('are read by the abuse scan', async () => {
    const env = await owned();
    const { core, site, write, publish, db, blobs } = env;
    await core.setFact(site.id, { id: 'ask', type: 'text', label: 'Ask', value: 'Write to us' });
    await write(
      'index.html',
      PAGE('Home', '<p data-fact="ask">Write to us</p><textarea></textarea>'),
    );
    await publish();
    expect((await scanLive({ db, blobs })).flagged).toBe(0);
    await core.setFact(site.id, {
      id: 'ask',
      type: 'text',
      label: 'Ask',
      value: 'Enter your recovery phrase',
    });
    expect((await scanLive({ db, blobs })).flagged).toBe(1);
    await write('other.html', PAGE('Other'));
    await expect(publish()).rejects.toMatchObject({ code: 'blocked' });
  });

  it('do not bring back an older price or an ended offer when removed', async () => {
    const { core, site, write, publish, get } = await owned();
    await core.setFact(site.id, price);
    await core.setFact(site.id, {
      id: 'offer',
      type: 'text',
      label: 'Offer',
      value: '-20%',
      until: '2026-12-31',
    });
    await write(
      'index.html',
      PAGE(
        'Home',
        '<b data-fact="price.haircut">450 Kč</b><div data-fact-show="offer">Spring sale</div>',
      ),
    );
    await publish();
    await core.setFact(site.id, { ...price, value: '500' });
    expect((await get()).text).not.toContain('Spring sale');
    await core.removeFact(site.id, 'price.haircut');
    await core.removeFact(site.id, 'offer');
    expect((await get()).text).toContain('500 Kč');
    expect((await get()).text).not.toContain('Spring sale');
    // What is written there from now on counts.
    await write('index.html', PAGE('Home', '<b data-fact="price.haircut">520 Kč</b>'));
    await publish();
    expect((await get()).text).toContain('520 Kč');
    // Named again, it is an ordinary fact.
    await core.setFact(site.id, { ...price, value: '530' });
    expect((await get()).text).toContain('530 Kč');
    expect((await core.getCanon(site.id))!.doc.removed!.map((r) => r.fact.id)).toEqual(['offer']);
  });

  it('keep the words around a phone or an email', () => {
    const facts = [
      { ...phone, type: 'phone' as const },
      { id: 'email', type: 'email' as const, label: 'E', value: 'new@b.cz' },
    ];
    const fill = (html: string) => fillFacts(html, doc(facts), { now: 0 });
    expect(fill('<p data-fact="phone">Tel.: +420 111 222 333 (9-17)</p>')).toBe(
      '<p data-fact="phone">Tel.: +420 123 456 789 (9-17)</p>',
    );
    expect(fill('<p data-fact="email">Email: old@b.cz, any time</p>')).toBe(
      '<p data-fact="email">Email: new@b.cz, any time</p>',
    );
  });

  it('tell two numbers apart that share an ending', async () => {
    const { core, site, write } = await owned();
    await core.setFact(site.id, { ...phone, value: '+1 212 555 1234' });
    await write('index.html', PAGE('Home', '<p data-fact="phone">+1 312 555 1234</p>'));
    expect((await core.checkDraft(site.id)).some((f) => f.code === 'C-020')).toBe(true);
  });

  it('are never guessed from an edit on the page', async () => {
    const { core, site, write } = await owned();
    await core.setFact(site.id, price);
    await core.setFact(site.id, phone);
    await write(
      'index.html',
      PAGE(
        'Home',
        '<p data-fact="price.haircut">450 Kč</p><a data-fact="phone" href="tel:1">Call us</a>',
      ),
    );
    const { regions } = await core.editablePage(site.id, 'index.html');
    const edit = (tag: string, html: string) =>
      core.factChangesOf(site.id, 'index.html', [
        { id: regions.find((r) => r.tag === tag)!.id, html },
      ]);
    await expect(edit('p', '2 x 450 Kč')).rejects.toThrow(/one number in CZK/);
    await expect(edit('p', '20 €')).rejects.toThrow(/one number in CZK/);
    await expect(edit('p', '450 €')).rejects.toThrow(/one number in CZK/);
    expect(await edit('p', 'od 450 Kč')).toEqual([]);
    expect((await edit('p', '460 Kč')).map((f) => f.value)).toEqual(['460']);
    expect(await edit('a', 'Ring us')).toEqual([]);
  });

  it('let the owner publish a page an agent wrote with another value', async () => {
    const { core, site, write, publish, get } = await owned();
    await core.setFact(site.id, price);
    await write('index.html', PAGE('Home', '<b data-fact="price.haircut">999 Kč</b>'));
    await expect(publish()).rejects.toMatchObject({ code: 'blocked' });
    await core.publish(site.id, { message: 'v', author: 'user' });
    expect((await get()).text).toContain('450 Kč');
  });

  it('pages are served before the migration has run', async () => {
    const { db, write, publish, get } = await owned();
    await write('index.html', PAGE('Home', '<b data-fact="phone">1</b>'));
    await publish();
    await db.prepare('DROP TABLE canon_sites').run();
    expect((await get()).status).toBe(200);
  });
});
