import { describe, expect, it } from 'vitest';
import { callTool, deleteSiteData, pagePath, purgeAnalytics, type PageView } from '../src';
import { sourceOf, deviceOf } from '../src/analytics';
import { setup, toolCtx } from './helpers';

const PHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1 Mobile/15E148';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0';

describe('analytics helpers', () => {
  it('names pages, sources and devices', () => {
    expect([
      pagePath(''),
      pagePath('index.html'),
      pagePath('about.html'),
      pagePath('blog/'),
    ]).toEqual(['/', '/', '/about', '/blog']);
    expect(sourceOf('https://www.google.com/search?q=x', '', 'a.eolian.fyi')).toBe('google.com');
    expect(sourceOf('https://a.eolian.fyi/', '', 'a.eolian.fyi')).toBeNull();
    expect(sourceOf(null, '?utm_source=Newsletter', 'a.eolian.fyi')).toBe('newsletter');
    expect(sourceOf('not a url', '?ref=<script>', 'a.eolian.fyi')).toBe('');
    expect([deviceOf(PHONE), deviceOf(DESKTOP)]).toEqual(['phone', 'computer']);
  });
});

describe('analytics', () => {
  it('counts people once a day, keeps AI crawlers apart and counts messages as leads', async () => {
    const { core, db } = await setup();
    const site = await core.createSite({ name: 'Cafe' });
    const view = (o: Partial<PageView> = {}) =>
      core.recordPageView({
        siteId: site.id,
        path: '/',
        host: 'cafe.eolian.fyi',
        userAgent: PHONE,
        ip: '203.0.113.7',
        country: 'CZ',
        referrer: 'https://google.com/',
        ...o,
      });
    await view();
    await view({ path: '/menu', referrer: 'https://cafe.eolian.fyi/' });
    await view({ ip: '203.0.113.8', userAgent: DESKTOP, referrer: null, country: 'XX' });
    expect(await view({ userAgent: 'Mozilla/5.0 (compatible; GPTBot/1.2)' })).toBe('ai');
    expect(await view({ userAgent: 'Googlebot/2.1' })).toBe('skipped');
    expect(await view({ userAgent: null })).toBe('skipped');
    await core.recordSubmission(site.id, 'contact', { message: 'Hi' });

    const r = await core.analyticsReport(site.id, { days: 7 });
    expect([r.views, r.visitors, r.leads]).toEqual([3, 2, 1]);
    expect(r.daily).toHaveLength(7);
    expect(r.pages).toEqual([
      { name: '/', count: 2 },
      { name: '/menu', count: 1 },
    ]);
    expect(r.sources).toEqual([
      { name: '', count: 1 },
      { name: 'google.com', count: 1 },
    ]);
    expect(r.countries).toEqual([{ name: 'CZ', count: 1 }]);
    expect(r.forms).toEqual([{ name: 'contact', count: 1 }]);
    expect(r.aiReaders).toEqual([{ name: 'GPTBot', count: 1 }]);
    // Nothing that identifies a visitor is stored.
    const rows = await db.prepare('SELECT * FROM analytics_daily').all();
    expect(JSON.stringify(rows.results)).not.toMatch(/203\.0\.113|Mozilla/);

    const tool = await callTool(toolCtx(core, site.id), 'analytics_report', {});
    expect(tool.structuredContent?.message).toContain('2 visitors, 3 page views, 1 messages');
  });

  it('forgets salts after a day, old totals after a year and everything with the site', async () => {
    const { core, db, blobs } = await setup();
    const site = await core.createSite({ name: 'Cafe' });
    await core.recordPageView({
      siteId: site.id,
      path: '/',
      host: 'cafe.eolian.fyi',
      userAgent: DESKTOP,
      ip: '203.0.113.7',
    });
    const count = async (table: string) =>
      (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
    const tomorrow = 1_800_000_000_000 + 86_400_000;
    await purgeAnalytics({ db, now: tomorrow });
    expect([
      await count('analytics_salts'),
      await count('analytics_seen'),
      await count('analytics_daily'),
    ]).toEqual([0, 0, 1]);
    await purgeAnalytics({ db, now: tomorrow + 401 * 86_400_000 });
    expect(await count('analytics_daily')).toBe(0);
    await core.recordSubmission(site.id, 'contact', { message: 'Hi' });
    await deleteSiteData({ db, blobs }, site.id);
    expect(await count('analytics_daily')).toBe(0);
  });
});
