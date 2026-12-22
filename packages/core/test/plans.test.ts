import { describe, expect, it } from 'vitest';
import { createCore } from '../src/core';
import { DEFAULT_LIMITS } from '../src/checks';
import { enc, PAGE, setup } from './helpers';

async function small(limits = { sites: 2, storageBytes: 400, formMessagesPerMonth: 3 }) {
  const { db, blobs } = await setup();
  let t = Date.UTC(2026, 11, 30);
  let n = 0;
  const clock = { set: (ms: number) => (t = ms) };
  const core = createCore(
    { db, blobs, runtime: { now: () => (t += 1000), id: (p) => `${p}_${++n}abcdef` } },
    DEFAULT_LIMITS,
    limits,
  );
  const account = await core.upsertAccount({ googleSub: 'g1', email: 'a@example.com' });
  return { core, account, clock };
}

describe('beta limits', () => {
  it('caps sites per account, also when claiming', async () => {
    const { core, account } = await small();
    await core.createSite({ name: 'One', accountId: account.id });
    const anonymous = await core.createSite({ name: 'Claim me' });
    const code = await core.createClaimCode(anonymous.id);
    await core.createSite({ name: 'Two', accountId: account.id });
    await expect(core.createSite({ name: 'Three', accountId: account.id })).rejects.toMatchObject({
      code: 'limit',
    });
    await expect(core.claimSite(code, account.id)).rejects.toMatchObject({
      code: 'limit',
    });
    // Sites without an owner are not counted, and the claim link still works later.
    await core.createSite({ name: 'Free' });
    expect(await core.peekClaimCode(code)).not.toBeNull();
  });

  it('caps the storage of all sites of an account', async () => {
    const { core, account } = await small();
    const a = await core.createSite({ name: 'A', accountId: account.id });
    const b = await core.createSite({ name: 'B', accountId: account.id });
    await core.writeDraft(a.id, [{ path: 'index.html', content: enc('a'.repeat(300)) }]);
    await expect(
      core.writeDraft(b.id, [{ path: 'index.html', content: enc('b'.repeat(200)) }]),
    ).rejects.toMatchObject({ code: 'limit' });
    await core.writeDraft(b.id, [{ path: 'index.html', content: enc('b'.repeat(50)) }]);
  });

  it('caps form messages per month and counts usage', async () => {
    const { core, account, clock } = await small({
      sites: 2,
      storageBytes: 10_000,
      formMessagesPerMonth: 3,
    });
    const site = await core.createSite({ name: 'A', accountId: account.id });
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE()) }]);
    await core.publish(site.id, { message: 'first', author: 'user' });
    for (let i = 1; i <= 3; i++) {
      const sub = await core.recordSubmission(site.id, 'contact', { message: 'hi' });
      expect(sub.usage?.used).toBe(i);
    }
    await expect(
      core.recordSubmission(site.id, 'contact', { message: 'hi' }),
    ).rejects.toMatchObject({ code: 'limit' });
    const usage = await core.plans.accountUsage(account.id);
    expect(usage).toMatchObject({ sites: 1, formMessages: 3, publishes: 1, month: '2026-12' });
    expect(usage.storageBytes).toBe(enc(PAGE()).byteLength);
    clock.set(Date.UTC(2027, 0, 1));
    expect((await core.recordSubmission(site.id, 'contact', { message: 'hi' })).usage?.used).toBe(
      1,
    );
  });

  it('keeps one Pro request per account and erases it with the account', async () => {
    const { core, account } = await small();
    await core.plans.setProInterest(account.id, { wishes: ['sites', 'nope'], note: ' hello ' });
    await core.plans.setProInterest(account.id, { wishes: ['forms'], note: 'again' });
    expect(await core.plans.getProInterest(account.id)).toMatchObject({
      wishes: ['forms'],
      note: 'again',
    });
    expect((await core.plans.listProInterest()).total).toBe(1);
    await core.deleteAccount(account.id);
    expect((await core.plans.listProInterest()).total).toBe(0);
  });
});
