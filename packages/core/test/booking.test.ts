import { describe, expect, it } from 'vitest';
import { applyMigrations, callTool, createCore, MemoryBlobStore } from '../src';
import { clashingStaff, unlinked, validateSlotConfig, withKnownIds } from '../src/booking/config';
import { HOLD_MS, SLOT_CAPS } from '../src/booking/store';
import { addDays, dayClock, localTime, zonedToUtc } from '../src/booking/time';
import { enc, PAGE, sqliteD1, toolCtx } from './helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Monday 1 March 2027, 06:00 UTC. */
const NOW = Date.parse('2027-03-01T06:00:00Z');

const CONFIG = {
  timezone: 'Europe/Prague',
  services: [{ name: 'Haircut', minutes: 45, price: '450 CZK' }],
  staff: [{ name: 'Jana', hours: { mon: '09:00-12:00', tue: '09:00-12:00' } }],
  step: 45,
  notice: 0,
};

async function world(config: unknown = CONFIG) {
  const db = sqliteD1();
  await applyMigrations(db);
  const clock = { now: NOW };
  let n = 0;
  const core = createCore({
    db,
    blobs: new MemoryBlobStore(),
    runtime: { now: () => clock.now, id: (p) => `${p}_${(++n).toString(16).padStart(10, '0')}` },
  });
  const owner = await core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
  const site = await core.createSite({ name: 'Blue Door', accountId: owner.id });
  const slot = await core.saveSlotConfig(site.id, config);
  const at = (date: string, hhmm: string) =>
    zonedToUtc(date, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), slot.timezone)!;
  const hold = (start: number, email = 'a@example.com', staffId?: string) =>
    core.holdBooking(site.id, slot, {
      serviceId: 'haircut',
      staffId,
      start,
      name: 'Ann',
      email,
    });
  const free = async (date: string) =>
    (
      (await core.freeTimes(site.id, slot, { serviceId: 'haircut', from: date, days: 1 }))[date] ??
      []
    ).map((t) => localTime(t.start, slot.timezone));
  return { db, core, site, owner, slot, clock, at, hold, free };
}

describe('time zones', () => {
  it('follows daylight saving', () => {
    expect(new Date(zonedToUtc('2027-03-27', 9 * 60, 'Europe/Prague')!).toISOString()).toBe(
      '2027-03-27T08:00:00.000Z',
    );
    expect(new Date(zonedToUtc('2027-03-29', 9 * 60, 'Europe/Prague')!).toISOString()).toBe(
      '2027-03-29T07:00:00.000Z',
    );
  });

  it('skips the hour that does not exist and takes the first of the repeated one', () => {
    expect(zonedToUtc('2027-03-28', 2 * 60 + 30, 'Europe/Prague')).toBeNull();
    expect(new Date(zonedToUtc('2027-10-31', 2 * 60 + 30, 'Europe/Prague')!).toISOString()).toBe(
      '2027-10-31T00:30:00.000Z',
    );
    // The fast path for a whole day gives the same answers all year, also around changes.
    for (const zone of ['Europe/Prague', 'America/New_York', 'Australia/Lord_Howe', 'UTC'])
      for (let i = 0; i < 365; i++) {
        const date = addDays('2027-01-01', i);
        const at = dayClock(date, zone);
        for (const m of [0, 90, 150, 720, 1440])
          expect(at(m), `${zone} ${date} ${m}`).toBe(zonedToUtc(date, m, zone));
      }
    expect(localTime(zonedToUtc('2027-06-01', 600, 'Asia/Kolkata')!, 'Asia/Kolkata')).toBe('10:00');
  });
});

