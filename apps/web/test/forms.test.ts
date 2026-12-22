import { describe, expect, it } from 'vitest';
import { BETA_LIMITS, MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { renderFormNotification } from '../src/lib/forms/email';
import { handleSubmission, type FormDeps } from '../src/lib/forms/handler';
import { MemoryStore } from '../src/lib/doctor/store';
import type { MailMessage, Mailer } from '../src/lib/waitlist/mailer';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';

async function world(
  opts: { claimed?: boolean; published?: boolean; formsPerMonth?: number } = {},
) {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() }, undefined, {
    ...BETA_LIMITS,
    formMessagesPerMonth: opts.formsPerMonth ?? BETA_LIMITS.formMessagesPerMonth,
  });
  const owner = await core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
  const site = await core.createSite({
    name: 'Blue Door',
    accountId: opts.claimed === false ? undefined : owner.id,
  });
  if (opts.published !== false) {
    await core.writeDraft(site.id, [
      {
        path: 'index.html',
        content: new TextEncoder().encode(
          '<!doctype html><title>x</title><meta name="description" content="d">',
        ),
      },
    ]);
    await core.publish(site.id, { message: 'v1', author: 'user' });
  }
  const sent: MailMessage[] = [];
  const mailer: Mailer = { send: async (m) => (sent.push(m), { status: 'sent' }) };
  const deps: FormDeps = { core, origin: ORIGIN, store: new MemoryStore(), mailer };
  return { core, site, deps, sent };
}

