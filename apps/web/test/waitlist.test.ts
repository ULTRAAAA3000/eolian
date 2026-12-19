import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { D1Like, D1StatementLike } from '../src/lib/waitlist/db';
import { SCHEMA_STATEMENTS } from '../src/lib/waitlist/schema';
import { renderConfirmationEmail } from '../src/lib/waitlist/email/confirmation';
import { renderWelcomeEmail } from '../src/lib/waitlist/email/welcome';
import { EMAIL_PREVIEWS } from '../src/lib/waitlist/email';
import { createResendMailer, type MailMessage, type Mailer } from '../src/lib/waitlist/mailer';
import {
  RESEND_COOLDOWN_MS,
  allowSignup,
  confirm,
  flushPending,
  subscribe,
  unsubscribe,
  type WaitlistDeps,
} from '../src/lib/waitlist/service';
import { normalizeEmail, normalizeSource } from '../src/lib/waitlist/validate';

/** A D1-shaped adapter over node:sqlite so the real SQL runs in tests. */
function fakeD1(): D1Like {
  const sqlite = new DatabaseSync(':memory:');
  const stmt = (sql: string, params: unknown[] = []): D1StatementLike => ({
    bind: (...values) => stmt(sql, values),
    first: async <T>() => (sqlite.prepare(sql).get(...(params as never[])) as T) ?? null,
    run: async () => {
      const r = sqlite.prepare(sql).run(...(params as never[]));
      return { meta: { changes: Number(r.changes) } };
    },
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...(params as never[])) as T[] }),
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      for (const s of list) await s.run();
      return [];
    },
  };
}

function setup(opts: { key?: boolean } = {}) {
  const sent: MailMessage[] = [];
  let clock = 1_800_000_000_000;
  const mailer: Mailer = {
    async send(m) {
      if (opts.key === false) return { status: 'skipped', reason: 'no_api_key' };
      sent.push(m);
      return { status: 'sent', id: 'x' };
    },
  };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const deps: WaitlistDeps = {
    db: fakeD1(),
    mailer,
    siteUrl: 'https://eolian.app',
    now: () => clock,
    log,
  };
  return { deps, sent, log, advance: (ms: number) => (clock += ms) };
}

const tokenFrom = (url: string) => new URL(url).searchParams.get('t');
const confirmTokenOf = (m: MailMessage) => /confirm\?t=([\w-]+)/.exec(m.html)![1];

describe('validation', () => {
  it('normalizes and rejects', () => {
    expect(normalizeEmail('  Ada@Example.COM ')).toBe('ada@example.com');
    for (const bad of [
      '',
      'a@b',
      'a@b.c',
      'no at.com',
      'a..b@x.com',
      '.a@x.com',
      'a@x.123',
      'x'.repeat(300) + '@a.com',
      5,
      null,
    ]) {
      expect(normalizeEmail(bad)).toBeNull();
    }
    expect(normalizeEmail('a@b.com\nbcc:evil@x.com')).toBeNull();
    expect(normalizeSource('Home-Waitlist')).toBe('home-waitlist');
    expect(normalizeSource('<script>')).toBe('web');
  });
});

describe('subscribe, confirm, unsubscribe', () => {
  it('runs the double opt-in flow once', async () => {
    const { deps, sent } = setup();
    expect(await subscribe(deps, { email: 'Ada@example.com', source: 'home-waitlist' })).toBe('ok');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('ada@example.com');
    expect(sent[0]!.unsubscribeUrl).toMatch(
      /^https:\/\/eolian\.app\/api\/waitlist\/unsubscribe\?t=/,
    );

    const token = confirmTokenOf(sent[0]!);
    expect(await confirm(deps, token)).toBe('confirmed');
    expect(sent).toHaveLength(2); // welcome
    expect(sent[1]!.subject).toMatch(/on the Eolian waitlist/);
    // single use, and a second click does not send another welcome
    expect(await confirm(deps, token)).toBe('invalid');
    expect(sent).toHaveLength(2);

    const row = (await deps.db.prepare('SELECT * FROM subscribers').first()) as Record<
      string,
      unknown
    >;
    expect(row.status).toBe('confirmed');
    expect(row.source).toBe('home-waitlist');
    expect(row.confirmed_at).toBeTruthy();
    expect(Object.keys(row)).not.toContain('ip');

    const unsub = tokenFrom(sent[1]!.unsubscribeUrl);
    expect(await unsubscribe(deps, unsub)).toBe(true);
    expect(await unsubscribe(deps, unsub)).toBe(true); // idempotent
    expect(await unsubscribe(deps, 'x'.repeat(43))).toBe(false);
  });

  it('is idempotent for duplicates and never mails a confirmed address again', async () => {
    const { deps, sent, advance } = setup();
    await subscribe(deps, { email: 'a@example.com' });
    await subscribe(deps, { email: 'A@example.com' }); // inside cooldown
    expect(sent).toHaveLength(1);
    advance(RESEND_COOLDOWN_MS + 1);
    await subscribe(deps, { email: 'a@example.com' });
    expect(sent).toHaveLength(2);
    await confirm(deps, confirmTokenOf(sent[1]!));
    const n = sent.length;
    expect(await subscribe(deps, { email: 'a@example.com' })).toBe('ok');
    expect(sent).toHaveLength(n);
    // the older link was replaced by the newer one
    expect(await confirm(deps, confirmTokenOf(sent[0]!))).toBe('invalid');
  });

  it('expires confirmation links after 7 days', async () => {
    const { deps, sent, advance } = setup();
    await subscribe(deps, { email: 'a@example.com' });
    advance(8 * 24 * 3600 * 1000);
    expect(await confirm(deps, confirmTokenOf(sent[0]!))).toBe('expired');
  });

  it('restarts double opt-in after an unsubscribe', async () => {
    const { deps, sent } = setup();
    await subscribe(deps, { email: 'a@example.com' });
    await confirm(deps, confirmTokenOf(sent[0]!));
    await unsubscribe(deps, tokenFrom(sent[1]!.unsubscribeUrl));
    await subscribe(deps, { email: 'a@example.com' });
    const row = (await deps.db.prepare('SELECT status FROM subscribers').first()) as {
      status: string;
    };
    expect(row.status).toBe('pending');
    expect(sent.at(-1)!.subject).toMatch(/Confirm/);
  });

  it('rejects bad input and malformed tokens', async () => {
    const { deps } = setup();
    expect(await subscribe(deps, { email: 'nope' })).toBe('invalid');
    expect(await confirm(deps, "' OR 1=1 --")).toBe('invalid');
    expect(await confirm(deps, undefined)).toBe('invalid');
  });

  it('stores signups without a key and sends them later with flush', async () => {
    const { deps, log } = setup({ key: false });
    await subscribe(deps, { email: 'a@example.com' });
    expect(log.warn).toHaveBeenCalled();
    const row = (await deps.db
      .prepare('SELECT status, confirm_sent_at FROM subscribers')
      .first()) as Record<string, unknown>;
    expect(row).toEqual({ status: 'pending', confirm_sent_at: null });
    expect(await flushPending(deps)).toMatchObject({ attempted: 1, skipped: 1, sent: 0 });

    const sent: MailMessage[] = [];
    const withKey = {
      ...deps,
      mailer: { send: async (m: MailMessage) => (sent.push(m), { status: 'sent' as const }) },
    };
    expect(await flushPending(withKey)).toMatchObject({ attempted: 1, sent: 1 });
    expect(await confirm(withKey, confirmTokenOf(sent[0]!))).toBe('confirmed');
  });
});