describe('settings', () => {
  it('refuses links in names, overlapping hours and unknown zones', () => {
    const bad = (patch: object) => () => validateSlotConfig({ ...CONFIG, ...patch });
    expect(bad({ services: [{ name: 'Win at http://evil.test', minutes: 30 }] })).toThrow(/links/);
    expect(bad({ services: [{ name: 'Go to evil.com now', minutes: 30 }] })).toThrow(/links/);
    expect(bad({ staff: [{ name: 'J', hours: { mon: '09:00-12:00, 11:00-13:00' } }] })).toThrow(
      /overlap/,
    );
    expect(bad({ timezone: 'Mars/Base' })).toThrow(/time zone/);
    for (const name of ['Pay at evil.shop', 'Go evil.zone', 'EVIL.COM', 'a.xn--p1ai'])
      expect(bad({ services: [{ name, minutes: 30 }] })).toThrow(/links/);
    for (const name of ['Dr.Novak', 'Bella s.r.o.', 'Střih vč.mytí', 'Cut 1.5 h'])
      expect(bad({ services: [{ name, minutes: 30 }] })).not.toThrow();
    expect(unlinked('novak.cz', 60)).toBe('novak cz');
    expect(unlinked('Pay https://evil.shop/x now', 60)).toBe('Pay evil shop x now');
    expect(unlinked('Blue Door', 60)).toBe('Blue Door');
  });
});

