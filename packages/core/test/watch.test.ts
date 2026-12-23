import { describe, expect, it } from 'vitest';
import { unlink } from '../src/watch/scan';
import type { LinkState, WatchNet } from '../src/watch/types';
import { enc, PAGE, setup } from './helpers';

const HOUR = 3600_000;
const OWN = { ownHosts: ['.eolian.fyi', 'eolian.app'] };

const net = (states: Record<string, LinkState>, asked: string[] = []): WatchNet => ({
  link: async (url) => {
    asked.push(url);
    return states[url] ?? 'ok';
  },
  domainExpiry: async () => null,
});

/** A published site with an owner, and a clock that can be moved forward. */
async function published(body: string) {
  const s = await setup();
  const account = await s.core.upsertAccount({ email: 'owner@example.com', googleSub: 'g1' });
  const site = await s.core.createSite({ name: 'Cafe', accountId: account.id });
  await s.core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE('Cafe', body)) }]);
  await s.core.publish(site.id, { message: 'first', author: 'user' });
  return { ...s, site, accountId: account.id };
}

/** The runtime of the tests counts one second per look at the clock; this jumps ahead. */
async function later(db: Awaited<ReturnType<typeof setup>>['db'], ms: number) {
  await db.prepare(`UPDATE watch_issues SET first_at = first_at - ?`).bind(ms).run();
  await db.prepare(`UPDATE watch_sites SET mailed_at = mailed_at - ?`).bind(ms).run();
}

const DEAD = 'https://gone.example.org/menu';
const BODY = `<p>See <a class="x" href="${DEAD}">our <b>menu</b></a> and <a href="https://ok.example.org/">map</a>.</p>`;