const submit = (
  slug: string,
  form: string,
  body: string | Record<string, string>,
  headers: Record<string, string> = {},
  deps?: FormDeps,
) =>
  handleSubmission(
    new Request(`${ORIGIN}/f/${slug}/${form}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        ...headers,
      },
      body: typeof body === 'string' ? body : new URLSearchParams(body).toString(),
    }),
    slug,
    form,
    deps!,
  );

describe('form endpoint', () => {
  it('warns the owner near the monthly limit and refuses messages past it', async () => {
    const { site, deps, sent } = await world({ formsPerMonth: 5 });
    const statuses = [];
    for (let i = 0; i < 6; i++) {
      deps.store = new MemoryStore(); // not testing the per-visitor rate limit here
      statuses.push((await submit(site.slug, 'contact', { message: `m${i}` }, {}, deps)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    const notices = sent.filter((m) => m.html.includes('Beta limits'));
    expect(notices.map((m) => m.subject)).toEqual([
      'Your forms are close to this month’s limit',
      'Your forms stopped taking messages this month',
    ]);
    expect(notices[0]!.html).toContain(`${ORIGIN}/dashboard/account/pro`);
  });

  it('stores the message, emails only the owner with a reply-to, and allows cross-origin posts', async () => {
    const { site, deps, sent, core } = await world();
    const res = await submit(
      site.slug,
      'contact',
      { name: 'Ann', email: 'ann@visitor.test', message: 'Hello <b>there</b>' },
      {},
      deps,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'owner@example.com', replyTo: 'ann@visitor.test' });
    expect(sent[0]!.unsubscribeUrl).toBeUndefined();
    expect(sent[0]!.html).toContain('Hello &lt;b&gt;there&lt;/b&gt;'); // escaped
    expect(sent[0]!.html).not.toContain('<b>there</b>');
    const inbox = await core.listSubmissions(site.id);
    expect(inbox.submissions[0]).toMatchObject({ form: 'contact', fields: { name: 'Ann' } });
  });

  it('rejects unknown, unpublished and unclaimed sites, bad names and bad bodies', async () => {
    const claimed = await world();
    expect((await submit('nope-123456', 'contact', { a: 'b' }, {}, claimed.deps)).status).toBe(404);
    expect((await submit(claimed.site.slug, 'Bad Name', { a: 'b' }, {}, claimed.deps)).status).toBe(
      404,
    );
    expect((await submit(claimed.site.slug, 'contact', {}, {}, claimed.deps)).status).toBe(400);
    expect(
      (await submit(claimed.site.slug, 'contact', 'x'.repeat(30_000), {}, claimed.deps)).status,
    ).toBe(400);
    expect(
      (
        await submit(
          claimed.site.slug,
          'contact',
          'a=b',
          { 'content-type': 'text/plain' },
          claimed.deps,
        )
      ).status,
    ).toBe(400);
    const unpublished = await world({ published: false });
    expect(
      (await submit(unpublished.site.slug, 'contact', { a: 'b' }, {}, unpublished.deps)).status,
    ).toBe(404);
    const anon = await world({ claimed: false });
    const r = await submit(anon.site.slug, 'contact', { a: 'b' }, {}, anon.deps);
    expect(r.status).toBe(403);
    expect(anon.sent).toHaveLength(0);
  });

  it('swallows honeypot submissions silently and answers browsers with a page', async () => {
    const { site, deps, sent, core } = await world();
    const bot = await submit(site.slug, 'contact', { message: 'buy', _gotcha: 'x' }, {}, deps);
    expect(bot.status).toBe(200);
    expect(sent).toHaveLength(0);
    expect((await core.listSubmissions(site.id)).submissions).toHaveLength(0);
    const page = await submit(
      site.slug,
      'contact',
      { message: 'hi' },
      { accept: 'text/html' },
      deps,
    );
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toContain('Thank you');
  });

  it('rate limits a visitor, and caps emails per site while still storing', async () => {
    const { site, deps, sent, core } = await world();
    const codes: number[] = [];
    for (let i = 0; i < 7; i++)
      codes.push(
        (
          await submit(
            site.slug,
            'contact',
            { m: String(i) },
            { 'cf-connecting-ip': '1.2.3.4' },
            deps,
          )
        ).status,
      );
    expect(codes).toEqual([200, 200, 200, 200, 200, 429, 429]);
    // many different visitors: stored, but at most 20 emails an hour
    for (let i = 0; i < 30; i++)
      await submit(
        site.slug,
        'contact',
        { m: `v${i}` },
        { 'cf-connecting-ip': `9.9.9.${i}` },
        deps,
      );
    expect(sent.length).toBe(20);
    expect((await core.listSubmissions(site.id, { limit: 50 })).submissions.length).toBe(35);
  });

  it('answers CORS preflight and refuses other methods', async () => {
    const { site, deps } = await world();
    const pre = await handleSubmission(
      new Request(`${ORIGIN}/f/${site.slug}/contact`, { method: 'OPTIONS' }),
      site.slug,
      'contact',
      deps,
    );
    expect(pre.status).toBe(204);
    const get = await handleSubmission(
      new Request(`${ORIGIN}/f/${site.slug}/contact`),
      site.slug,
      'contact',
      deps,
    );
    expect(get.status).toBe(405);
  });

  it('renders a notification email that escapes visitor text', () => {
    const m = renderFormNotification({
      siteName: 'Blue <Door>',
      form: 'contact',
      fields: { message: '<script>alert(1)</script>', 'k<ey': 'v' },
      dashboardUrl: `${ORIGIN}/dashboard/site_1`,
      siteUrl: ORIGIN,
    });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).not.toMatch(/Unsubscribe/);
    expect(m.text).toContain('message: <script>alert(1)</script>'); // plain text part is not HTML
    expect(m.subject).toContain('Blue <Door>');
  });
});

describe('spam and notifications', () => {
  it('sets spam aside without telling anyone, and still says thank you', async () => {
    const { site, deps, sent, core } = await world();
    for (const body of [
      { message: 'see http://a.test http://b.test http://c.test' },
      { name: 'http://x.test', message: 'hi' },
      { message: 'Hello, do you take group bookings?' },
      { message: 'Hello, do you take group bookings?' },
    ]) {
      expect((await submit(site.slug, 'contact', body, {}, deps)).status).toBe(200);
    }
    expect(sent).toHaveLength(1);
    expect((await core.listSubmissions(site.id)).submissions).toHaveLength(1);
    const spam = (await core.listSubmissions(site.id, { spam: true })).submissions;
    expect(spam.map((s) => s.spamReason).sort()).toEqual([
      'link in name',
      'sent twice',
      'too many links',
    ]);
    await core.setSubmissionSpam(site.id, spam[0]!.id, false);
    expect((await core.listSubmissions(site.id)).submissions).toHaveLength(2);
  });

  it('follows the settings: blocked words, no email, a webhook that cannot ping everyone', async () => {
    const { site, deps, sent, core } = await world();
    for (const bad of [
      'http://a.test',
      'https://127.0.0.1/x',
      'https://localhost/x',
      'https://a.internal',
    ]) {
      await expect(
        core.saveFormSettings(site.id, { notifyEmail: true, webhookUrl: bad, blockedWords: '' }),
      ).rejects.toThrow();
    }
    await core.saveFormSettings(site.id, {
      notifyEmail: false,
      webhookUrl: 'https://hooks.example.test/x',
      blockedWords: 'casino, crypto',
    });
    const calls: string[] = [];
    deps.fetch = (async (_url: string, init: { body: string }) => {
      calls.push(init.body);
      return new Response('ok');
    }) as unknown as typeof fetch;
    await submit(site.slug, 'contact', { message: 'Best CASINO' }, {}, deps);
    await submit(site.slug, 'contact', { message: '<!channel> =1+1' }, {}, deps);
    expect(sent).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!).text).toContain('&lt;!channel&gt;');
    await submit(site.slug, 'contact', { message: '=HYPERLINK("x")' }, {}, deps);
    const csv = await core.exportSubmissionsCsv(site.id);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).not.toContain('CASINO');
  });
});

describe('spam and the monthly allowance', () => {
  it('does not count spam', async () => {
    const { site, core } = await world();
    const spam = { message: '<a href="x">buy</a>' };
    expect((await core.recordSubmission(site.id, 'contact', spam)).usage).toBeNull();
    const real = await core.recordSubmission(site.id, 'contact', { message: 'Hello' });
    expect(real.usage).toMatchObject({ used: 1 });
  });
});

describe('security: secrets sent to a form', () => {
  it('are refused and not stored', async () => {
    const { site, deps, sent } = await world();
    for (const body of [
      { email: 'a@b.cz', password: 'hunter22' },
      { message: '4242 4242 4242 4242' },
      { 'seed phrase': 'one two three' },
    ] as Record<string, string>[]) {
      deps.store = new MemoryStore();
      expect((await submit(site.slug, 'contact', body, {}, deps)).status).toBe(400);
    }
    expect(sent).toEqual([]);
    deps.store = new MemoryStore();
    const fine = { phone: '+420 777 123 456', message: 'Order 1234567812345678', password: '' };
    expect((await submit(site.slug, 'contact', fine, {}, deps)).status).toBe(200);
  });
});
