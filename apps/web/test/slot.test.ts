import { describe, expect, it, vi } from 'vitest';
import {
  applyMigrations,
  createCore,
  localDate,
  MemoryBlobStore,
  addDays,
  validateSlotConfig,
} from '@eolian/core';
import { handleManage, handleSlot, type SlotDeps } from '../src/lib/slot/api';
import { sendReminders } from '../src/lib/slot/notify';
import {
  addBlock,
  eraseByOwner,
  configFromForm,
  switchBooking,
  switchOffEverywhere,
} from '../src/lib/slot/owner';
import { createCloudflareMailer } from '../src/lib/slot/cloudflare-mailer';
import { slotMail } from '../src/lib/slot/transport';
import type { MailMessage, Mailer } from '../src/lib/waitlist/mailer';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';
const HOURS = { mon: '09:00-17:00', tue: '09:00-17:00', wed: '09:00-17:00', thu: '09:00-17:00' };
const ALL = { ...HOURS, fri: '09:00-17:00', sat: '09:00-17:00', sun: '09:00-17:00' };

async function world(
  opts: { dailyEmails?: number; mailFails?: boolean; mailer?: Mailer; backup?: Mailer } = {},
) {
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
  await core.setExtensionConnection(owner.id, 'slot', { sealed: 'builtin' });
  await core.saveSlotConfig(site.id, {
    timezone: 'Europe/Prague',
    services: [{ name: 'Haircut', minutes: 60 }],
    staff: [{ name: 'Jana', hours: ALL }],
    step: 60,
  });
  await switchBooking(core, ORIGIN, await core.getSite(site.id), true);
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    send: async (m) =>
      opts.mailFails ? { status: 'failed', reason: 'x' } : (sent.push(m), { status: 'sent' }),
  };
  const deps: SlotDeps = {
    core,
    mailer: opts.mailer ?? mailer,
    backup: opts.backup,
    mailEnabled: true,
    origin: ORIGIN,
    dailyEmails: opts.dailyEmails,
    now: () => clock.now,
  };
  const tomorrow = addDays(localDate(clock.now, 'Europe/Prague'), 1);
  return { core, db, owner, site, deps, sent, clock, tomorrow };
}
type World = Awaited<ReturnType<typeof world>>;
interface Answer {
  booking: { status: string; start: number };
  services: { name: string }[];
  staff: { hours?: unknown }[];
  days: Record<string, number[]>;
}

