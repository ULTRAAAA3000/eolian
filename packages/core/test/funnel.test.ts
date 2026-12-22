import { describe, expect, it } from 'vitest';
import {
  applyMigrations,
  createCore,
  HOME_SITE_ID,
  MIGRATIONS,
  purgeAnalytics,
  purgeExpiredSites,
  SIGNUP_SITE_ID,
} from '../src';
import { MemoryBlobStore } from '../src/adapters';
import { enc, PAGE, sqliteD1 } from './helpers';

const DAY = 86_400_000;
const START = 1_800_000_000_000;
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148';

async function world(db = sqliteD1(), migrate = true) {
  if (migrate) await applyMigrations(db);
  const blobs = new MemoryBlobStore();
  const clock = { t: START };
  let n = 0;
  const core = createCore({
    db,
    blobs,
    runtime: {
      now: () => (clock.t += 1000),
      id: (p) => `${p}_${(++n).toString(16).padStart(10, '0')}`,
    },
  });
  const person = (who: string) =>
    core.upsertAccount({ googleSub: who, email: `${who}@example.com` });
  const write = (siteId: string, text: string) =>
    core.writeDraft(siteId, [{ path: 'index.html', content: enc(PAGE(text)) }]);
  const publish = async (siteId: string) => {
    await write(siteId, 'One');
    await core.publish(siteId, { message: 'Go', author: 'user' });
  };
  return { db, blobs, core, clock, person, write, publish };
}

describe('funnel', () => {
  it('nests each step in the one before and counts second-week edits', async () => {
    const { core, clock, person, write, publish, db, blobs } = await world();
    const ann = await person('ann');
    const bob = await person('bob');
    await person('eve'); // signs up and does nothing
    const annSite = await core.createSite({ name: 'Ann', accountId: ann.id });
    await publish(annSite.id);
    await core.createSite({ name: 'Bob', accountId: bob.id });
    // Made by an agent with no account: one claimed, one left to expire.
    const claimed = await core.createSite({ name: 'Claimed' });
    await publish(claimed.id);
    await core.claimSite(await core.createClaimCode(claimed.id), bob.id);
    const lost = await core.createSite({ name: 'Lost' });
    await publish(lost.id);

    clock.t = START + 3 * DAY;
    await write(annSite.id, 'Too soon');
    await purgeExpiredSites({ db, blobs, runtime: { now: () => clock.t, id: (p) => p } });

    let r = await core.admin.funnelReport({ days: 30 });
    expect(r.accounts).toMatchObject({ made: 3, withSite: 2, published: 2, dueWeek2: 0 });
    // The expired site is gone, its row in the funnel is not.
    expect(r.sites.withoutAccount).toMatchObject({ made: 2, published: 2, owned: 1, dueWeek2: 0 });
    expect(r.sites.withAccount).toMatchObject({ made: 2, published: 1, owned: 1 });

    clock.t = START + 9 * DAY;
    await write(annSite.id, 'Back again');
    clock.t = START + 20 * DAY;
    await write(claimed.id, 'Too late');
    r = await core.admin.funnelReport({ days: 30 });
    expect(r.accounts).toMatchObject({ dueWeek2: 2, week2: 1 });
    expect(r.sites.withAccount).toMatchObject({ dueWeek2: 1, week2: 1 });
    expect(r.sites.withoutAccount).toMatchObject({ dueWeek2: 1, week2: 0 });
    // Outside the period, outside the numbers.
    expect((await core.admin.funnelReport({ days: 7 })).accounts.made).toBe(0);
  });

  it('counts visitors, the sign-up page and sources apart from customer sites', async () => {
    const { core, person } = await world();
    const view = (siteId: string, path: string, ip: string, referrer: string | null = null) =>
      core.recordPageView({ siteId, path, ip, referrer, userAgent: PHONE, host: 'eolian.app' });
    await person('early');
    expect((await core.admin.funnelReport()).visitsSince).toBeNull();
    expect((await core.admin.funnelReport()).accounts.madeSinceVisits).toBe(0);
    await view(HOME_SITE_ID, '/', '1.1.1.1', 'https://news.ycombinator.com/');
    await view(HOME_SITE_ID, '/signup', '1.1.1.1');
    await view(SIGNUP_SITE_ID, '/signup', '1.1.1.1');
    await view(SIGNUP_SITE_ID, '/signup', '1.1.1.1');
    await view(HOME_SITE_ID, '/', '2.2.2.2');
    const r = await core.admin.funnelReport();
    expect([r.visitors, r.signupVisitors]).toEqual([2, 1]);
    expect(r.sources).toEqual([
      { name: '', count: 1 },
      { name: 'news.ycombinator.com', count: 1 },
    ]);
    // Accounts from the day counting began, that day included.
    expect(r.accounts.madeSinceVisits).toBe(1);
  });

  it('fills the funnel from sites that already exist when it is added', async () => {
    const db = sqliteD1();
    const at = MIGRATIONS.findIndex((m) => m.name === 'funnel');
    const later = MIGRATIONS.splice(at);
    let w: Awaited<ReturnType<typeof world>>;
    try {
      w = await world(db);
      const ann = await w.person('ann');
      const claimed = await w.core.createSite({ name: 'Claimed' });
      await w.publish(claimed.id);
      await w.core.claimSite(await w.core.createClaimCode(claimed.id), ann.id);
      w.clock.t = START + 10 * DAY;
      await w.publish((await w.core.createSite({ name: 'Own', accountId: ann.id })).id);
      await w.write(claimed.id, 'Back');
      await w.core.publish(claimed.id, { message: 'Again', author: 'user' });
    } finally {
      MIGRATIONS.push(...later);
    }
    await applyMigrations(db);
    const r = await w.core.admin.funnelReport({ days: 365 });
    expect(r.sites.withoutAccount).toMatchObject({ made: 1, published: 1, owned: 1 });
    expect(r.sites.withAccount).toMatchObject({ made: 1, published: 1, owned: 1 });
    w.clock.t = START + 30 * DAY;
    expect((await w.core.admin.funnelReport({ days: 90 })).sites.withoutAccount.week2).toBe(1);
  });

  it('forgets who owned a site when the account is erased, and old rows altogether', async () => {
    const { core, db, person, publish } = await world();
    const ann = await person('ann');
    const site = await core.createSite({ name: 'Ann', accountId: ann.id });
    await publish(site.id);
    await core.deleteAccount(ann.id);
    const rows = () => db.prepare(`SELECT account_id FROM funnel_sites`).all();
    expect((await rows()).results).toEqual([{ account_id: null }]);
    await purgeAnalytics({ db, now: START + 401 * DAY });
    expect((await rows()).results).toEqual([]);
  });
});