describe('availability and booking', () => {
  it('offers only whole visits inside opening hours', async () => {
    const w = await world();
    expect(await w.free('2027-03-01')).toEqual(['09:00', '09:45', '10:30', '11:15']);
    expect(await w.free('2027-03-03')).toEqual([]);
  });

  it('keeps the break, the notice and closed times', async () => {
    const w = await world({ ...CONFIG, step: 15, buffer: 15, notice: 120 });
    // Now is 07:00 in Prague, so nothing before 09:00 anyway.
    await w.hold(w.at('2027-03-01', '10:00'));
    const times = await w.free('2027-03-01');
    expect(times).toContain('09:00');
    expect(times).not.toContain('09:15');
    expect(times).not.toContain('10:45');
    expect(times).toContain('11:00');
    await w.core.addTimeOff(w.site.id, {
      start: w.at('2027-03-02', '00:00'),
      end: w.at('2027-03-02', '23:00'),
    });
    expect(await w.free('2027-03-02')).toEqual([]);
  });

  it('gives one time to one visitor, also when they ask at the same moment', async () => {
    const w = await world();
    const start = w.at('2027-03-01', '09:00');
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => w.hold(start, `v${i}@example.com`)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    await expect(w.hold(start, 'late@example.com')).rejects.toThrow(/just taken/);
  });

  it('uses the second person when the first is busy', async () => {
    const hours = { mon: '09:00-12:00' };
    const w = await world({
      ...CONFIG,
      staff: [
        { name: 'Jana', hours },
        { name: 'Petr', hours },
      ],
    });
    const start = w.at('2027-03-01', '09:00');
    const all = await Promise.allSettled([
      w.hold(start, 'a@x.com'),
      w.hold(start, 'b@x.com'),
      w.hold(start, 'c@x.com'),
    ]);
    const names = all.flatMap((r) => (r.status === 'fulfilled' ? [r.value.booking.staffName] : []));
    expect(names.sort()).toEqual(['Jana', 'Petr']);
  });

  it('frees an unconfirmed time again and refuses a late confirmation', async () => {
    const w = await world();
    const start = w.at('2027-03-02', '09:00');
    const { token } = await w.hold(start);
    w.clock.now += HOLD_MS + 1000;
    expect(await w.free('2027-03-02')).toContain('09:00');
    await w.hold(start, 'b@example.com');
    await expect(w.core.confirmBooking((await w.core.bookingByToken(token))!)).rejects.toThrow(
      /expired/,
    );
  });

  it('confirms once, moves only to free times and cancels', async () => {
    const w = await world();
    const a = await w.hold(w.at('2027-03-01', '09:00'));
    const b = await w.hold(w.at('2027-03-01', '09:45'), 'b@example.com');
    expect(await w.core.confirmBooking(a.booking)).toBe(true);
    expect(await w.core.confirmBooking(a.booking)).toBe(false);
    await w.core.confirmBooking(b.booking);
    const mine = (await w.core.bookingByToken(a.token))!;
    await expect(w.core.moveBooking(mine, w.slot, w.at('2027-03-01', '09:45'))).rejects.toThrow(
      /just taken/,
    );
    const moved = await w.core.moveBooking(mine, w.slot, w.at('2027-03-01', '10:30'));
    expect(localTime(moved.start, 'Europe/Prague')).toBe('10:30');
    expect(await w.free('2027-03-01')).toContain('09:00');
    expect(await w.core.cancelBooking(w.site.id, mine.id)).toBe(true);
    expect(await w.core.cancelBooking(w.site.id, mine.id)).toBe(false);
    expect(await w.free('2027-03-01')).toContain('10:30');
    expect(await w.core.bookingByToken('0'.repeat(48))).toBeNull();
  });

  it('answers nonsense dates and times without failing', async () => {
    const w = await world();
    const q = { serviceId: 'haircut', days: 14 };
    expect(await w.core.freeTimes(w.site.id, w.slot, { ...q, from: '9999-12-31' })).toEqual({});
    for (const start of [1e300, -1, 1.5, NaN]) await expect(w.hold(start)).rejects.toThrow(/Bad/);
  });

  it('cleans up without reading whole tables', async () => {
    const w = await world();
    for (const where of ['slot_counters WHERE window_start < 1', 'slot_timeoff WHERE end_at < 1']) {
      const plan = await w.db.prepare(`EXPLAIN QUERY PLAN DELETE FROM ${where}`).all();
      expect(JSON.stringify(plan.results)).toContain('USING');
    }
  });

  it('caps unconfirmed requests per address', async () => {
    const w = await world();
    const times = ['09:00', '09:45', '10:30'];
    for (const t of times.slice(0, SLOT_CAPS.pendingPerEmail)) await w.hold(w.at('2027-03-01', t));
    await expect(w.hold(w.at('2027-03-01', times[2]!))).rejects.toThrow(/cannot take more/);
  });

  it('counts quotas exactly and starts again in the next window', async () => {
    const w = await world();
    const takes = await Promise.all(
      Array.from({ length: 6 }, () => w.core.takeQuota('k', 3, HOUR)),
    );
    expect(takes.filter(Boolean)).toHaveLength(3);
    w.clock.now += HOUR;
    expect(await w.core.takeQuota('k', 3, HOUR)).toBe(true);
  });

  it('reminds once, the day before, and not for late bookings', async () => {
    const w = await world();
    const early = await w.hold(w.at('2027-03-02', '09:00'));
    await w.core.confirmBooking(early.booking);
    expect(await w.core.dueReminders()).toHaveLength(0);
    w.clock.now = w.at('2027-03-01', '10:00');
    expect((await w.core.dueReminders()).map((b) => b.id)).toEqual([early.booking.id]);
    const late = await w.hold(w.at('2027-03-02', '09:45'), 'b@example.com');
    await w.core.confirmBooking(late.booking);
    expect(await w.core.dueReminders()).toHaveLength(1);
    const token = await w.core.claimReminder(early.booking.id);
    expect(await w.core.claimReminder(early.booking.id)).toBeNull();
    // Both the old link and the reminder's link work.
    expect((await w.core.bookingByToken(token!))?.id).toBe(early.booking.id);
    expect((await w.core.bookingByToken(early.token))?.id).toBe(early.booking.id);
  });

  it('deletes personal data after the retention time and with the site', async () => {
    const w = await world();
    const a = await w.hold(w.at('2027-03-01', '09:00'));
    await w.core.confirmBooking(a.booking);
    await w.core.purgeBookings();
    expect(await w.core.getBooking(w.site.id, a.booking.id)).not.toBeNull();
    w.clock.now += 92 * DAY;
    await w.core.purgeBookings();
    expect(await w.core.getBooking(w.site.id, a.booking.id)).toBeNull();
    await w.core.deleteSite(w.owner.id, w.site.id);
    for (const t of ['slot_sites', 'slot_bookings', 'slot_timeoff']) {
      expect(await w.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).toEqual({ n: 0 });
    }
  });
});