const call = (w: World, op: string, body?: object, ip = '1.2.3.4') =>
  handleSlot(
    new Request(`${ORIGIN}/api/slot/${w.site.slug}/${op}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: body ? JSON.stringify(body) : undefined,
    }),
    w.site.slug,
    op.split('?')[0]!,
    w.deps,
  );
const manage = async (w: World, body: object) => {
  const res = await handleManage(
    new Request(`${ORIGIN}/api/slot/manage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    w.deps,
  );
  return { status: res.status, body: (await res.json()) as Answer };
};
const starts = async (w: World): Promise<number[]> => {
  const res = await call(w, `times?service=haircut&from=${w.tomorrow}`);
  return ((await res.json()) as Answer).days[w.tomorrow];
};
const booking = (start: number, email = 'ann@example.com', extra: object = {}) => ({
  service: 'haircut',
  start,
  name: 'Ann',
  email,
  ...extra,
});
const tokenOf = (m: MailMessage) => m.text.match(/#t=([0-9a-f]{48})/)![1]!;

describe('public booking API', () => {
  it('books, confirms, moves and cancels, telling both sides', async () => {
    const w = await world();
    const info = (await (await call(w, '')).json()) as Answer;
    expect(info.services[0].name).toBe('Haircut');
    expect(info.staff[0].hours).toBeUndefined();

    const [first, second] = await starts(w);
    const res = await call(w, 'book', booking(first!, 'ann@example.com', { note: 'secret-note' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.to).toBe('ann@example.com');
    // Nothing the visitor typed goes to an address that is not proven yet.
    expect(w.sent[0]!.html).not.toContain('secret-note');
    expect(w.sent[0]!.html).not.toContain('Ann');
    const token = tokenOf(w.sent[0]!);

    expect((await manage(w, { token, action: 'view' })).body.booking.status).toBe('pending');
    expect((await manage(w, { token, action: 'confirm' })).body.booking.status).toBe('confirmed');
    await manage(w, { token, action: 'confirm' });
    expect(w.sent.map((m) => m.to).slice(1)).toEqual(['owner@example.com', 'ann@example.com']);

    const moved = await manage(w, { token, action: 'move', start: second });
    // A move is news to the visitor only.
    expect(w.sent.slice(3).map((m) => m.to)).toEqual(['ann@example.com']);
    expect(moved.body.booking.start).toBe(second);
    const cancelled = await manage(w, { token, action: 'cancel' });
    expect(cancelled.body.booking.status).toBe('cancelled');
    expect(w.sent).toHaveLength(6);
    expect(await starts(w)).toContain(first);
  });

  it('refuses a taken time, bad input and unknown links', async () => {
    const w = await world();
    const [first] = await starts(w);
    await call(w, 'book', booking(first!));
    expect((await call(w, 'book', booking(first!, 'b@example.com'))).status).toBe(409);
    expect((await call(w, 'book', booking(first! + 1000, 'b@example.com'))).status).toBe(409);
    expect((await call(w, 'book', booking(first! + 3600_000, 'not-an-email'))).status).toBe(400);
    expect((await manage(w, { token: 'f'.repeat(48), action: 'view' })).status).toBe(404);
    const form = new Request(`${ORIGIN}/api/slot/${w.site.slug}/book`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'service=haircut',
    });
    expect((await handleSlot(form, w.site.slug, 'book', w.deps)).status).toBe(400);
  });

  it('keeps bots and floods out', async () => {
    const w = await world();
    const times = await starts(w);
    await call(w, 'book', booking(times[0]!, 'bot@example.com', { _gotcha: 'x' }));
    expect(w.sent).toHaveLength(0);
    const codes: number[] = [];
    for (let i = 0; i < 8; i++)
      codes.push((await call(w, 'book', booking(times[i]!, `v${i}@example.com`))).status);
    expect(codes).toEqual([200, 200, 200, 200, 200, 200, 429, 429]);
  });

  it('cannot be used to flood one mailbox', async () => {
    const w = await world();
    const times = await starts(w);
    let ok = 0;
    for (let i = 0; i < 8; i++) {
      w.clock.now += 31 * 60_000;
      const res = await call(w, 'book', booking(times[i]!, 'victim@example.com'), `9.9.9.${i}`);
      if (res.status === 200) ok++;
    }
    expect(ok).toBeLessThanOrEqual(4);
    expect(w.sent.length).toBeLessThanOrEqual(4);
  });

  it('holds nothing when the email cannot go out', async () => {
    for (const w of [await world({ mailFails: true }), await world({ dailyEmails: 1 })]) {
      const times = await starts(w);
      if (w.deps.dailyEmails) await call(w, 'book', booking(times[7]!, 'first@example.com'));
      const res = await call(w, 'book', booking(times[0]!));
      expect(res.status).toBe(503);
      expect(await starts(w)).toContain(times[0]);
    }
  });

  it('closes when switched off, uninstalled or suspended, and still lets people cancel', async () => {
    const w = await world();
    const [first] = await starts(w);
    await call(w, 'book', booking(first!));
    const token = tokenOf(w.sent[0]!);
    await manage(w, { token, action: 'confirm' });
    await switchOffEverywhere(w.core, w.owner.id);
    expect((await call(w, '')).status).toBe(404);
    expect(await w.core.headScriptsOf(w.site.id)).toEqual([]);
    expect((await manage(w, { token, action: 'move', start: first })).status).toBe(403);
    expect((await manage(w, { token, action: 'cancel' })).status).toBe(200);
    await switchBooking(w.core, ORIGIN, await w.core.getSite(w.site.id), true);
    await w.core.removeExtensionConnection(w.owner.id, 'slot');
    expect((await call(w, '')).status).toBe(404);
  });

  it('stops online changes close to the visit', async () => {
    const w = await world();
    const [first] = await starts(w);
    await call(w, 'book', booking(first!));
    const token = tokenOf(w.sent[0]!);
    await manage(w, { token, action: 'confirm' });
    w.clock.now = first! - 3600_000;
    expect((await manage(w, { token, action: 'cancel' })).status).toBe(403);
  });

  const confirmed = async (w: World, start: number, email?: string) => {
    await call(w, 'book', booking(start, email));
    const token = tokenOf(w.sent.at(-1)!);
    await manage(w, { token, action: 'confirm' });
    return token;
  };

  it('mails every move, also back to an earlier time, up to a limit', async () => {
    const w = await world();
    const [a, b] = await starts(w);
    const token = await confirmed(w, a!);
    w.sent.length = 0;
    const codes: number[] = [];
    for (const start of [b, a, b, a, b]) {
      w.clock.now += 60_000;
      codes.push((await manage(w, { token, action: 'move', start })).status);
    }
    expect(codes).toEqual([200, 200, 200, 200, 429]);
    // Resend drops a second mail with the same key.
    expect(new Set(w.sent.map((m) => m.idempotencyKey)).size).toBe(4);
  });

  it('keeps the link of a reminder working after a move made with it', async () => {
    const w = await world();
    const first = (await starts(w))[0]! + 86_400_000;
    await confirmed(w, first);
    w.clock.now = first - 20 * 3600_000;
    await sendReminders(w.deps, 0);
    const token = tokenOf(w.sent.at(-1)!);
    const moved = await manage(w, { token, action: 'move', start: first + 3600_000 });
    expect(moved.status).toBe(200);
    expect(tokenOf(w.sent.at(-1)!)).toBe(token);
    expect((await manage(w, { token, action: 'cancel' })).body.booking.status).toBe('cancelled');
  });

  it('keeps mail for people who booked when strangers use up the rest', async () => {
    const w = await world({ dailyEmails: 10 });
    const times = await starts(w);
    const token = await confirmed(w, times[0]!);
    let last = 200;
    for (let i = 1; i < 6; i++)
      last = (await call(w, 'book', booking(times[i]!, `v${i}@example.com`), `9.9.9.${i}`)).status;
    expect(last).toBe(503);
    w.sent.length = 0;
    await manage(w, { token, action: 'cancel' });
    expect(w.sent.map((m) => m.to).sort()).toEqual(['ann@example.com', 'owner@example.com']);
  });

  it('counts spellings of one mailbox together', async () => {
    const w = await world();
    const times = await starts(w);
    for (let i = 0; i < 6; i++)
      await call(w, 'book', booking(times[i]!, `v.ictim+${i}@gmail.com`), `9.9.9.${i}`);
    expect(w.sent).toHaveLength(4);
  });

  it('is not held up by visits of a suspended site', async () => {
    const w = await world();
    const [first] = await starts(w);
    w.clock.now -= 24 * 3600_000;
    await confirmed(w, first!);
    w.clock.now = first! - 20 * 3600_000;
    await w.db.prepare(`UPDATE sites SET status = 'suspended'`).run();
    expect(await sendReminders(w.deps, 0)).toEqual({ sent: 0, due: 1 });
    expect(await sendReminders(w.deps, 0)).toEqual({ sent: 0, due: 0 });
  });

  it('sends one reminder with a working link', async () => {
    const w = await world();
    const [first] = await starts(w);
    w.clock.now -= 24 * 3600_000;
    await call(w, 'book', booking(first!));
    await manage(w, { token: tokenOf(w.sent[0]!), action: 'confirm' });
    w.clock.now = first! - 20 * 3600_000;
    w.sent.length = 0;
    expect(await sendReminders(w.deps)).toEqual({ sent: 1, due: 1 });
    expect(await sendReminders(w.deps)).toEqual({ sent: 0, due: 0 });
    expect((await manage(w, { token: tokenOf(w.sent[0]!), action: 'view' })).status).toBe(200);
  });
});

describe('pre-orders and capacity', () => {
  const SHOP = {
    timezone: 'Europe/Prague',
    currency: 'CZK',
    services: [
      { name: 'Pick up', minutes: 15, order: true, capacity: 2 },
      { name: 'Table', minutes: 60, capacity: 6, maxPeople: 4 },
    ],
    items: [
      { name: 'Margherita', price: 189.5, description: 'Tomato, mozzarella' },
      { name: 'Tiramisu', price: 120, soldOut: true },
    ],
    staff: [{ name: 'Kitchen', hours: ALL }],
    step: 60,
    notice: 0,
  };
  const shop = async () => {
    const w = await world();
    await w.core.saveSlotConfig(w.site.id, SHOP);
    const config = async (q = '') => (await (await call(w, q)).json()) as Answer;
    const free = async (service: string, units = 1) => {
      const res = await call(w, `times?service=${service}&units=${units}`);
      const days = ((await res.json()) as Answer).days as Record<string, number[]>;
      return Object.values(days).flat();
    };
    return { w, config, free };
  };
  const order = (start: number, email: string, extra: object = {}) =>
    booking(start, email, {
      service: 'pick-up',
      order: [{ id: 'margherita', qty: 2, price: 0 }],
      lang: 'cs-CZ',
      ...extra,
    });

  it('prices an order from the settings and writes it in the visitor language', async () => {
    const { w, config, free } = await shop();
    expect((await config('?lang=cs')).lang).toBe('cs');
    const [start] = await free('pick-up');
    expect((await call(w, 'book', order(start!, 'ann@example.com'))).status).toBe(200);
    const mail = w.sent[0]!;
    expect(mail.subject).toContain('Potvrďte objednávku');
    expect(mail.text).toContain('2× Margherita');
    expect(mail.text.replace(/\s/g, ' ')).toContain('379 Kč');
    expect(mail.text).toContain('/book/manage?l=cs#t=');
    const done = await manage(w, { token: tokenOf(mail), action: 'confirm' });
    expect(done.body.booking.order).toEqual(['2× Margherita']);
    // The owner reads the site's language, here English.
    expect(w.sent[1]!.subject).toContain('New order');
    const [row] = await w.core.listBookings(w.site.id);
    expect(row).toMatchObject({ total: 37900, currency: 'CZK', lang: 'cs' });
  });

  it('refuses sold out, unknown, empty and oversized orders, in words the visitor reads', async () => {
    const { w, free } = await shop();
    const [start] = await free('pick-up');
    let n = 0;
    for (const list of [
      [{ id: 'tiramisu', qty: 1 }],
      [{ id: 'nope', qty: 1 }],
      [],
      [{ id: 'margherita', qty: 21 }],
      [{ id: 'margherita', qty: -1 }],
    ]) {
      const res = await call(
        w,
        'book',
        order(start!, `x${++n}@example.com`, { order: list }),
        `2.2.2.${n}`,
      );
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(((await res.json()) as Answer).message).toMatch(/[ěíáž]/);
    }
    expect(w.sent).toHaveLength(0);
  });

  it('fills a time up to its capacity and no further', async () => {
    const { w, free } = await shop();
    const [start] = await free('table');
    const table = (email: string, units: number, ip: string) =>
      call(w, 'book', booking(start!, email, { service: 'table', units }), ip);
    expect((await table('a@example.com', 4, '3.0.0.1')).status).toBe(200);
    expect((await table('b@example.com', 3, '3.0.0.2')).status).toBe(409);
    expect((await table('c@example.com', 5, '3.0.0.3')).status).toBe(400);
    expect(await free('table', 3)).not.toContain(start);
    expect(await free('table', 2)).toContain(start);
    // Asking for more than one booking may take would reveal what is left.
    expect((await call(w, 'times?service=table&units=5')).status).toBe(400);
    expect((await call(w, 'times?service=table&units=-5')).status).toBe(400);
    expect((await table('d@example.com', 2, '3.0.0.4')).status).toBe(200);
    // Full, and the same people cannot serve another kind of booking meanwhile.
    expect(await free('table')).not.toContain(start);
    expect(await free('pick-up')).not.toContain(start);
  });

  it('counts the fullest moment, not everything that overlaps', async () => {
    const { w, free } = await shop();
    await w.core.saveSlotConfig(w.site.id, { ...SHOP, step: 30 });
    const times = await free('table');
    const at = times[0]!;
    const half = 30 * 60_000;
    const table = (start: number, units: number, n: number) =>
      call(
        w,
        'book',
        booking(start, `t${n}@example.com`, { service: 'table', units }),
        `4.0.0.${n}`,
      );
    // Two tables that never sit at the same time, then one across both: 4 + 2 = 6.
    expect((await table(at, 4, 1)).status).toBe(200);
    expect((await table(at + 2 * half, 4, 2)).status).toBe(200);
    expect((await table(at + half, 2, 3)).status).toBe(200);
    expect((await table(at + half, 1, 4)).status).toBe(409);
  });

  it('shows items to visitors but not how much is left', async () => {
    const { config } = await shop();
    const c = await config();
    expect(c.items.map((i: { name: string }) => i.name)).toEqual(['Margherita', 'Tiramisu']);
    expect(c.services[0].capacity).toBeUndefined();
    expect(c.staff[0].hours).toBeUndefined();
  });
});

describe('mail providers', () => {
  const email = () => ({ send: vi.fn(async () => ({ messageId: 'm1' })) });
  const failing = (code: string) =>
    createCloudflareMailer(
      {
        send: async () => {
          throw Object.assign(new Error('ann@example.com refused'), { code });
        },
      },
      'Eolian <hello@eolian.app>',
    );
  const backup = () => {
    const to: string[] = [];
    return { to, send: async (m: MailMessage) => (to.push(m.to), { status: 'sent' as const }) };
  };

  it('picks Cloudflare when bound, with Resend behind it', () => {
    const both = slotMail({ EMAIL: email(), RESEND_API_KEY: 'k' })!;
    expect(both.backup).toBeDefined();
    expect(both.dailyEmails).toBe(300);
    const resend = slotMail({ RESEND_API_KEY: 'k' })!;
    expect(resend.backup).toBeUndefined();
    expect(resend.dailyEmails).toBe(80);
    expect(slotMail({ EMAIL: email(), SLOT_DAILY_EMAILS: '50' })!.dailyEmails).toBe(50);
    expect(slotMail({})).toBeNull();
  });

  it('gives the binding the sender and reply address, and logs no recipient', async () => {
    const binding = email();
    const message = { to: 'a@b.cz', subject: 's', html: 'h', text: 't', idempotencyKey: 'k' };
    const ok = createCloudflareMailer(binding, 'Eolian <hello@eolian.app>');
    expect(await ok.send({ ...message, replyTo: 'v@b.cz' })).toEqual({ status: 'sent', id: 'm1' });
    expect(binding.send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { name: 'Eolian', email: 'hello@eolian.app' },
        to: 'a@b.cz',
        replyTo: 'v@b.cz',
      }),
    );
    expect(await failing('E_DAILY_LIMIT_EXCEEDED').send(message)).toEqual({
      status: 'failed',
      reason: 'cloudflare_E_DAILY_LIMIT_EXCEEDED',
      final: false,
    });
  });

  it('falls back when Cloudflare cannot send, but not for a suppressed address', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [code, status, used] of [
      ['E_DAILY_LIMIT_EXCEEDED', 200, 1],
      ['E_RECIPIENT_SUPPRESSED', 503, 0],
    ] as const) {
      const second = backup();
      const w = await world({ mailer: failing(code), backup: second });
      const [first] = await starts(w);
      expect((await call(w, 'book', booking(first!))).status).toBe(status);
      expect(second.to).toHaveLength(used);
    }
    vi.restoreAllMocks();
  });
});

