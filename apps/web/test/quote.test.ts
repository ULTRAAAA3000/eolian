import { describe, expect, it } from 'vitest';
import { applyMigrations, createCore, MemoryBlobStore } from '@eolian/core';
import { handleQuote, handleView, type QuoteDeps } from '../src/lib/quote/api';
import {
  addBlock,
  configFromForm,
  finish,
  sendToClient,
  switchOffEverywhere,
  switchQuote,
} from '../src/lib/quote/owner';
import { sendSilentReminders } from '../src/lib/quote/notify';
import type { MailMessage } from '../src/lib/waitlist/mailer';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';
const IBAN = 'CZ6508000000192000145399';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9]);

interface Shown {
  status: string;
  revision: number;
  reviewed: boolean;
  quote: { total: string };
  pay: { iban: string; qr: string[] };
}

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const clock = { now: Date.parse('2027-03-01T06:00:00Z') };
  let n = 0;
  const core = createCore({
    db,
    blobs: new MemoryBlobStore(),
    runtime: { now: () => clock.now, id: (p) => `${p}_${(++n).toString(16).padStart(10, '0')}` },
  });
  const owner = await core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
  const site = await core.createSite({ name: 'Blue Door', accountId: owner.id });
  await core.writeDraft(site.id, [
    {
      path: 'index.html',
      content: new TextEncoder().encode(
        '<!doctype html><title>x</title><meta name="description" content="d"><body><footer>f</footer></body>',
      ),
    },
  ]);
  await core.publish(site.id, { message: 'v1', author: 'user' });
  await core.setExtensionConnection(owner.id, 'quote', { sealed: 'builtin' });
  await core.saveQuoteConfig(site.id, {
    timezone: 'Europe/Prague',
    jobs: [{ name: 'Painting', unit: 'm²', rate: 180, maxSize: 500 }],
    askReview: true,
  });
  await core.setQuotePayTo(site.id, { iban: IBAN, payee: 'Jana' });
  await switchQuote(core, ORIGIN, await core.getSite(site.id), true);
  const sent: MailMessage[] = [];
  const deps: QuoteDeps = {
    core,
    mailer: { send: async (m) => (sent.push(m), { status: 'sent' }) },
    mailEnabled: true,
    origin: ORIGIN,
    now: () => clock.now,
  };
  const call = async (op: string, init?: RequestInit, query = '') => {
    const res = await handleQuote(
      new Request(`${ORIGIN}/api/quote/${site.slug}/${op}${query}`, init),
      site.slug,
      op,
      deps,
    );
    return { res, body: (await res.json()) as Record<string, unknown> };
  };
  const post = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' },
    body: JSON.stringify(body),
  });
  const ask = (extra: Record<string, unknown> = {}) =>
    call(
      'request',
      post({
        job: 'painting',
        size: 62,
        name: 'Ann',
        email: 'ann@example.com',
        description: 'see evil.example/x',
        ...extra,
      }),
    );
  const view = async (body: Record<string, unknown>) => {
    const res = await handleView(new Request(`${ORIGIN}/api/quote/view`, post(body)), deps);
    return {
      res,
      body: (await res.json()) as { message?: string; request: Shown },
    };
  };
  const token = (m: MailMessage) => /#t=([0-9a-f]{48})/.exec(m.text)![1]!;
  return { core, site, owner, deps, sent, clock, call, post, ask, view, token };
}

