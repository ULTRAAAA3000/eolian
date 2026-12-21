import { describe, expect, it } from 'vitest';
import { PAGE, enc, setup } from './helpers';

async function publishedSite(core: Awaited<ReturnType<typeof setup>>['core'], accountId?: string) {
  const site = await core.createSite({ name: 'Bakery', accountId });
  await core.setPublishMode(site.id, 'auto');
  await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE()) }]);
  await core.publish(site.id, { message: 'first' });
  return site;
}

describe('admin directory', () => {
  it('lists and searches accounts and sites with owner and size', async () => {
    const { core } = await setup();
    const a = await core.upsertAccount({
      googleSub: 'g1',
      email: 'baker@example.com',
      name: 'Baker',
    });
    await core.upsertAccount({ googleSub: 'g2', email: 'other@example.com' });
    const site = await publishedSite(core, a.id);
    await core.createSite({ name: 'Anon' });

    const all = await core.admin.listAccounts();
    expect(all.rows).toHaveLength(2);
    expect((await core.admin.listAccounts({ q: 'baker' })).rows[0]!.sites).toBe(1);
    expect((await core.admin.listAccounts({ q: '%' })).rows).toHaveLength(0); // wildcard is literal

    const sites = await core.admin.listSites({ q: 'baker@' });
    expect(sites.rows).toHaveLength(1);
    expect(sites.rows[0]).toMatchObject({
      id: site.id,
      ownerEmail: 'baker@example.com',
      liveSeq: 1,
    });
    expect(sites.rows[0]!.bytes).toBeGreaterThan(0);
    expect((await core.admin.listSites({ status: 'anonymous' })).rows).toHaveLength(1);

    const d = await core.admin.siteDetail(site.id);
    expect(d!.liveFiles).toBe(1);
    expect(await core.admin.siteDetail('nope')).toBeNull();
  });

  it('blocking ends sessions and agent grants, and is reversible', async () => {
    const { core, db } = await setup();
    const a = await core.upsertAccount({ googleSub: 'g1', email: 'a@example.com' });
    const { token } = await core.createSession(a.id);
    const client = await core.registerClient({
      name: 'Claude',
      redirectUris: ['https://x.example/cb'],
    });
    await db
      .prepare(
        `INSERT INTO oauth_grants (id, client_id, account_id, created_at, refresh_expires_at) VALUES ('gr1', ?, ?, 1, 9999999999999)`,
      )
      .bind(client.id, a.id)
      .run();
    expect((await core.admin.accountDetail(a.id))!.grants).toHaveLength(1);

    await core.admin.blockAccount(a.id, '  spam  ');
    expect(await core.accountForSession(token)).toBeNull();
    const detail = await core.admin.accountDetail(a.id);
    expect(detail!.grants).toHaveLength(0);
    expect(detail!.account.blockedReason).toBe('spam');
    expect((await core.admin.listAccounts({ blockedOnly: true })).rows).toHaveLength(1);

    await core.admin.unblockAccount(a.id);
    expect((await core.admin.accountDetail(a.id))!.account.blockedAt).toBeNull();
    await expect(core.admin.blockAccount('missing', 'x')).rejects.toThrow();
  });

  it('suspends and restores a site with the right status', async () => {
    const { core } = await setup();
    const a = await core.upsertAccount({ googleSub: 'g1', email: 'a@example.com' });
    const claimed = await publishedSite(core, a.id);
    const anon = await core.createSite({ name: 'Anon' });
    for (const s of [claimed, anon]) {
      await core.admin.setSiteSuspended(s.id, true);
      expect((await core.getSite(s.id)).status).toBe('suspended');
      await expect(core.admin.setSiteSuspended(s.id, true)).rejects.toThrow();
    }
    const token = await core.issueSiteToken(claimed.id);
    expect(await core.siteForToken(token)).toBeNull();
    await core.admin.setSiteSuspended(claimed.id, false);
    await core.admin.setSiteSuspended(anon.id, false);
    expect((await core.getSite(claimed.id)).status).toBe('claimed');
    expect((await core.getSite(anon.id)).status).toBe('anonymous');
  });

  it('lists form messages across sites, domains and failed checks', async () => {
    const { core, db } = await setup();
    const site = await publishedSite(core);
    await core.recordSubmission(site.id, 'contact', { email: 'v@example.com', msg: '<b>hi</b>' });
    const subs = await core.admin.listSubmissions();
    expect(subs.rows[0]).toMatchObject({ siteSlug: site.slug, form: 'contact' });
    expect(subs.rows[0]!.fields.msg).toBe('<b>hi</b>'); // raw: the UI escapes
    await db
      .prepare(
        `INSERT INTO custom_domains (hostname, site_id, status, created_at) VALUES ('www.example.com', ?, 'pending', 1)`,
      )
      .bind(site.id)
      .run();
    expect((await core.admin.listAllDomains('pending'))[0]!.hostname).toBe('www.example.com');
    expect(await core.admin.listAllDomains('active')).toHaveLength(0);
    await db
      .prepare(
        `UPDATE commits SET verify_state = 'failed', verify_error = 'Home 500' WHERE site_id = ?`,
      )
      .bind(site.id)
      .run();
    expect((await core.admin.listFailedChecks())[0]).toMatchObject({ error: 'Home 500' });
  });
});
