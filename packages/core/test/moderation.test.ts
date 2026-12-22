import { describe, expect, it } from 'vitest';
import { analyzeAbuse, REVIEW_SCORE } from '../src/checks/abuse';
import { parseSiteAddress, scanLive } from '../src/moderation';
import { purgeAuthData } from '../src/maintenance';
import { enc, PAGE, setup } from './helpers';

const file = (path: string, body: string) => ({
  path,
  size: body.length,
  bytes: async () => enc(body),
});
const codes = async (body: string, anonymous = false, slug = 'cafe-1') => {
  const r = await analyzeAbuse([file('index.html', body)], { anonymous, slug });
  return { blocked: r.blockers.map((b) => b.code), all: r.signals.map((s) => s.code), r };
};

const PASSWORD = '<form><input type="email"><input type="password" name="p"></form>';

describe('abuse analysis', () => {
  it('blocks password and card fields only while a site is unclaimed', async () => {
    expect((await codes(PAGE('Login', PASSWORD), true)).blocked).toEqual(['password_field']);
    const claimed = await codes(PAGE('Login', PASSWORD));
    expect(claimed.blocked).toEqual([]);
    expect(claimed.r.score).toBeGreaterThanOrEqual(REVIEW_SCORE);
    const card = '<input autocomplete="cc-number"><input name="cvv">';
    expect((await codes(PAGE('Pay', card), true)).blocked).toEqual(['card_field']);
  });

  it('blocks brand imitation with credentials, but not a social sign-in button', async () => {
    expect((await codes(PAGE('PayPal - Log in', PASSWORD))).blocked).toContain('brand_credentials');
    expect((await codes(PAGE('Sign in with Google', PASSWORD))).blocked).toEqual([]);
    expect((await codes(PAGE('We accept PayPal'))).all).toEqual(['brand_heading']);
  });

  it('blocks wallet phrase collection, not an article about it', async () => {
    const ask = '<p>Enter your 12-word recovery phrase</p><textarea></textarea>';
    expect((await codes(PAGE('Restore', ask))).blocked).toEqual(['wallet_phrase']);
    const named = '<input name="seed_phrase">';
    expect((await codes(PAGE('Restore', named))).blocked).toEqual(['wallet_phrase']);
    const article = '<p>Never share your recovery phrase with anyone.</p><input type="email">';
    expect((await codes(PAGE('Safety', article))).blocked).toEqual([]);
  });

  it('never lets secrets go to the Eolian form endpoint', async () => {
    const form =
      '<form action="https://eolian.app/f/cafe/login" method="post"><input type="password"></form>';
    expect((await codes(PAGE('Members', form))).blocked).toContain('eolian_form_credentials');
  });

  it('leaves ordinary pages alone', async () => {
    const ok =
      '<form action="https://eolian.app/f/cafe/contact"><input name="email"><textarea name="message"></textarea></form><!-- <input type="password"> -->';
    const r = await codes(PAGE('Blue Door Cafe', ok), true);
    expect(r.all).toEqual([]);
  });
});

describe('site addresses in reports', () => {
  it('reads slugs, site links, preview links and custom domains', () => {
    const at = (s: string) => parseSiteAddress(s, 'eolian.fyi');
    expect(at('cafe-1')).toEqual({ slug: 'cafe-1' });
    expect(at('https://Cafe-1.eolian.fyi/menu?x=1')).toEqual({ slug: 'cafe-1' });
    expect(at('cafe-1.eolian.fyi')).toEqual({ slug: 'cafe-1' });
    expect(at('https://eolian.app/s/cafe-1/')).toEqual({ slug: 'cafe-1' });
    expect(at('www.blue.example')).toEqual({ hostname: 'www.blue.example' });
    expect(at('a.b.eolian.fyi')).toBeNull();
    expect(at('not a link')).toBeNull();
  });
});

async function world() {
  const w = await setup();
  const owner = await w.core.upsertAccount({ googleSub: 'g', email: 'o@example.com' });
  const publish = async (body: string, accountId: string | undefined = owner.id) => {
    const site = await w.core.createSite({ name: 'Blue Door', accountId });
    await w.core.writeDraft(site.id, [{ path: 'index.html', content: enc(body) }]);
    await w.core.publish(site.id, { message: 'v1', author: 'user' });
    return site;
  };
  return { ...w, owner, publish };
}

