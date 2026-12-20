import { describe, expect, it } from 'vitest';
import { MemoryBlobStore } from '../src/adapters';
import { ADMIN_ABSOLUTE_MS, ADMIN_IDLE_MS } from '../src/admin';
import { createCore } from '../src/core';
import { applyMigrations } from '../src/schema';
import { sqliteD1 } from './helpers';

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  let t = 1_800_000_000_000;
  const rt = {
    now: () => t,
    id: (p: string) => `${p}_${Math.random().toString(16).slice(2, 12)}`,
  };
  const core = createCore({ db, blobs: new MemoryBlobStore(), runtime: rt });
  return { core, db, advance: (ms: number) => (t += ms) };
}

describe('admin store', () => {
  it('sessions: valid, idle timeout, absolute timeout, revoke', async () => {
    const { core, advance } = await world();
    const a = core.admin;
    const { token } = await a.createSession({ userAgent: 'x' });
    expect(await a.sessionFor(token)).not.toBeNull();
    expect(await a.sessionFor('adm_nope')).toBeNull();
    expect(await a.sessionFor('ses_' + token.slice(4))).toBeNull();
    advance(ADMIN_IDLE_MS - 1000);
    expect(await a.sessionFor(token)).not.toBeNull(); // refreshes idle clock
    advance(ADMIN_IDLE_MS - 1000);
    expect(await a.sessionFor(token)).not.toBeNull();
    advance(ADMIN_IDLE_MS + 1);
    expect(await a.sessionFor(token)).toBeNull();

    const second = await a.createSession();
    for (let i = 0; i < 9; i++) {
      advance(ADMIN_IDLE_MS - 1000);
      if (i < 7) await a.sessionFor(second.token);
    }
    expect(await a.sessionFor(second.token)).toBeNull();
    expect(ADMIN_ABSOLUTE_MS).toBeGreaterThan(ADMIN_IDLE_MS);

    const third = await a.createSession();
    await a.deleteSession(third.token);
    expect(await a.sessionFor(third.token)).toBeNull();
    const fourth = await a.createSession();
    expect(await a.deleteAllSessions()).toBeGreaterThanOrEqual(1);
    expect(await a.sessionFor(fourth.token)).toBeNull();
  });

  it('counts per window and claims one-time keys once', async () => {
    const { core, advance } = await world();
    const a = core.admin;
    expect(await a.hit('ip:1', 60_000)).toBe(1);
    expect(await a.hit('ip:1', 60_000)).toBe(2);
    expect(await a.hit('ip:2', 60_000)).toBe(1);
    advance(120_000);
    expect(await a.count('ip:1', 60_000)).toBe(0);
    expect(await a.claimOnce('totp:5')).toBe(true);
    expect(await a.claimOnce('totp:5')).toBe(false);
    await a.cleanup();
    expect(await a.claimOnce('totp:5')).toBe(false); // markers outlive a code's validity
  });

  it('keeps an audit log, newest first, with paging and prefix filter', async () => {
    const { core } = await world();
    const a = core.admin;
    await a.audit('login.ok', '', '', 'h');
    await a.audit('site.suspend', 'site_1', { reason: 'spam' });
    await a.audit('login.failed');
    const all = await a.listAudit();
    expect(all.map((e) => e.action)).toEqual(['login.failed', 'site.suspend', 'login.ok']);
    expect(all[1]!.detail).toBe('{"reason":"spam"}');
    expect((await a.listAudit({ before: all[0]!.id, limit: 1 }))[0]!.action).toBe('site.suspend');
    expect((await a.listAudit({ action: 'login' })).length).toBe(2);
  });

  it('overview counts and fills days', async () => {
    const { core } = await world();
    const acc = await core.upsertAccount({ googleSub: 'g1', email: 'a@b.co' });
    await core.createSite({ name: 'One', accountId: acc.id });
    await core.createSite({ name: 'Two' });
    const o = await core.admin.overview();
    expect(o.accounts.total).toBe(1);
    expect(o.sites.total).toBe(2);
    expect(o.sitesPerDay).toHaveLength(14);
    expect(o.sitesPerDay.at(-1)!.count).toBe(2);
    expect(o.commits.total).toBe(0);
  });

  it('series fills every day and clamps the range', async () => {
    const { core } = await world();
    await core.createSite({ name: 'One' });
    const s = await core.admin.series(30);
    expect(s.sites).toHaveLength(30);
    expect(s.sites.at(-1)!.count).toBe(1);
    expect(s.accounts.every((d) => d.count === 0)).toBe(true);
    expect((await core.admin.series(100000)).commits).toHaveLength(365);
  });

  it('a blocked account cannot use its dashboard session', async () => {
    const { core, db } = await world();
    const acc = await core.upsertAccount({ googleSub: 'g1', email: 'a@b.co' });
    const { token } = await core.createSession(acc.id);
    expect(await core.accountForSession(token)).not.toBeNull();
    await db.prepare(`UPDATE accounts SET blocked_at = 1 WHERE id = ?`).bind(acc.id).run();
    expect(await core.accountForSession(token)).toBeNull();
  });
});