describe('owner side', () => {
  it('adds the block above the footer once, as a draft', async () => {
    const w = await world();
    await addBlock(w.core, ORIGIN, w.site, 'index.html');
    const html = new TextDecoder().decode(await w.core.readFile(w.site.id, 'index.html', 'draft'));
    expect(html.indexOf('data-eolian-booking')).toBeLessThan(html.indexOf('<footer'));
    expect((await w.core.checkDraft(w.site.id)).filter((f) => f.level === 'block')).toEqual([]);
    await expect(addBlock(w.core, ORIGIN, w.site, 'index.html')).rejects.toThrow(/already/);
  });

  it('tells the visitor before deleting an upcoming visit', async () => {
    const w = await world();
    const start = Date.now() + 5 * 86_400_000;
    w.clock.now = Date.now();
    const days = await w.core.freeTimes(w.site.id, (await w.core.getSlot(w.site.id))!.config, {
      serviceId: 'haircut',
      from: localDate(start, 'Europe/Prague'),
      days: 1,
    });
    await call(w, 'book', booking(Object.values(days)[0]![0]!.start));
    await manage(w, { token: tokenOf(w.sent[0]!), action: 'confirm' });
    const [b] = await w.core.listBookings(w.site.id);
    const { config } = (await w.core.getSlot(w.site.id))!;
    expect(await eraseByOwner(w.deps, w.site, config, b!.id)).toBe('told');
    expect(w.sent.at(-1)).toMatchObject({ to: 'ann@example.com' });
    expect(await w.core.getBooking(w.site.id, b!.id)).toBeNull();
  });

  it('does not let a person silently do everything', () => {
    const form = new FormData();
    form.set('service-0-name', 'Cut');
    form.set('service-0-id', 'cut');
    form.set('staff-0-name', 'Jana');
    form.append('staff-0-does', 'removed-service');
    expect(() => configFromForm(form)).toThrow(/Jana only did/);
  });

  it('reads the settings form', () => {
    const form = new FormData();
    form.set('timezone', 'Europe/Prague');
    form.set('noticeHours', '1.5');
    form.set('service-0-name', 'Cut');
    form.set('service-0-id', 'cut');
    form.set('service-0-minutes', '45');
    form.set('staff-0-name', 'Jana');
    form.set('staff-0-mon', '9-13, 14-18');
    form.append('staff-0-does', 'cut');
    form.append('staff-0-does', 'removed-service');
    const config = validateSlotConfig(configFromForm(form));
    expect(config.notice).toBe(90);
    expect(config.staff[0]).toMatchObject({
      services: ['cut'],
      hours: {
        mon: [
          [540, 780],
          [840, 1080],
        ],
      },
    });
  });
});