describe('rate limit', () => {
  it('allows 5 per window per client then blocks, and resets next window', async () => {
    const { deps, advance } = setup();
    const results = [];
    for (let i = 0; i < 7; i++) results.push(await allowSignup(deps, '1.2.3.4'));
    expect(results).toEqual([true, true, true, true, true, false, false]);
    expect(await allowSignup(deps, '5.6.7.8')).toBe(true);
    advance(3600 * 1000);
    expect(await allowSignup(deps, '1.2.3.4')).toBe(true);
  });
});

describe('schema', () => {
  it('migration file matches the schema used by the Worker', () => {
    const file = readFileSync(new URL('../migrations/0001_waitlist.sql', import.meta.url), 'utf8');
    const norm = (s: string) => s.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim();
    expect(norm(file)).toBe(norm(SCHEMA_STATEMENTS.join(';\n') + ';'));
  });
});

describe('Resend mailer', () => {
  const message: MailMessage = {
    subject: 's',
    html: '<p>h</p>',
    text: 't',
    to: 'a@example.com',
    unsubscribeUrl: 'https://eolian.app/api/waitlist/unsubscribe?t=x',
    idempotencyKey: 'k',
  };
  it('skips without a key and never calls the network', async () => {
    const fetchImpl = vi.fn();
    const r = await createResendMailer({ apiKey: undefined, from: 'f', fetchImpl }).send(message);
    expect(r).toEqual({ status: 'skipped', reason: 'no_api_key' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('posts html, text and one-click unsubscribe headers', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ id: 'abc' }), { status: 200 }),
    );
    const r = await createResendMailer({
      apiKey: 're_x',
      from: 'Eolian <hello@eolian.app>',
      fetchImpl: fetchImpl as never,
    }).send(message);
    expect(r).toEqual({ status: 'sent', id: 'abc' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    const body = JSON.parse(init.body as string);
    expect(body.html).toBe('<p>h</p>');
    expect(body.text).toBe('t');
    expect(body.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer re_x');
  });
  it('reports API failures without throwing', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('{"message":"domain not verified"}', { status: 403 }),
    );
    const r = await createResendMailer({
      apiKey: 're_x',
      from: 'f',
      fetchImpl: fetchImpl as never,
    }).send(message);
    expect(r.status).toBe('failed');
  });
});

describe('email templates', () => {
  const site = 'https://eolian.app';
  const emails = [
    renderConfirmationEmail({
      siteUrl: site,
      confirmUrl: `${site}/api/waitlist/confirm?t=abc`,
      unsubscribeUrl: `${site}/unsubscribe?t=u`,
    }),
    renderWelcomeEmail({ siteUrl: site, unsubscribeUrl: `${site}/unsubscribe?t=u` }),
  ];
  it.each(emails.map((e) => [e.subject, e] as const))(
    '%s is branded html with a text alternative',
    (_s, e) => {
      expect(e.html).toContain('<table');
      expect(e.html).toContain('prefers-color-scheme: dark');
      expect(e.html).toContain('width="36"');
      expect(e.html).toContain('/email/logo-mark-light.png');
      expect(e.html).toContain('/unsubscribe?t=u');
      expect(e.text).toContain('Unsubscribe: https://eolian.app/unsubscribe?t=u');
      expect(e.text.length).toBeGreaterThan(200);
      expect(e.html).not.toMatch(/<script|<link|@import|track/i);
    },
  );
  it('escapes interpolated urls', () => {
    const e = renderConfirmationEmail({
      siteUrl: site,
      confirmUrl: 'https://x.test/?a="><script>1</script>',
      unsubscribeUrl: site,
    });
    expect(e.html).not.toContain('<script>');
  });
  it('every registered preview renders', () => {
    for (const make of Object.values(EMAIL_PREVIEWS)) expect(make(site).html).toContain('</html>');
  });
});