describe('watch', () => {
  it('believes a dead link only when it is still dead later', async () => {
    const { core, db, site, accountId } = await published(BODY);
    const n = net({ [DEAD]: 'gone' });
    await core.checkSite(site.id, n, OWN);
    expect((await core.watchState(site.id)).issues).toEqual([]);
    await core.checkSite(site.id, n, OWN);
    expect((await core.watchState(site.id)).issues).toEqual([]);
    await later(db, 7 * HOUR);
    await core.checkSite(site.id, n, OWN);
    const [issue] = (await core.watchState(site.id)).issues;
    expect(issue).toMatchObject({ kind: 'link', path: 'index.html', fix: { url: DEAD } });
    expect(await core.watchCounts(accountId)).toEqual(new Map([[site.id, 1]]));
  });

  it('keeps what it knew when the answer is doubtful, and forgets it when the link opens', async () => {
    const { core, db, site } = await published(BODY);
    await core.checkSite(site.id, net({ [DEAD]: 'gone' }), OWN);
    await later(db, 7 * HOUR);
    await core.checkSite(site.id, net({ [DEAD]: 'gone' }), OWN);
    await core.checkSite(site.id, net({ [DEAD]: 'unknown' }), OWN);
    expect((await core.watchState(site.id)).issues).toHaveLength(1);
    await core.checkSite(site.id, net({}), OWN);
    expect((await core.watchState(site.id)).issues).toEqual([]);
  });

  it('never fetches Eolian addresses, and reports a form that posts to another site', async () => {
    const { core, site } = await published(
      '<a href="https://other.eolian.fyi/">x</a><form method="post" action="https://eolian.app/f/somebody-else/contact"><input name="a"></form>',
    );
    const asked: string[] = [];
    await core.checkSite(site.id, net({}, asked), OWN);
    expect(asked).toEqual([]);
    expect((await core.watchState(site.id)).issues.map((i) => i.kind)).toEqual(['form']);
  });

  it('tells the owner once, at most once a day, and not at all when switched off', async () => {
    const { core, db, site } = await published(
      '<form method="post" action="https://eolian.app/f/somebody-else/contact"><input name="a"></form>',
    );
    await core.checkSite(site.id, net({}), OWN);
    const news = await core.watchNews(site.id);
    expect(news).toHaveLength(1);
    await core.markWatchMailed(
      site.id,
      news.map((i) => i.key),
    );
    await later(db, 48 * HOUR);
    expect(await core.watchNews(site.id)).toEqual([]);
    await db.prepare(`UPDATE watch_issues SET mailed_at = NULL`).run();
    await core.setWatchEmails(site.id, false);
    expect(await core.watchNews(site.id)).toEqual([]);
  });

  it('writes the repair into a new draft and leaves the live page alone', async () => {
    const { core, db, site } = await published(BODY);
    await core.checkSite(site.id, net({ [DEAD]: 'gone' }), OWN);
    await later(db, 7 * HOUR);
    await core.checkSite(site.id, net({ [DEAD]: 'gone' }), OWN);
    await core.writeDraft(site.id, [{ path: 'a.html', content: enc(PAGE('A')) }]);
    await expect(core.fixIssue(site.id, `link:${DEAD}`)).rejects.toThrow(/unpublished/);
    await core.discardDraft(site.id);
    expect(await core.fixIssue(site.id, `link:${DEAD}`)).toEqual(['index.html']);
    const text = async (ref: 'live' | 'draft') =>
      new TextDecoder().decode(await core.readFile(site.id, 'index.html', ref));
    expect(await text('draft')).toContain('<p>See our <b>menu</b> and <a href=');
    expect(await text('live')).toContain(DEAD);
  });

  it('gives every published site a turn and takes it back when the site goes', async () => {
    const { core, db, site, accountId } = await published(BODY);
    await core.enqueueWatch();
    expect(await core.dueForWatch(5)).toEqual([site.id]);
    expect(await core.dueForWatch(5)).toEqual([]);
    await core.checkSite(site.id, net({ [DEAD]: 'gone' }), OWN);
    await core.deleteSite(accountId, site.id);
    const left = await db.prepare(`SELECT COUNT(*) AS n FROM watch_sites`).first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  /** Dead twice, far enough apart. */
  async function confirmed(body = BODY) {
    const s = await published(body);
    await s.core.checkSite(s.site.id, net({ [DEAD]: 'gone' }), OWN);
    await later(s.db, 7 * HOUR);
    await s.core.checkSite(s.site.id, net({ [DEAD]: 'gone' }), OWN);
    return { ...s, key: `link:${DEAD}` };
  }

  it('does not mail again, nor forget "This is fine", when a link comes and goes', async () => {
    const { core, db, site, key } = await confirmed();
    await core.markWatchMailed(site.id, [key]);
    await core.dismissIssue(site.id, key);
    await core.checkSite(site.id, net({}), OWN);
    expect((await core.watchState(site.id)).issues).toEqual([]);
    await core.checkSite(site.id, net({ [DEAD]: 'gone' }), OWN);
    expect((await core.watchState(site.id)).issues).toEqual([]);
    await later(db, 48 * HOUR);
    await core.checkSite(site.id, net({ [DEAD]: 'gone' }), OWN);
    expect((await core.watchState(site.id)).issues).toMatchObject([{ dismissed: true }]);
    await core.dismissIssue(site.id, key, false);
    expect(await core.watchNews(site.id)).toEqual([]);
  });

  it('forgets a problem that stayed away for a week', async () => {
    const { core, db, site, key } = await confirmed();
    await core.markWatchMailed(site.id, [key]);
    await core.checkSite(site.id, net({}), OWN);
    await db
      .prepare(`UPDATE watch_issues SET gone_at = gone_at - ?`)
      .bind(192 * HOUR)
      .run();
    await core.checkSite(site.id, net({}), OWN);
    expect(await db.prepare(`SELECT COUNT(*) AS n FROM watch_issues`).first()).toEqual({ n: 0 });
  });

  it('asks at most 40 links in one look', async () => {
    const many = Array.from({ length: 90 }, (_, i) => `https://l${i}.example.org/`);
    const { core, site } = await published(many.map((u) => `<a href="${u}">x</a>`).join(''));
    const asked: string[] = [];
    await core.checkSite(site.id, net({}, asked), OWN);
    expect(asked).toHaveLength(40);
  });

  it('repairs the link on every page, also when one write cannot take them all', async () => {
    const { core, db, site } = await published(BODY);
    const files = Array.from({ length: 130 }, (_, i) => ({
      path: `p${i}.html`,
      content: enc(PAGE(`P${i}`, BODY)),
    }));
    await core.writeDraft(site.id, files.slice(0, 100));
    await core.writeDraft(site.id, files.slice(100));
    await core.publish(site.id, { message: 'more', author: 'user' });
    await core.checkSite(site.id, net({ [DEAD]: 'gone' }), OWN);
    await later(db, 7 * HOUR);
    await core.checkSite(site.id, net({ [DEAD]: 'gone' }), OWN);
    expect(await core.fixIssue(site.id, `link:${DEAD}`)).toHaveLength(131);
  });

  it('does not call a message lost when the mail was off or the owner took it out of spam', async () => {
    const { core, db, site } = await published('<p>x</p>');
    const off = { notifyEmail: false, webhookUrl: '', blockedWords: '' };
    await core.saveFormSettings(site.id, off);
    await core.recordSubmission(site.id, 'contact', { text: 'while it was off' });
    await core.saveFormSettings(site.id, { ...off, notifyEmail: true });
    const odd = await core.recordSubmission(site.id, 'contact', { text: 'looked like spam' });
    await core.setSubmissionSpam(site.id, odd.id, true);
    await core.setSubmissionSpam(site.id, odd.id, false);
    const age = () =>
      db
        .prepare(`UPDATE form_submissions SET created_at = created_at - ?`)
        .bind(2 * HOUR)
        .run();
    await age();
    await core.checkSite(site.id, net({}), OWN);
    expect((await core.watchState(site.id)).issues).toEqual([]);
    await core.recordSubmission(site.id, 'contact', { text: 'really lost' });
    await age();
    await core.checkSite(site.id, net({}), OWN);
    expect((await core.watchState(site.id)).issues.map((i) => i.kind)).toEqual(['mail']);
  });

  it('keeps an expiry warning when the registry does not answer', async () => {
    const { core, db, site } = await published('<p>x</p>');
    await core.addDomain(site.id, 'cafe.example.org');
    await db.prepare(`UPDATE custom_domains SET verified_at = created_at, status = 'active'`).run();
    const ends = (at: number | null): WatchNet => ({ ...net({}), domainExpiry: async () => at });
    await core.checkSite(site.id, ends(1_800_000_000_000 + 240 * HOUR), OWN);
    await core.checkSite(site.id, ends(null), OWN);
    expect((await core.watchState(site.id)).issues).toMatchObject([
      { title: 'cafe.example.org expires soon' },
    ]);
  });

  it('says so when the domain was switched off, not only when the record went missing', async () => {
    const { core, db, site } = await published('<p>x</p>');
    await core.addDomain(site.id, 'cafe.example.org');
    const kinds = async () => (await core.watchState(site.id)).issues.map((i) => i.key);
    await db
      .prepare(`UPDATE custom_domains SET verified_at = created_at, missing_since = created_at`)
      .run();
    await core.checkSite(site.id, net({}), OWN);
    expect(await kinds()).toEqual(['domain:cafe.example.org']);
    await db
      .prepare(
        `UPDATE custom_domains SET verified_at = NULL, missing_since = NULL, status = 'failed',
         error = 'The TXT record disappeared'`,
      )
      .run();
    await core.checkSite(site.id, net({}), OWN);
    expect(await kinds()).toEqual(['domain:cafe.example.org:off']);
  });

  it('unlinks only the address asked for', () => {
    expect(
      unlink(
        '<a href="/a">a</a><a href="https://x.org/?a=1&amp;b=2">b</a>',
        'https://x.org/?a=1&b=2',
      ),
    ).toBe('<a href="/a">a</a>b');
    expect(unlink('<a href="/a">a</a>', 'https://x.org/')).toBeNull();
  });
});
