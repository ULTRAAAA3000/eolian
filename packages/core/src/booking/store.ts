import type { CanonDoc } from '../canon/doc';
import { CoreError } from '../errors';
import { sha256Hex } from '../hash';
import type { Runtime, SqlDatabase } from '../ports';
import {
  plainLabel,
  validateSlotConfig,
  withDefaults,
  withFacts,
  type SlotConfig,
  type SlotService,
} from './config';
import { addDays, dayClock, localDate, weekdayOf } from './time';

/**
 * Slot: bookings on a site. Two rules hold everything together:
 *  - a time is taken by one conditional INSERT or UPDATE. D1 runs writes one after another, so
 *    two visitors can never both get it, whatever they saw a moment earlier;
 *  - a new booking only holds its time until the visitor confirms from their mailbox, so a
 *    made-up address cannot fill the calendar.
 */

export const HOLD_MS = 30 * 60_000;
/** Personal data of a finished visit is deleted this long after it. */
export const KEEP_MS = 90 * 86_400_000;
const DAY = 86_400_000;
/** No visit (with its break) is longer than this: bounds the overlap search on the index. */
const LONGEST = DAY;

export const SLOT_CAPS = {
  /** Unconfirmed holds one site can have at once. */
  pendingPerSite: 30,
  /** The same where many fit at one time: a class that opens, the hour before lunch. */
  pendingPerSiteShared: 100,
  /** Unconfirmed holds for one email address. */
  pendingPerEmail: 2,
  /** Upcoming bookings for one email address on one site. */
  upcomingPerEmail: 5,
  /** Bookings made per site and calendar month: about 65 orders a day. */
  perSiteMonth: 2000,
  /** Pieces of one item, and of all items, in one order. */
  perItem: 20,
  perOrder: 100,
  /** Time ranges in one availability request. */
  daysPerRequest: 14,
} as const;

export type BookingStatus = 'pending' | 'confirmed' | 'cancelled';

export interface OrderLine {
  id: string;
  name: string;
  qty: number;
  /** Price of one, as it was when ordered. */
  price: number;
}

export interface Booking {
  id: string;
  siteId: string;
  staffId: string;
  staffName: string;
  serviceId: string;
  serviceName: string;
  start: number;
  end: number;
  status: BookingStatus;
  name: string;
  email: string;
  phone: string;
  note: string;
  holdUntil: number;
  createdAt: number;
  updatedAt: number;
  /** Places taken (guests); 1 for a normal visit. */
  units: number;
  /** Empty unless it is a pre-order. */
  items: OrderLine[];
  /** In hundredths of `currency`. */
  total: number;
  currency: string;
  /** Language the visitor booked in; empty for the site's own. */
  lang: string;
}

interface Row {
  id: string;
  site_id: string;
  staff_id: string;
  staff_name: string;
  service_id: string;
  service_name: string;
  start_at: number;
  end_at: number;
  status: BookingStatus;
  name: string;
  email: string;
  phone: string;
  note: string;
  hold_until: number;
  created_at: number;
  updated_at: number;
  units: number;
  items: string;
  total: number;
  currency: string;
  lang: string;
}

const toBooking = (r: Row): Booking => ({
  id: r.id,
  siteId: r.site_id,
  staffId: r.staff_id,
  staffName: r.staff_name,
  serviceId: r.service_id,
  serviceName: r.service_name,
  start: r.start_at,
  end: r.end_at,
  status: r.status,
  name: r.name,
  email: r.email,
  phone: r.phone,
  note: r.note,
  holdUntil: r.hold_until,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  units: r.units,
  items: r.items ? (JSON.parse(r.items) as OrderLine[]) : [],
  total: r.total,
  currency: r.currency,
  lang: r.lang,
});

/** A booking or hold that still occupies its time; `?N` is the current moment. */
const active = (now: string, t = '') =>
  `(${t}status = 'confirmed' OR (${t}status = 'pending' AND ${t}hold_until > ${now}))`;

interface Busy {
  service_id: string;
  start_at: number;
  busy_end: number;
  units: number;
}

