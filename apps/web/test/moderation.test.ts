import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { runAdminAction } from '../src/lib/admin/actions';
import type { AdminContext, AdminDeps } from '../src/lib/admin/auth';
import { MemoryStore } from '../src/lib/doctor/store';
import { handleReport, type ReportDeps } from '../src/lib/moderation/report';
import type { MailMessage, Mailer } from '../src/lib/waitlist/mailer';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const owner = await core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
  const site = await core.createSite({ name: 'Blue Door', accountId: owner.id });
  const sent: MailMessage[] = [];
  const mailer: Mailer = { send: async (m) => (sent.push(m), { status: 'sent' }) };
  const deps: ReportDeps = {
    core,
    origin: ORIGIN,
    sitesDomain: 'eolian.fyi',
    store: new MemoryStore(),
    mailer,
    abuseEmail: 'abuse@eolian.test',
  };
  return { core, site, deps, sent, mailer };
}

const send = (deps: ReportDeps, fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return handleReport(new Request(`${ORIGIN}/report`, { method: 'POST' }), form, deps);
};

describe('public reports', () => {
  it('stores a report and announces it with visitor text escaped', async () => {
    const { core, site, deps, sent } = await world();
    const r = await send(deps, {
      site: `https://${site.slug}.eolian.fyi/`,
      category: 'phishing',
      details: '<script>alert(1)</script> fake login',
    });
    expect(r).toEqual({ ok: true });
    expect((await core.moderation.listReports({ openOnly: true }))[0]!.siteId).toBe(site.id);
    expect(sent.map((m) => m.to)).toEqual(['abuse@eolian.test']);
    expect(sent[0]!.html).not.toContain('<script>alert');
  });

  it('refuses unknown sites, bad input, a failed bot check and floods', async () => {
    const { site, deps } = await world();
    const ok = { site: site.slug, category: 'other', details: 'something is wrong' };
    expect(await send(deps, { ...ok, site: 'nope-000000' })).toMatchObject({ status: 404 });
    expect(await send(deps, { ...ok, details: 'short' })).toMatchObject({ status: 400 });
    expect(await send({ ...deps, turnstileSecret: 's' }, ok)).toMatchObject({ status: 400 });
    await send(deps, ok);
    await send(deps, ok);
    expect(await send(deps, ok)).toMatchObject({ status: 429 });
  });
});

describe('takedown from the admin panel', () => {
  it('suspends, emails the owner the reason and audits it', async () => {
    const { core, site, sent, mailer } = await world();
    const deps = { core, origin: ORIGIN, mailer } as unknown as AdminDeps;
    const ctx = { csrf: 'c', ipHash: 'h' } as AdminContext;
    const form = new FormData();
    form.set('action', 'site.suspend');
    form.set('id', site.id);
    form.set('reason', 'Phishing page');
    const r = await runAdminAction(deps, ctx, form);
    expect(r.message).toContain('The owner was emailed.');
    expect(sent[0]!.to).toBe('owner@example.com');
    expect(sent[0]!.text).toContain('Reason: Phishing page');
    expect((await core.getSite(site.id)).status).toBe('suspended');
    expect((await core.admin.listAudit())[0]!.action).toBe('site.suspend');
  });
});