describe('publish blocking', () => {
  it('refuses a password page on an unclaimed site and accepts it once claimed', async () => {
    const { core, owner } = await world();
    const site = await core.createSite({ name: 'x' });
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE('In', PASSWORD)) }]);
    await expect(core.publish(site.id, { message: 'v1', author: 'user' })).rejects.toMatchObject({
      code: 'blocked',
    });
    expect((await core.checkDraft(site.id)).map((f) => f.code)).toContain('C-011');
    const code = await core.createClaimCode(site.id);
    await core.claimSite(code, owner.id);
    await core.publish(site.id, { message: 'v1', author: 'user' });
  });
});

describe('scan, reports and takedown', () => {
  it('flags once, respects a dismissal, and reflects a fixed site', async () => {
    const { core, db, blobs, publish } = await world();
    const site = await publish(PAGE('Login', PASSWORD));
    await publish(PAGE('Menu'));
    expect(await scanLive({ db, blobs })).toEqual({ scanned: 2, flagged: 1 });
    expect(await scanLive({ db, blobs })).toEqual({ scanned: 0, flagged: 0 });
    expect((await core.moderation.listFlags()).map((f) => f.siteId)).toEqual([site.id]);

    expect(await core.moderation.clearFlag(site.id)).toBe(true);
    const again = async (body: string) => {
      await core.writeDraft(site.id, [{ path: 'index.html', content: enc(body) }]);
      await core.publish(site.id, { message: 'next', author: 'user' });
      await scanLive({ db, blobs });
      return (await core.moderation.listFlags()).length;
    };
    expect(await again(PAGE('Log in here', PASSWORD))).toBe(0);
    expect(await again(PAGE('Verify your account', PASSWORD))).toBe(1);
    expect(await again(PAGE('Menu'))).toBe(0);
  });

  it('gives up on unreadable files after a few tries', async () => {
    const { db, publish } = await world();
    await publish(PAGE('Menu'));
    const broken = { get: async () => null, put: async () => {}, delete: async () => {} };
    for (let i = 0; i < 6; i++) await scanLive({ db, blobs: broken });
    const r = await db.prepare(`SELECT abuse_scanned_at AS n FROM commits`).first<{ n: number }>();
    expect(r!.n).toBe(-5);
  });

  it('takes a reported site down, closes the report and can restore it', async () => {
    const { core, db, publish } = await world();
    const site = await publish(PAGE('Menu'));
    const token = await core.issueSiteToken(site.id);
    const report = { site, category: 'phishing', details: 'It steals logins', ipHash: 'a' };
    expect((await core.moderation.createReport(report)).duplicate).toBe(false);
    expect((await core.moderation.createReport(report)).duplicate).toBe(true);
    await expect(
      core.moderation.createReport({ ...report, ipHash: 'b', category: 'nonsense' }),
    ).rejects.toThrow();

    const { ownerEmail } = await core.moderation.takeDown(site.id, 'Phishing');
    expect(ownerEmail).toBe('o@example.com');
    expect(await core.siteForToken(token)).toBeNull();
    expect(await core.moderation.queueCounts()).toEqual({ reports: 0, flags: 0 });
    expect((await core.moderation.listReports())[0]!.status).toBe('actioned');
    await expect(core.publish(site.id, { message: 'v2', author: 'user' })).rejects.toThrow();

    await core.moderation.restore(site.id);
    expect((await core.getSite(site.id)).status).toBe('claimed');

    // Closed reports are dropped after the retention period.
    await purgeAuthData({ db, runtime: { now: () => 2_000_000_000_000, id: (p) => p } });
    expect(await core.moderation.listReports()).toEqual([]);
  });

  it('adds the report line only when asked, with its own etag', async () => {
    const { core, publish } = await world();
    const site = await publish(PAGE('Menu'));
    const plain = await core.serve(site.id, '/');
    const marked = await core.serve(site.id, '/', {
      reportUrl: 'https://eolian.app/report?site=x&y="',
    });
    const html = new TextDecoder().decode(marked.body!);
    expect(html).toContain('data-eolian-report');
    expect(html).toContain('site=x&amp;y=&quot;');
    expect(html.indexOf('data-eolian-report')).toBeLessThan(html.indexOf('</body>'));
    expect(new TextDecoder().decode(plain.body!)).not.toContain('data-eolian-report');
    expect(marked.headers.etag).not.toBe(plain.headers.etag);
    // The same with the files made for AI switched on, as the live Worker serves them.
    const live = await core.serve(site.id, '/', {
      baseUrl: 'https://x.eolian.fyi/',
      reportUrl: 'https://eolian.app/report?site=x',
    });
    expect(new TextDecoder().decode(live.body!)).toContain('data-eolian-report');
  });
});