/**
 * Whether `units` more fit between `start` and `end`. Another service at that time blocks it
 * (one person cannot do both); the same service fills up to its capacity. The fullest moment is
 * always at the start of the new booking or of one that begins inside it.
 */
function fits(busy: Busy[], service: SlotService, units: number, start: number, end: number) {
  const over = busy.filter((b) => b.start_at < end && b.busy_end > start);
  if (!over.length) return units <= service.capacity;
  if (over.some((b) => b.service_id !== service.id)) return false;
  return [...new Set([start, ...over.map((b) => b.start_at).filter((t) => t > start)])].every(
    (t) =>
      over.reduce((n, b) => (b.start_at <= t && b.busy_end > t ? n + b.units : n), units) <=
      service.capacity,
  );
}

/** The break after a visit is a person's; an order that is handed over needs none. */
const bufferMs = (config: SlotConfig, service: SlotService) =>
  service.order ? 0 : config.buffer * 60_000;

/** The order as the business's settings price it; only ids and quantities come from outside. */
function orderLines(config: SlotConfig, input: unknown): OrderLine[] {
  const list = Array.isArray(input) ? input : [];
  if (list.length > config.items.length) throw new CoreError('invalid', 'Choose your items again.');
  const lines: OrderLine[] = [];
  let pieces = 0;
  for (const v of list) {
    const { id, qty } = (v ?? {}) as { id?: unknown; qty?: unknown };
    const item = config.items.find((i) => i.id === id);
    if (!item || lines.some((l) => l.id === item.id))
      throw new CoreError('invalid', 'Choose your items again.');
    if (item.soldOut) throw new CoreError('conflict', 'An item you chose is sold out.');
    const n = Number(qty);
    if (!Number.isInteger(n) || n < 1 || n > SLOT_CAPS.perItem)
      throw new CoreError('invalid', 'Choose your items again.');
    pieces += n;
    lines.push({ id: item.id, name: item.name, qty: n, price: item.price });
  }
  if (!lines.length) throw new CoreError('invalid', 'Choose at least one item.');
  if (pieces > SLOT_CAPS.perOrder)
    throw new CoreError('limit', 'That is too much for one order. Contact the business.');
  return lines;
}

export interface TimeOff {
  id: string;
  /** Empty: everyone. */
  staffId: string;
  start: number;
  end: number;
  note: string;
}

export interface SlotSite {
  config: SlotConfig;
  /** A change an agent asked for that the owner has not accepted yet. */
  proposed: SlotConfig | null;
  enabled: boolean;
  updatedAt: number;
}

export interface FreeTime {
  start: number;
  /** Who is free at that time, in the order of the configuration. */
  staff: string[];
}

