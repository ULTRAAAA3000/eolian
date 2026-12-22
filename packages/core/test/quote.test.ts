import { describe, expect, it } from 'vitest';
import { applyMigrations, callTool, createCore, MemoryBlobStore } from '../src';
import {
  chosen,
  describeQuoteConfig,
  draftLines,
  estimate,
  linesTotal,
  stageAmounts,
  validateQuoteConfig,
} from '../src/quote/config';
import { isIban, paymentCode, validatePayTo } from '../src/quote/pay';
import { cleanPhoto } from '../src/quote/photo';
import { QUOTE_CAPS } from '../src/quote/store';
import { enc, PAGE, sqliteD1, toolCtx } from './helpers';

const DAY = 86_400_000;
const NOW = Date.parse('2027-03-01T06:00:00Z');
const IBAN = 'CZ6508000000192000145399';
const CONFIG = {
  timezone: 'Europe/Prague',
  jobs: [
    {
      name: 'Painting',
      base: 500,
      unit: 'm²',
      rate: 180,
      minSize: 5,
      maxSize: 500,
      minimum: 3000,
      spread: 10,
      options: [
        { name: 'Ceiling', price: 40, perUnit: true },
        { name: 'Travel', price: 500 },
      ],
    },
    { name: 'Something else', onRequest: true },
  ],
  stages: [
    { name: 'Deposit', percent: 30 },
    { name: 'When done', percent: 70 },
  ],
  askReview: true,
};
/** The smallest thing that is a JPEG: start, a scan marker, end. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9]);

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const clock = { now: NOW };
  const blobs = new MemoryBlobStore();
  let n = 0;
  const core = createCore({
    db,
    blobs,
    runtime: { now: () => clock.now, id: (p) => `${p}_${(++n).toString(16).padStart(10, '0')}` },
  });
  const owner = await core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
  const site = await core.createSite({ name: 'Blue Door', accountId: owner.id });
  const config = await core.saveQuoteConfig(site.id, CONFIG);
  const ask = (email = 'a@example.com') =>
    core.requestQuote(site.id, config, {
      job: 'painting',
      size: 62,
      options: ['travel'],
      name: 'Ann',
      email,
      description: 'Two rooms',
    });
  const get = async (id: string) => (await core.getQuoteRequest(site.id, id))!;
  return { db, core, site, owner, config, clock, blobs, ask, get };
}

describe('counting', () => {
  const config = validateQuoteConfig(CONFIG);
  it('adds base, size and options and shows a range', () => {
    const choice = chosen(config, { job: 'painting', size: '62', options: ['ceiling', 'travel'] });
    // 500 + 62*180 + 62*40 + 500 = 14640 Kč
    expect(linesTotal(draftLines(choice))).toBe(1_464_000);
    expect(estimate(choice)).toEqual({ low: 1_317_000, high: 1_611_000 });
  });
  it('charges at least the minimum', () => {
    const lines = draftLines(chosen(config, { job: 'painting', size: 5 }));
    expect(linesTotal(lines)).toBe(300_000);
    expect(lines.at(-1)!.label).toBe('Minimum charge');
  });
  it('refuses a size outside the limits and gives no range for hand-priced work', () => {
    expect(() => chosen(config, { job: 'painting', size: 4 })).toThrow(/between/);
    expect(() => chosen(config, { job: 'painting', size: '1e9' })).toThrow();
    expect(estimate(chosen(config, { job: 'something-else' }))).toBeNull();
    // A linked price that is over: no number is better than "0".
    const [job] = config.jobs;
    const free = { ...job!, base: 0, rate: 0, minimum: 0, priceFact: 'price.paint' };
    expect(estimate({ job: free, size: 5, options: [] })).toBeNull();
  });
  it('splits into stages without losing a haléř', () => {
    expect(stageAmounts(100_001, CONFIG.stages).map((s) => s.amount)).toEqual([30_000, 70_001]);
  });
  it('checks what the owner writes', () => {
    expect(() =>
      validateQuoteConfig({ ...CONFIG, stages: [{ name: 'Half', percent: 50 }] }),
    ).toThrow(/100/);
    expect(() =>
      validateQuoteConfig({ ...CONFIG, jobs: [{ name: 'Pay at evil.com', base: 1 }] }),
    ).toThrow(/links/);
    expect(() => validateQuoteConfig({ ...CONFIG, jobs: [{ name: 'Free?' }] })).toThrow(/price/);
  });
});

describe('payment and photos', () => {
  it('checks the IBAN and writes both codes', () => {
    expect(isIban(IBAN)).toBe(true);
    expect(isIban(IBAN.replace('5399', '5398'))).toBe(false);
    expect(() => validatePayTo({ iban: 'CZ00', payee: 'X' })).toThrow(/IBAN/);
    const to = validatePayTo({ iban: 'cz65 0800 0000 1920 0014 5399', payee: 'Jana Nová' })!;
    expect(paymentCode(to, 123_450, 'CZK', 1001)).toBe(
      `SPD*1.0*ACC:${IBAN}*AM:1234.50*CC:CZK*X-VS:1001*MSG:Quote 1001`,
    );
    expect(paymentCode(to, 1_000_000_000, 'CZK', 7)).toBeNull();
    expect(paymentCode(to, 1000, 'EUR', 7)!.split('\n')).toContain('EUR10.00');
    expect(paymentCode(to, 1000, 'USD', 7)).toBeNull();
  });
  it('takes pictures only and cuts what follows them', () => {
    const tail = new Uint8Array([...JPEG, 1, 2, 3]);
    expect(cleanPhoto(tail).bytes).toEqual(JPEG);
    expect(() => cleanPhoto(enc('<svg onload=alert(1)>'))).toThrow(/JPEG/);
    expect(() => cleanPhoto(new Uint8Array(1_500_001))).toThrow(/1.5 MB/);
  });
});

describe('a request', () => {
  it('reaches the owner only once confirmed, and follows one path to the end', async () => {
    const { core, site, clock, ask, get } = await world();
    const { request, token } = await ask();
    expect(await core.listQuoteRequests(site.id)).toEqual([]);
    expect((await core.quoteByToken(token))!.id).toBe(request.id);
    expect(await core.confirmQuoteRequest(request)).toBe(true);
    expect(await core.confirmQuoteRequest(request)).toBe(false);
    expect(request.number).toBe(1001);
    await core.setQuotePayTo(site.id, { iban: IBAN, payee: 'Jana' });

    await core.saveQuoteDraft(site.id, request.id, {
      lines: [{ label: 'Painting', qty: '62', unit: 'm²', price: '180' }],
    });
    const sent = await core.sendQuote(site.id, request.id);
    expect(sent.sent!.total).toBe(1_116_000);
    expect(sent.sent!.stages.map((s) => s.amount)).toEqual([334_800, 781_200]);

    // A later draft does not change what the client sees.
    await core.saveQuoteDraft(site.id, request.id, { lines: [{ label: 'More', price: '1' }] });
    expect((await get(request.id)).sent!.total).toBe(1_116_000);
    // Nor can the client accept a version they were not shown.
    expect(await core.answerQuote(request.id, sent.revision - 1, true)).toBe(false);
    expect(await core.answerQuote(request.id, sent.revision, true)).toBe(true);
    expect(await core.answerQuote(request.id, sent.revision, false)).toBe(false);
    await expect(core.saveQuoteDraft(site.id, request.id, { lines: [] })).rejects.toThrow(
      /no longer/,
    );

    await core.markQuotePaid(site.id, request.id, 0, true);
    expect((await get(request.id)).paid).toEqual({ '0': clock.now });
    await core.markQuotePaid(site.id, request.id, 0, false);
    expect((await get(request.id)).paid).toEqual({});
    expect(await core.reviewQuote(request.id, 5, 'Early', true)).toBe(false);
    expect(await core.finishQuote(site.id, request.id)).toBe(true);
    expect(await core.reviewQuote(request.id, 5, 'Good', true)).toBe(true);
    expect(await core.reviewQuote(request.id, 1, 'Again', true)).toBe(false);
  });

  it('cannot be accepted after its date, and reminds the owner once', async () => {
    const { core, site, clock, ask } = await world();
    const { request } = await ask();
    await core.confirmQuoteRequest(request);
    const sent = await core.sendQuote(site.id, request.id);
    await core.markQuoteOpened(request.id);
    clock.now += 4 * DAY;
    expect((await core.claimSilentQuotes()).map((r) => r.id)).toEqual([request.id]);
    expect(await core.claimSilentQuotes()).toEqual([]);
    clock.now += 20 * DAY;
    expect(await core.answerQuote(request.id, sent.revision, true)).toBe(false);
  });

  it('limits photos, keeps them to their site and deletes them with the request', async () => {
    const { core, site, clock, ask, blobs } = await world();
    const { request, uploadKey } = await ask();
    for (let i = 0; i < 4; i++) await core.addQuotePhoto(site.id, uploadKey, JPEG);
    await expect(core.addQuotePhoto(site.id, uploadKey, JPEG)).rejects.toThrow(/No more/);
    const [photo] = await core.listQuotePhotos(site.id, request.id);
    expect((await core.readQuotePhoto(site.id, photo!.id))!.kind).toBe('jpeg');
    expect(await core.readQuotePhoto('site_other', photo!.id)).toBeNull();
    await expect(core.addQuotePhoto('site_other', uploadKey, JPEG)).rejects.toThrow(/closed/);
    clock.now += QUOTE_CAPS.uploadMs + 1;
    await expect(core.addQuotePhoto(site.id, uploadKey, JPEG)).rejects.toThrow(/closed/);
    await core.deleteQuoteRequest(site.id, request.id);
    expect(blobs.map.size).toBe(0);
    // The number was a payment reference: it is not handed out again.
    expect((await ask()).request.number).toBe(1002);
  });

  it('deletes what was never confirmed after a day, and everything with the site', async () => {
    const { core, site, owner, clock, ask, blobs, db } = await world();
    const first = await ask();
    await core.addQuotePhoto(site.id, first.uploadKey, JPEG);
    clock.now += DAY + 1;
    expect(await core.confirmQuoteRequest(first.request)).toBe(false);
    expect(await core.purgeQuotes()).toBe(1);
    expect(blobs.map.size).toBe(0);
    const second = await ask();
    await core.addQuotePhoto(site.id, second.uploadKey, JPEG);
    await core.deleteSite(owner.id, site.id);
    expect(blobs.map.size).toBe(0);
    for (const table of ['quote_sites', 'quote_requests', 'quote_links', 'quote_photos']) {
      const r = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
      expect(r!.n).toBe(0);
    }
  });

  it('limits open requests from one address', async () => {
    const { ask } = await world();
    for (let i = 0; i < QUOTE_CAPS.openPerEmail; i++) await ask();
    await expect(ask()).rejects.toThrow(/No more requests/);
  });
});

describe('agent tools', () => {
  it('need the extension, never take a bank account and wait while the form is live', async () => {
    const { core, site, owner } = await world();
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE()) }]);
    await core.publish(site.id, { message: 'v1', author: 'user' });
    const ctx = toolCtx(core, site.id);
    ctx.urls.quote = () => ({ page: 'p', inbox: 'i', settings: 's' });
    const run = (name: string, args: Record<string, unknown> = {}) => callTool(ctx, name, args);
    expect((await run('quote_get')).content[0].text).toMatch(/not installed/);
    await core.setExtensionConnection(owner.id, 'quote', { sealed: 'builtin' });
    // There is no such field: whatever an agent sends is ignored.
    await run('quote_setup', { ...CONFIG, payTo: { payee: 'x', iban: IBAN } });
    expect((await core.getQuoteSite(site.id))!.payTo).toBeNull();

    await core.setQuoteEnabled(site.id, true);
    const answer = await run('quote_setup', { jobs: [{ name: 'Painting', rate: 250 }] });
    expect(answer.content[0].text).toMatch(/NOT APPLIED|Saved/);
  });

  it('read prices in the form they are written, so a round trip changes nothing', async () => {
    const w = await world();
    await w.core.setExtensionConnection(w.owner.id, 'quote', { sealed: 'builtin' });
    const site = await w.core.getSite(w.site.id);
    const base = toolCtx(w.core, w.owner.id);
    const ctx = {
      ...base,
      resolveSite: async () => site,
      urls: { ...base.urls, quote: () => ({ page: 'p', inbox: 'i', settings: 's' }) },
    };
    const before = (await w.core.getQuoteSite(site.id))!.config;
    const got = await callTool(ctx, 'quote_get', {});
    const { config } = got.structuredContent as { config: { jobs: { rate: number }[] } };
    expect(config.jobs[0]!.rate).toBe(180);
    await callTool(ctx, 'quote_setup', { ...config });
    expect((await w.core.getQuoteSite(site.id))!.config).toEqual(before);
  });

  it('show the owner every word visitors would read', () => {
    const words = describeQuoteConfig(
      validateQuoteConfig({
        ...CONFIG,
        jobs: [
          { name: 'A', base: 1, description: 'Said about A' },
          { name: 'B', onRequest: true, description: 'Said about B', options: [{ name: 'Extra' }] },
        ],
      }),
    );
    for (const w of ['Said about A', 'Said about B', 'Extra']) expect(words).toContain(w);
  });
});