describe('agent tools', () => {
  const setup = async () => {
    const w = await world();
    const ctx = {
      ...toolCtx(w.core, w.site.id),
      urls: {
        live: () => 'https://x.test/',
        booking: () => ({ page: 'https://eolian.test/book/x', settings: 'https://dash.test/s' }),
      },
    };
    const run = async (name: string, args: object = {}) =>
      callTool(ctx, name, args as Record<string, unknown>);
    return { ...w, run };
  };

  it('works only once the owner installed the extension', async () => {
    const w = await setup();
    expect((await w.run('booking_get')).isError).toBe(true);
    await w.core.setExtensionConnection(w.owner.id, 'slot', { sealed: 'builtin' });
    expect((await w.run('booking_get')).content[0].text).toContain('data-eolian-booking');
  });

  it('cannot switch booking on, and a change to live booking waits for the owner', async () => {
    const w = await setup();
    await w.core.setExtensionConnection(w.owner.id, 'slot', { sealed: 'builtin' });
    const off = await w.run('booking_setup', {
      services: [{ name: 'Haircut', minutes: 60 }],
    });
    expect(off.structuredContent).toMatchObject({ status: 'saved', enabled: false });
    await w.core.setSlotEnabled(w.site.id, true);
    const on = await w.run('booking_setup', { services: [{ name: 'Haircut', minutes: 30 }] });
    expect(on.structuredContent).toMatchObject({ status: 'awaiting_approval' });
    const slot = (await w.core.getSlot(w.site.id))!;
    expect(slot.config.services[0]!.minutes).toBe(60);
    expect(slot.proposed!.services[0]!.minutes).toBe(30);
    // Ids survive a change made by name, so bookings stay with their person.
    expect(slot.proposed!.services[0]!.id).toBe('haircut');
    await w.core.resolveSlotProposal(w.site.id, true, slot.updatedAt);
    expect((await w.core.getSlot(w.site.id))!.config.services[0]!.minutes).toBe(30);
  });

  it('does not apply a proposal the owner has not seen', async () => {
    const w = await setup();
    await w.core.proposeSlotConfig(w.site.id, CONFIG);
    const seen = (await w.core.getSlot(w.site.id))!.updatedAt;
    w.clock.now += 5000;
    await w.core.proposeSlotConfig(w.site.id, { ...CONFIG, horizon: 1 });
    await expect(w.core.resolveSlotProposal(w.site.id, true, seen)).rejects.toThrow(/changed/);
    expect((await w.core.getSlot(w.site.id))!.config.horizon).toBe(60);
  });

  it('closes a time in the words of the business day', async () => {
    const w = await setup();
    await w.core.setExtensionConnection(w.owner.id, 'slot', { sealed: 'builtin' });
    await w.run('booking_close_time', { from: '2027-03-02', to: '2027-03-02' });
    expect(await w.free('2027-03-02')).toEqual([]);
  });

  it('adds the widget to served pages without blocking them', async () => {
    const w = await world();
    await w.core.writeDraft(w.site.id, [{ path: 'index.html', content: enc(PAGE('x')) }]);
    await w.core.publish(w.site.id, { message: 'v1', author: 'user' });
    await w.core.setHeadScript(w.site.id, 'slot', 'https://eolian.app/slot/widget.js');
    const page = new TextDecoder().decode((await w.core.serve(w.site.id, '/')).body!);
    expect(page).toContain('src="https://eolian.app/slot/widget.js" data-eolian-ext="slot" defer>');
  });
});

