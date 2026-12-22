import { applyMigrations, createCore, MemoryBlobStore } from '@eolian/core';
import { describe, expect, it } from 'vitest';
import { canonAction } from '../src/lib/canon/form';
import { sendEndedMail } from '../src/lib/canon/ended';
import { savePage } from '../src/lib/cms/editor-save';
import type { MailMessage } from '../src/lib/waitlist/mailer';
import { sqliteD1 } from '../../../packages/core/test/helpers';

const enc = (s: string) => new TextEncoder().encode(s);

async function setup() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const account = await core.upsertAccount({ googleSub: 'g', email: 'o@x.com', name: 'O' });
  const site = await core.createSite({ name: 'Barber', accountId: account.id });
  return { db, core, site };
}

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  return f;
};

describe('facts card', () => {
  it('adds facts and rules the way the forms send them', async () => {
    const { core, site } = await setup();
    await canonAction(
      core,
      site.id,
      'fact',
      form({ type: 'price', label: 'Střih', value: '450,50', currency: 'czk' }),
    );
    await canonAction(
      core,
      site.id,
      'fact',
      form({ type: 'hours', label: 'Opening hours', 'hours-mon': '9-17' }),
    );
    await canonAction(core, site.id, 'rule', form({ kind: 'ban', phrases: 'free, guarant*' }));
    await canonAction(core, site.id, 'rule', form({ kind: 'require', require: 'fact:hours' }));
    const doc = (await core.getCanon(site.id))!.doc;
    expect(doc.facts.map((f) => [f.id, f.value])).toEqual([
      ['price.strih', '450.5'],
      ['hours', ''],
    ]);
    expect(doc.rules.map((r) => r.kind)).toEqual(['ban', 'require']);
  });

  it('saves a price typed over on the page as the fact', async () => {
    const { core, site } = await setup();
    await core.setFact(site.id, {
      id: 'price',
      type: 'price',
      label: 'Cut',
      value: '450',
      currency: 'CZK',
    });
    await core.writeDraft(site.id, [
      { path: 'index.html', content: enc('<body><p data-fact="price">450 Kč</p></body>') },
    ]);
    const page = await core.editablePage(site.id, 'index.html');
    const res = await savePage(
      core,
      site.id,
      form({
        path: 'index.html',
        hash: page.hash,
        edits: JSON.stringify([{ id: 0, html: '520 Kč' }]),
      }),
    );
    expect(await res.json()).toEqual({ ok: true, facts: ['Cut'] });
    expect((await core.getCanon(site.id))!.doc.facts[0]!.value).toBe('520');
  });

  it('mails the owner when a dated fact ends, once', async () => {
    const { core, site, db } = await setup();
    await core.setFact(site.id, {
      id: 'offer',
      type: 'text',
      label: 'Sale',
      value: '-20%',
      until: '2020-01-01',
    });
    // The date lies before the save: make it news again.
    await db.prepare(`UPDATE canon_sites SET next_end = 1, told_until = 0`).run();
    const sent: MailMessage[] = [];
    const mailer = {
      send: async (m: MailMessage) => {
        sent.push(m);
        return { status: 'sent' as const };
      },
    };
    const deps = { core, mailer, origin: 'https://eolian.app' };
    expect(await sendEndedMail(deps)).toEqual({ sent: 1 });
    expect(await sendEndedMail(deps)).toEqual({ sent: 0 });
    expect(sent[0]!.to).toBe('o@x.com');
    expect(sent[0]!.text).toContain('Sale: -20%');
  });
});