describe('the public form', () => {
  it('shows a range but never the price list', async () => {
    const { call } = await world();
    const info = await call('');
    expect(JSON.stringify(info.body)).not.toContain('18000');
    expect(JSON.stringify(info.body)).not.toContain('rate');
    const est = await call('estimate', undefined, '?job=painting&size=62');
    expect(String(est.body.range)).toMatch(/9,480.*12,840/);
  });

  it('sends a confirmation that carries none of what was typed', async () => {
    const { ask, sent } = await world();
    const r = await ask();
    expect(r.res.status).toBe(200);
    expect(r.body.upload).toMatch(/^[0-9a-f]{48}$/);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('ann@example.com');
    expect(sent[0]!.html + sent[0]!.text).not.toContain('evil');
  });

  it('pretends to take what a bot sends', async () => {
    const { ask, sent } = await world();
    expect((await ask({ _gotcha: 'x' })).body).toEqual({ ok: true });
    expect(sent).toHaveLength(0);
  });

  it('refuses forms that need no preflight, big bodies and too many requests', async () => {
    const { call, ask } = await world();
    const form = await call('request', { method: 'POST', body: new URLSearchParams({ a: '1' }) });
    expect(form.res.status).toBe(400);
    expect((await ask({ description: 'x'.repeat(20_000) })).res.status).toBe(400);
    for (let i = 0; i < 5; i++) await ask({ email: `b${i}@example.com` });
    expect((await ask({ email: 'z@example.com' })).res.status).toBe(429);
  });

  it('takes a photo only with the key of that request, and only so large', async () => {
    const { ask, call } = await world();
    const key = (await ask()).body.upload as string;
    const send = (body: Uint8Array, k = key, type = 'image/jpeg') =>
      call('photo', {
        method: 'POST',
        headers: { 'content-type': type, 'x-upload-key': k },
        body: body as unknown as BodyInit,
      });
    expect((await send(JPEG)).res.status).toBe(200);
    expect((await send(JPEG, '0'.repeat(48))).res.status).toBe(404);
    expect((await send(new TextEncoder().encode('<script>'))).res.status).toBe(400);
    expect((await send(JPEG, key, 'text/plain')).res.status).toBe(400);
    expect((await send(new Uint8Array(1_500_001))).res.status).toBe(413);
  });

  it('closes when the form is off or the extension is removed', async () => {
    const { core, site, owner, call, ask, view, token, sent } = await world();
    await ask();
    await switchOffEverywhere(core, owner.id);
    expect((await call('')).res.status).toBe(404);
    // A link already sent still works.
    expect((await view({ action: 'view', token: token(sent[0]!) })).res.status).toBe(200);
    await core.removeExtensionConnection(owner.id, 'quote');
    expect((await view({ action: 'view', token: token(sent[0]!) })).res.status).toBe(404);
    expect(await core.headScriptsOf(site.id)).toEqual([]);
  });
});

describe('from request to rating', () => {
  it('works end to end', async () => {
    const { core, site, deps, sent, clock, ask, view, token } = await world();
    await ask();
    const link = token(sent[0]!);
    expect((await view({ action: 'view', token: link })).body.request.status).toBe('pending');
    expect((await view({ action: 'confirm', token: link })).body.request.status).toBe('new');
    expect(sent.at(-1)!.to).toBe('owner@example.com');
    const [r] = await core.listQuoteRequests(site.id);

    // The draft is the owner's: the client sees no quote yet.
    expect((await view({ action: 'view', token: link })).body.request.quote).toBeNull();
    expect(await sendToClient(deps, site, r!.id)).toBe('sent');
    const quoteMail = sent.at(-1)!;
    expect(quoteMail.to).toBe('ann@example.com');
    const shown = (await view({ action: 'view', token: token(quoteMail) })).body.request;
    expect(shown.quote.total).toContain('11,160');
    // No account or code before acceptance.
    expect(shown.pay).toBeNull();

    clock.now += 4 * 86_400_000;
    const before = sent.length;
    expect(await sendSilentReminders(deps, 0)).toEqual({ sent: 1 });
    expect(sent.length).toBe(before + 1);

    const stale = await view({ action: 'accept', token: link, revision: 0 });
    expect(stale.res.status).toBe(409);
    const ok = (await view({ action: 'accept', token: link, revision: shown.revision })).body
      .request;
    expect(ok.status).toBe('accepted');
    expect(ok.pay.iban.replaceAll(' ', '')).toBe(IBAN);
    expect(ok.pay.qr.length).toBeGreaterThan(20);

    await finish(deps, site, r!.id);
    expect(sent.at(-1)!.subject).toContain('How did it go?');
    const done = (await view({ action: 'review', token: link, rating: 5, text: 'Great' })).body
      .request;
    expect(done.reviewed).toBe(true);
  });
});

describe('the owner side', () => {
  it('reads the settings form and adds the block once', async () => {
    const { core, site } = await world();
    const form = new FormData();
    for (const [k, v] of Object.entries({
      currency: 'CZK',
      timezone: 'Europe/Prague',
      'job-0-name': 'Cleaning',
      'job-0-base': '900',
      'job-0-option-0-name': 'Windows',
      'job-0-option-0-price': '300',
    }))
      form.set(k, v);
    const saved = await core.saveQuoteConfig(site.id, configFromForm(form));
    expect(saved.jobs[0]!.options[0]!.price).toBe(30_000);
    await addBlock(core, ORIGIN, site, 'index.html');
    await expect(addBlock(core, ORIGIN, site, 'index.html')).rejects.toThrow(/already/);
  });
});