describe('pre-order settings', () => {
  const BAKERY = {
    ...CONFIG,
    services: [{ name: 'Pick up', minutes: 15, order: true, capacity: 5 }],
    items: [{ name: 'Bread', price: '89,50' }],
  };

  it('keeps prices and sizes when saved again or described again by name', () => {
    const first = validateSlotConfig(BAKERY);
    expect(first.items[0]).toMatchObject({ id: 'bread', price: 89.5, soldOut: false });
    expect(first.currency).toBe('CZK');
    expect(validateSlotConfig(first)).toEqual(first);
    const again = validateSlotConfig(
      withKnownIds({ services: [{ name: 'Pick up', minutes: 20 }] }, first),
    );
    expect(again.services[0]).toMatchObject({ order: true, capacity: 5, minutes: 20 });
  });

  it('refuses bad prices, outside pictures and an order service without items', () => {
    for (const item of [
      { name: 'A', price: -1 },
      { name: 'A', price: 'free' },
      { name: 'A', price: 1, photo: 'https://evil.example/x.png' },
      { name: 'A', price: 1, photo: '../x.png' },
    ]) {
      expect(() => validateSlotConfig({ ...BAKERY, items: [item] })).toThrow();
    }
    expect(() => validateSlotConfig({ ...BAKERY, items: [] })).toThrow(/item/);
  });

  it('never moves an id to another entry, whatever the order or the alphabet', () => {
    const items = (list: object[]) => validateSlotConfig({ ...BAKERY, items: list }).items;
    const [bread, bun] = items([
      { name: 'Хлеб', price: 1 },
      { name: '面包', price: 1 },
    ]);
    expect(bread!.id).toBe('khleb');
    // The first is removed and a new one is put above the kept one in the same save.
    const next = items([{ name: '蛋糕', price: 2 }, { ...bun! }]);
    expect(next[1]!.id).toBe(bun!.id);
    expect([bread!.id, bun!.id]).not.toContain(next[0]!.id);
    // A new entry whose name gives an id that a later row already has.
    expect(
      items([
        { name: 'Bun', price: 1 },
        { id: 'bun', name: 'Roll', price: 1 },
      ])[1]!.id,
    ).toBe('bun');
  });

  it('gives every start time its full capacity, with a break set and no length', async () => {
    const w = await world({
      ...BAKERY,
      step: 15,
      buffer: 30,
      services: [{ name: 'Pick up', order: true, capacity: 2 }],
    });
    const order = (hhmm: string, n: number) =>
      w.core.holdBooking(w.site.id, w.slot, {
        serviceId: 'pick-up',
        start: w.at('2027-03-01', hhmm),
        name: 'Ann',
        email: `a${n}@example.com`,
        order: [{ id: 'bread', qty: 1 }],
      });
    const many = await Promise.allSettled([1, 2, 3, 4].map((n) => order('10:00', n)));
    expect(many.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    await order('10:15', 5);
    await order('10:15', 6);
    await expect(order('10:15', 7)).rejects.toThrow(/taken/);
  });

  it('warns when tables and take-away share a person', () => {
    const services = [
      { name: 'Table', minutes: 90, capacity: 20, maxPeople: 6 },
      { name: 'Take away', order: true, capacity: 4 },
    ];
    const hours = CONFIG.staff[0]!.hours;
    const one = validateSlotConfig({ ...BAKERY, services, staff: [{ name: 'Us', hours }] });
    expect(clashingStaff(one)).toEqual(['Us']);
    const two = validateSlotConfig({
      ...BAKERY,
      services,
      staff: [
        { name: 'Hall', hours, services: ['Table'] },
        { name: 'Kitchen', hours, services: ['Take away'] },
      ],
    });
    expect(clashingStaff(two)).toEqual([]);
  });

  it('says so when the month is full', async () => {
    const w = await world();
    await w.db
      .prepare(
        `WITH RECURSIVE k(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM k WHERE n < ?1)
         INSERT INTO slot_bookings (id, site_id, staff_id, staff_name, service_id, service_name,
           start_at, end_at, busy_end, status, name, email, phone, note, token_hash, hold_until,
           created_at, updated_at)
         SELECT 'b' || n, ?2, 'x', '', 's', '', 0, 0, 0, 'cancelled', '', '', '', '', '', 0, ?3, ?3 FROM k`,
      )
      .bind(SLOT_CAPS.perSiteMonth, w.site.id, NOW)
      .run();
    await expect(w.hold(w.at('2027-03-01', '10:30'))).rejects.toThrow(/full for this month/);
  });

  it('reads settings saved before pre-orders existed', async () => {
    const w = await world();
    const { items, currency, ...old } = w.slot;
    await w.db
      .prepare(`UPDATE slot_sites SET config = ? WHERE site_id = ?`)
      .bind(
        JSON.stringify({ ...old, services: [{ id: 'haircut', name: 'Haircut', minutes: 45 }] }),
        w.site.id,
      )
      .run();
    const read = (await w.core.getSlot(w.site.id))!.config;
    expect(read.services[0]).toMatchObject({ capacity: 1, maxPeople: 1, order: false });
    expect([read.items, read.currency]).toEqual([[], currency]);
    expect(items).toEqual([]);
  });
});