const EMAIL = /^[^@\s<>,;"'()\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/i;

export function createBooking(
  db: SqlDatabase,
  rt: Runtime,
  canonOf?: (siteId: string) => Promise<{ doc: CanonDoc } | null>,
) {
  const newToken = () => {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  };
  const hashToken = (t: string) => sha256Hex(new TextEncoder().encode(t));

  async function getSlot(siteId: string): Promise<SlotSite | null> {
    const r = await db
      .prepare(`SELECT config, proposed, enabled, updated_at FROM slot_sites WHERE site_id = ?`)
      .bind(siteId)
      .first<{ config: string; proposed: string | null; enabled: number; updated_at: number }>();
    if (!r) return null;
    const read = (raw: string) => withDefaults(JSON.parse(raw) as SlotConfig);
    // Linked prices and hours follow the facts.
    const linked = /"(?:price|hours)Fact"/.test(r.config + (r.proposed ?? ''));
    const canon = linked ? await canonOf?.(siteId) : null;
    const apply = (c: SlotConfig) => (canon ? withFacts(c, canon.doc, rt.now()) : c);
    return {
      config: apply(read(r.config)),
      proposed: r.proposed ? apply(read(r.proposed)) : null,
      enabled: r.enabled === 1,
      updatedAt: r.updated_at,
    };
  }

  /** The owner's own save. Drops any open proposal: it was made against the old settings. */
  async function saveSlotConfig(siteId: string, input: unknown): Promise<SlotConfig> {
    const config = validateSlotConfig(input);
    await db
      .prepare(
        `INSERT INTO slot_sites (site_id, config, proposed, enabled, updated_at) VALUES (?1, ?2, NULL, 0, ?3)
         ON CONFLICT (site_id) DO UPDATE SET config = ?2, proposed = NULL, updated_at = ?3`,
      )
      .bind(siteId, JSON.stringify(config), rt.now())
      .run();
    return config;
  }

  /** An agent's change while booking is live on a site whose owner approves changes. */
  async function proposeSlotConfig(siteId: string, input: unknown): Promise<SlotConfig> {
    const config = validateSlotConfig(input);
    await db
      .prepare(`UPDATE slot_sites SET proposed = ?2, updated_at = ?3 WHERE site_id = ?1`)
      .bind(siteId, JSON.stringify(config), rt.now())
      .run();
    return config;
  }

  /**
   * `seen` is the `updatedAt` of the proposal the owner was looking at: if the agent has changed
   * it since, nothing is applied, because the owner never read the new one.
   */
  async function resolveSlotProposal(siteId: string, accept: boolean, seen: number): Promise<void> {
    const r = await db
      .prepare(
        accept
          ? `UPDATE slot_sites SET config = proposed, proposed = NULL, updated_at = ?2
             WHERE site_id = ?1 AND proposed IS NOT NULL AND updated_at = ?3`
          : `UPDATE slot_sites SET proposed = NULL, updated_at = ?2
             WHERE site_id = ?1 AND proposed IS NOT NULL AND updated_at = ?3`,
      )
      .bind(siteId, rt.now(), seen)
      .run();
    if (!r.meta?.changes)
      throw new CoreError('conflict', 'The proposal has changed. Please read it again.');
  }

  /** Owner only. */
  async function setSlotEnabled(siteId: string, enabled: boolean): Promise<void> {
    await db
      .prepare(`UPDATE slot_sites SET enabled = ?2, updated_at = ?3 WHERE site_id = ?1`)
      .bind(siteId, enabled ? 1 : 0, rt.now())
      .run();
  }

  // ---- time off -------------------------------------------------------------------------

  async function addTimeOff(
    siteId: string,
    input: { staffId?: string; start: number; end: number; note?: string },
  ): Promise<TimeOff> {
    const { start, end } = input;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
      throw new CoreError('invalid', 'The end of the closed time must be after its start.');
    if (end - start > 366 * DAY) throw new CoreError('invalid', 'Close at most one year at once.');
    const count = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM slot_timeoff WHERE site_id = ? AND end_at > ? AND source = ''`,
      )
      .bind(siteId, rt.now())
      .first<{ n: number }>();
    if ((count?.n ?? 0) >= 200) throw new CoreError('limit', 'Too many closed times.');
    const off: TimeOff = {
      id: rt.id('off'),
      staffId: input.staffId ?? '',
      start,
      end,
      note: (input.note ?? '').trim().slice(0, 100),
    };
    await db
      .prepare(
        `INSERT INTO slot_timeoff (id, site_id, staff_id, start_at, end_at, note) VALUES (?,?,?,?,?,?)`,
      )
      .bind(off.id, siteId, off.staffId, off.start, off.end, off.note)
      .run();
    return off;
  }

  async function listTimeOff(siteId: string, from = rt.now()): Promise<TimeOff[]> {
    const { results } = await db
      .prepare(
        `SELECT id, staff_id, start_at, end_at, note FROM slot_timeoff
         WHERE site_id = ? AND end_at > ? AND source = '' ORDER BY start_at LIMIT 200`,
      )
      .bind(siteId, from)
      .all<{ id: string; staff_id: string; start_at: number; end_at: number; note: string }>();
    return results.map((r) => ({
      id: r.id,
      staffId: r.staff_id,
      start: r.start_at,
      end: r.end_at,
      note: r.note,
    }));
  }

  async function removeTimeOff(siteId: string, id: string): Promise<void> {
    await db
      .prepare(`DELETE FROM slot_timeoff WHERE site_id = ? AND id = ?`)
      .bind(siteId, id)
      .run();
  }

  // ---- availability ---------------------------------------------------------------------

  /**
   * Free start times per local day. One query for bookings and one for time off cover the whole
   * range, then everything is computed in memory.
   */
  async function freeTimes(
    siteId: string,
    config: SlotConfig,
    q: {
      serviceId: string;
      staffId?: string;
      from: string;
      days: number;
      ignore?: string;
      units?: number;
    },
  ): Promise<Record<string, FreeTime[]>> {
    const service = config.services.find((s) => s.id === q.serviceId);
    if (!service) throw new CoreError('not_found', 'That service is not offered any more.');
    const people = config.staff.filter(
      (p) =>
        (!q.staffId || p.id === q.staffId) &&
        (p.services.length === 0 || p.services.includes(service.id)),
    );
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q.from) || !Number.isFinite(Date.parse(`${q.from}T00:00:00Z`)))
      throw new CoreError('invalid', 'Bad date.');
    const now = rt.now();
    const today = localDate(now, config.timezone);
    const first = q.from < today ? today : q.from;
    const last = addDays(today, config.horizon);
    if (first > last) return {};
    const count = Math.min(Math.max(Math.trunc(q.days) || 1, 1), SLOT_CAPS.daysPerRequest);
    const dates = Array.from({ length: count }, (_, i) => addDays(first, i)).filter(
      (d) => d <= last,
    );
    const out: Record<string, FreeTime[]> = {};
    if (!dates.length || !people.length) return out;

    // Generous by a day on each side: local days reach into neighbouring UTC days.
    const lo = Date.parse(`${dates[0]}T00:00:00Z`) - DAY;
    const hi = Date.parse(`${dates.at(-1)}T00:00:00Z`) + 2 * DAY;
    const taken = (
      await db
        .prepare(
          `SELECT staff_id, service_id, start_at, busy_end, units FROM slot_bookings
           WHERE site_id = ?1 AND start_at >= ?2 AND start_at < ?3 AND id != ?5
             AND ${active('?4')}`,
        )
        .bind(siteId, lo - LONGEST, hi, now, q.ignore ?? '')
        .all<Busy & { staff_id: string }>()
    ).results;
    // Closed times and the calendar's busy times alike, all of those the days can touch.
    const off = (
      await db
        .prepare(
          `SELECT staff_id AS staffId, start_at AS start, end_at AS end FROM slot_timeoff
           WHERE site_id = ? AND end_at > ? AND start_at < ?`,
        )
        .bind(siteId, lo, hi + DAY)
        .all<{ staffId: string; start: number; end: number }>()
    ).results;

    const length = service.minutes * 60_000;
    const buffer = bufferMs(config, service);
    const earliest = now + config.notice * 60_000;
    for (const date of dates) {
      const found = new Map<number, string[]>();
      const day = weekdayOf(date);
      const at = dayClock(date, config.timezone);
      // Only what can touch this day: a busy shop has thousands of orders in two weeks.
      const noon = Date.parse(`${date}T12:00:00Z`);
      const near = taken.filter((b) => b.start_at < noon + 2 * DAY && b.busy_end > noon - 2 * DAY);
      for (const person of people) {
        const busy = near.filter((b) => b.staff_id === person.id);
        const closed = off.filter((o) => !o.staffId || o.staffId === person.id);
        for (const [from, to] of person.hours[day] ?? []) {
          for (let m = from; m + service.minutes <= to; m += config.step) {
            const start = at(m);
            if (start === null || start < earliest) continue;
            const end = start + length;
            if (!fits(busy, service, q.units ?? 1, start, end + buffer)) continue;
            if (closed.some((o) => o.start < end && o.end > start)) continue;
            const list = found.get(start);
            if (list) list.push(person.id);
            else found.set(start, [person.id]);
          }
        }
      }
      if (found.size) {
        out[date] = [...found]
          .sort((a, b) => a[0] - b[0])
          .map(([start, staff]) => ({ start, staff }));
      }
    }
    return out;
  }

  /** Who can take this exact start, or an empty list. Also proves it is inside opening hours. */
  async function whoIsFree(
    siteId: string,
    config: SlotConfig,
    q: { serviceId: string; staffId?: string; start: number; ignore?: string; units?: number },
  ): Promise<string[]> {
    // Beyond this Date itself fails.
    if (!Number.isInteger(q.start) || q.start < 0 || q.start > 8e14)
      throw new CoreError('invalid', 'Bad time.');
    const date = localDate(q.start, config.timezone);
    const days = await freeTimes(siteId, config, { ...q, from: date, days: 1 });
    return days[date]?.find((t) => t.start === q.start)?.staff ?? [];
  }

  const TAKEN = 'Sorry, that time was just taken. Pick another one.';

  /**
   * The same rule as `fits`, inside the write itself. Parameters: ?2 site, ?3 person, ?5 (or
   * `svc`) the service; the rest are named by the caller.
   */
  const roomSql = (p: {
    svc: string;
    start: string;
    end: string;
    now: string;
    since: string;
    units: string;
    cap: string;
    except: string;
  }) =>
    `NOT EXISTS (
       SELECT 1 FROM slot_bookings o WHERE o.site_id = ?2 AND o.staff_id = ?3 AND o.id != ${p.except}
         AND o.start_at >= ${p.since} AND o.start_at < ${p.end} AND o.busy_end > ${p.start}
         AND o.service_id != ${p.svc} AND ${active(p.now, 'o.')})
     AND NOT EXISTS (
       SELECT 1 FROM (
           SELECT ${p.start} AS t
           UNION
           SELECT start_at FROM slot_bookings WHERE site_id = ?2 AND staff_id = ?3
             AND id != ${p.except} AND start_at > ${p.start} AND start_at < ${p.end}
             AND ${active(p.now)}
         ) m
       WHERE ${p.units} + (
           SELECT COALESCE(SUM(c.units), 0) FROM slot_bookings c
           WHERE c.site_id = ?2 AND c.staff_id = ?3 AND c.id != ${p.except}
             AND c.start_at >= ${p.since} AND c.start_at <= m.t AND c.busy_end > m.t
             AND ${active(p.now, 'c.')}
         ) > ${p.cap})`;

  /** Reserves a time until the visitor confirms. The token is returned once and stored hashed. */
  async function holdBooking(
    siteId: string,
    config: SlotConfig,
    input: {
      serviceId: string;
      staffId?: string;
      start: number;
      name: string;
      email: string;
      phone?: string;
      note?: string;
      units?: number;
      order?: unknown;
      lang?: string;
    },
  ): Promise<{ booking: Booking; token: string }> {
    const name = plainLabel(input.name, 'Your name', 80);
    const email = String(input.email ?? '')
      .trim()
      .toLowerCase();
    if (email.length > 200 || !EMAIL.test(email))
      throw new CoreError('invalid', 'Enter a valid email address.');
    const phone = String(input.phone ?? '').trim();
    if (phone && !/^[+0-9 ()./-]{4,30}$/.test(phone))
      throw new CoreError('invalid', 'The phone number can only contain digits and + ( ) - .');
    const note = String(input.note ?? '')
      .trim()
      .slice(0, 500);
    const service = config.services.find((s) => s.id === input.serviceId);
    if (!service) throw new CoreError('not_found', 'That service is not offered any more.');
    const units = input.units ?? 1;
    if (!Number.isInteger(units) || units < 1 || units > service.maxPeople)
      throw new CoreError('invalid', 'Choose how many people are coming.');
    const lines = service.order ? orderLines(config, input.order) : [];
    const total = lines.reduce((n, l) => n + Math.round(l.price * 100) * l.qty, 0);
    const ask = { ...input, units };
    const free = await whoIsFree(siteId, config, ask);
    if (!free.length) throw new CoreError('conflict', TAKEN);

    const token = newToken();
    const tokenHash = await hashToken(token);
    const now = rt.now();
    const end = input.start + service.minutes * 60_000;
    const busyEnd = end + bufferMs(config, service);
    for (const staffId of free) {
      const person = config.staff.find((p) => p.id === staffId)!;
      const id = rt.id('bkg');
      const r = await db
        .prepare(
          `INSERT INTO slot_bookings (id, site_id, staff_id, staff_name, service_id, service_name,
             start_at, end_at, busy_end, status, name, email, phone, note, token_hash, hold_until,
             created_at, updated_at, units, items, total, currency, lang)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'pending', ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16,
             ?23, ?24, ?25, ?26, ?27
           WHERE ${roomSql({
             svc: '?5',
             start: '?7',
             end: '?9',
             now: '?16',
             since: '?17',
             units: '?23',
             cap: '?28',
             except: "''",
           })}
             AND NOT EXISTS (
               SELECT 1 FROM slot_timeoff WHERE site_id = ?2 AND (staff_id = '' OR staff_id = ?3)
                 AND start_at < ?8 AND end_at > ?7)
             AND (SELECT COUNT(*) FROM slot_bookings
                  WHERE site_id = ?2 AND status = 'pending' AND hold_until > ?16) < ?18
             AND (SELECT COUNT(*) FROM slot_bookings
                  WHERE site_id = ?2 AND email = ?11 AND status = 'pending' AND hold_until > ?16) < ?19
             AND (SELECT COUNT(*) FROM slot_bookings
                  WHERE site_id = ?2 AND email = ?11 AND status = 'confirmed' AND start_at > ?16) < ?20
             AND (SELECT COUNT(*) FROM slot_bookings
                  WHERE site_id = ?2 AND created_at >= ?21 AND status != 'pending') < ?22`,
        )
        .bind(
          id,
          siteId,
          staffId,
          person.name,
          service.id,
          service.name,
          input.start,
          end,
          busyEnd,
          name,
          email,
          phone,
          note,
          tokenHash,
          now + HOLD_MS,
          now,
          input.start - LONGEST,
          service.capacity > 1 ? SLOT_CAPS.pendingPerSiteShared : SLOT_CAPS.pendingPerSite,
          SLOT_CAPS.pendingPerEmail,
          SLOT_CAPS.upcomingPerEmail,
          monthStart(now),
          SLOT_CAPS.perSiteMonth,
          units,
          lines.length ? JSON.stringify(lines) : '',
          total,
          lines.length ? config.currency : '',
          input.lang ?? '',
          service.capacity,
        )
        .run();
      if ((r.meta?.changes ?? 0) > 0) {
        return { booking: (await getBooking(siteId, id))!, token };
      }
    }
    // Nobody could be inserted: either the time went, or a cap was reached.
    if ((await whoIsFree(siteId, config, ask)).length) {
      if ((await bookingsThisMonth(siteId)) >= SLOT_CAPS.perSiteMonth)
        throw new CoreError(
          'limit',
          'Online booking is full for this month. Contact the business directly.',
        );
      throw new CoreError(
        'limit',
        'This calendar cannot take more requests from you right now. Confirm the email you already got, or contact the business directly.',
      );
    }
    throw new CoreError('conflict', TAKEN);
  }

  const monthStart = (now: number) =>
    Date.parse(`${new Date(now).toISOString().slice(0, 7)}-01T00:00:00Z`);

  /** What counts towards `perSiteMonth`. */
  async function bookingsThisMonth(siteId: string): Promise<number> {
    const r = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM slot_bookings
         WHERE site_id = ? AND created_at >= ? AND status != 'pending'`,
      )
      .bind(siteId, monthStart(rt.now()))
      .first<{ n: number }>();
    return r?.n ?? 0;
  }

  async function getBooking(siteId: string, id: string): Promise<Booking | null> {
    const r = await db
      .prepare(`SELECT * FROM slot_bookings WHERE site_id = ? AND id = ?`)
      .bind(siteId, id)
      .first<Row>();
    return r ? toBooking(r) : null;
  }

  /** The booking behind a link from an email. */
  async function bookingByToken(token: string): Promise<Booking | null> {
    if (!/^[0-9a-f]{48}$/.test(token)) return null;
    const hash = await hashToken(token);
    const r = await db
      .prepare(`SELECT * FROM slot_bookings WHERE token_hash = ?1 OR remind_token_hash = ?1`)
      .bind(hash)
      .first<Row>();
    return r ? toBooking(r) : null;
  }

  /** True when this call confirmed it (false: already confirmed). */
  async function confirmBooking(booking: Booking): Promise<boolean> {
    const now = rt.now();
    const r = await db
      .prepare(
        `UPDATE slot_bookings SET status = 'confirmed', updated_at = ?2
         WHERE id = ?1 AND status = 'pending' AND hold_until > ?2
           AND NOT EXISTS (
             SELECT 1 FROM slot_timeoff t WHERE t.site_id = slot_bookings.site_id
               AND (t.staff_id = '' OR t.staff_id = slot_bookings.staff_id)
               AND t.start_at < slot_bookings.end_at AND t.end_at > slot_bookings.start_at)`,
      )
      .bind(booking.id, now)
      .run();
    if ((r.meta?.changes ?? 0) > 0) return true;
    const current = await getBooking(booking.siteId, booking.id);
    if (current?.status === 'confirmed') return false;
    throw new CoreError('conflict', 'This request has expired. Please pick a time again.');
  }

  /** False when it was already cancelled. */
  async function cancelBooking(siteId: string, id: string): Promise<boolean> {
    const r = await db
      .prepare(
        `UPDATE slot_bookings SET status = 'cancelled', updated_at = ?3
         WHERE site_id = ?1 AND id = ?2 AND status != 'cancelled'`,
      )
      .bind(siteId, id, rt.now())
      .run();
    return (r.meta?.changes ?? 0) > 0;
  }

  /**
   * Moves a confirmed booking to another free time, keeping the person if they are free. The
   * reminder's link stays valid: the visitor may have moved the visit with it.
   */
  async function moveBooking(
    booking: Booking,
    config: SlotConfig,
    start: number,
  ): Promise<Booking> {
    if (booking.status !== 'confirmed')
      throw new CoreError('conflict', 'Only a confirmed booking can be moved.');
    const free = await whoIsFree(booking.siteId, config, {
      serviceId: booking.serviceId,
      start,
      ignore: booking.id,
      units: booking.units,
    });
    const order = [...free].sort(
      (a, b) => Number(b === booking.staffId) - Number(a === booking.staffId),
    );
    const service = config.services.find((s) => s.id === booking.serviceId)!;
    const end = start + service.minutes * 60_000;
    const busyEnd = end + bufferMs(config, service);
    for (const staffId of order) {
      const person = config.staff.find((p) => p.id === staffId)!;
      const r = await db
        .prepare(
          `UPDATE slot_bookings SET staff_id = ?3, staff_name = ?4, start_at = ?5, end_at = ?6,
             busy_end = ?7, updated_at = ?8, reminded_at = NULL
           WHERE id = ?1 AND site_id = ?2 AND status = 'confirmed' AND ${roomSql({
             svc: '?10',
             start: '?5',
             end: '?7',
             now: '?8',
             since: '?9',
             units: '?11',
             cap: '?12',
             except: '?1',
           })}
             AND NOT EXISTS (
               SELECT 1 FROM slot_timeoff WHERE site_id = ?2 AND (staff_id = '' OR staff_id = ?3)
                 AND start_at < ?6 AND end_at > ?5)`,
        )
        .bind(
          booking.id,
          booking.siteId,
          staffId,
          person.name,
          start,
          end,
          busyEnd,
          rt.now(),
          start - LONGEST,
          service.id,
          booking.units,
          service.capacity,
        )
        .run();
      if ((r.meta?.changes ?? 0) > 0) return (await getBooking(booking.siteId, booking.id))!;
    }
    throw new CoreError('conflict', TAKEN);
  }

  /** For the owner: confirmed and waiting bookings in a time range, earliest first. */
  async function listBookings(
    siteId: string,
    opts: { from?: number; to?: number; limit?: number } = {},
  ): Promise<Booking[]> {
    const now = rt.now();
    const { results } = await db
      .prepare(
        `SELECT * FROM slot_bookings WHERE site_id = ?1 AND start_at >= ?2 AND start_at < ?3
           AND (status = 'confirmed' OR (status = 'pending' AND hold_until > ?4))
         ORDER BY start_at, staff_id LIMIT ?5`,
      )
      .bind(
        siteId,
        opts.from ?? now - DAY,
        opts.to ?? Number.MAX_SAFE_INTEGER,
        now,
        Math.min(opts.limit ?? 200, 500),
      )
      .all<Row>();
    return results.map(toBooking);
  }

  /** Erasure of one visitor's data on request. */
  async function deleteBooking(siteId: string, id: string): Promise<void> {
    await db
      .prepare(`DELETE FROM slot_bookings WHERE site_id = ? AND id = ?`)
      .bind(siteId, id)
      .run();
  }

  // ---- limits -----------------------------------------------------------------------------

  /**
   * Counts one use of `key` in the current window; false when it is used up. One statement, so
   * parallel requests cannot pass the limit.
   */
  async function takeQuota(key: string, limit: number, windowMs: number): Promise<boolean> {
    if (limit < 1) return false;
    const window = Math.floor(rt.now() / windowMs) * windowMs;
    const row = await db
      .prepare(
        `INSERT INTO slot_counters (key, window_start, n) VALUES (?1, ?2, 1)
         ON CONFLICT (key, window_start) DO UPDATE SET n = n + 1 WHERE n < ?3
         RETURNING n`,
      )
      .bind(key, window, limit)
      .first<{ n: number }>();
    return !!row;
  }

  // ---- reminders and retention ------------------------------------------------------------

  /** Visits within the next day that were booked or moved earlier than that, not reminded yet. */
  async function dueReminders(limit = 20): Promise<Booking[]> {
    const now = rt.now();
    const { results } = await db
      .prepare(
        `SELECT * FROM slot_bookings WHERE status = 'confirmed' AND reminded_at IS NULL
           AND start_at > ?1 AND start_at <= ?2 AND updated_at <= start_at - ?3
         ORDER BY start_at LIMIT ?4`,
      )
      .bind(now + 3600_000, now + DAY, DAY, limit)
      .all<Row>();
    return results.map(toBooking);
  }

  /** Claims one reminder. Returns the token for its link, or null when someone else has it. */
  async function claimReminder(id: string): Promise<string | null> {
    const token = newToken();
    const r = await db
      .prepare(
        `UPDATE slot_bookings SET reminded_at = ?2, remind_token_hash = ?3
         WHERE id = ?1 AND reminded_at IS NULL AND status = 'confirmed'`,
      )
      .bind(id, rt.now(), await hashToken(token))
      .run();
    return (r.meta?.changes ?? 0) > 0 ? token : null;
  }

  /**
   * Removes dead holds, old visits (personal data) and old counters. Runs every minute, so each
   * delete is served by an index and reads only what it removes.
   */
  async function purgeBookings(): Promise<number> {
    const now = rt.now();
    const [holds, old] = await db.batch([
      db
        .prepare(`DELETE FROM slot_bookings WHERE status = 'pending' AND hold_until < ?`)
        .bind(now - DAY),
      db.prepare(`DELETE FROM slot_bookings WHERE end_at < ?`).bind(now - KEEP_MS),
      db.prepare(`DELETE FROM slot_timeoff WHERE end_at < ?`).bind(now - KEEP_MS),
      db.prepare(`DELETE FROM slot_counters WHERE window_start < ?`).bind(now - 2 * DAY),
    ]);
    return (holds?.meta?.changes ?? 0) + (old?.meta?.changes ?? 0);
  }

  return {
    getSlot,
    saveSlotConfig,
    proposeSlotConfig,
    resolveSlotProposal,
    setSlotEnabled,
    addTimeOff,
    listTimeOff,
    removeTimeOff,
    freeTimes,
    holdBooking,
    getBooking,
    bookingsThisMonth,
    bookingByToken,
    confirmBooking,
    cancelBooking,
    moveBooking,
    listBookings,
    deleteBooking,
    takeQuota,
    dueReminders,
    claimReminder,
    purgeBookings,
  };
}
