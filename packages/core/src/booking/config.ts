import { CoreError } from '../errors';
import { isTimeZone, WEEKDAYS, type Weekday } from './time';

/**
 * What can be booked on one site: one JSON document, so that a change proposed by an agent can
 * be shown to the owner and applied as a whole. Names end up in emails to strangers, so they
 * may not carry links.
 */

export interface SlotService {
  id: string;
  name: string;
  minutes: number;
  /** Free text shown next to the service, e.g. "450 CZK". No payment is taken. */
  price: string;
}

export interface SlotStaff {
  id: string;
  name: string;
  /** Opening hours per weekday as [from, to] minutes after midnight. */
  hours: Partial<Record<Weekday, [number, number][]>>;
  /** Services this person does; empty means all. */
  services: string[];
}

export interface SlotConfig {
  timezone: string;
  services: SlotService[];
  staff: SlotStaff[];
  /** Start times are offered every so many minutes. */
  step: number;
  /** Free minutes kept after each visit. */
  buffer: number;
  /** How long before the start a visit can still be booked, in minutes. */
  notice: number;
  /** How many days ahead can be booked. */
  horizon: number;
  /** Visitors can move or cancel until this many hours before the start. */
  cancelHours: number;
}

export const SLOT_LIMITS = { services: 30, staff: 10, intervals: 4 } as const;

/**
 * Mail clients turn anything shaped like a domain into a link, whatever its ending. A lower-case
 * word after a dot counts ("evil.shop"); "Dr.Novak" does not, unless the ending is a common one.
 */
const LINKISH = [
  /https?:|\/\/|www\.|@|[\p{L}\p{N}-]\.xn--/iu,
  /[\p{L}\p{N}-]\.(?:com|net|org|io|app|ru|xyz|info|top|link|shop|site|online|me|co|eu|cz|de|sk|pl)(?![\p{L}\p{N}])/iu,
  /[\p{L}\p{N}-]\.[a-z]{2,}(?![\p{L}\p{N}])/u,
];
const linkish = (s: string) => LINKISH.some((re) => re.test(s));

/** A short plain label: no control characters, no links. */
export function plainLabel(value: unknown, what: string, max: number, optional = false): string {
  const s = String(value ?? '')
    .replace(/[\p{Cc}<>]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) {
    if (optional) return '';
    throw new CoreError('invalid', `${what} is missing.`);
  }
  if (s.length > max) throw new CoreError('invalid', `${what} is longer than ${max} characters.`);
  if (linkish(s)) throw new CoreError('invalid', `${what} must not contain links or addresses.`);
  return s;
}

/** A name that was chosen freely (a site's), made safe for mail to strangers: "novak.cz" to "novak cz". */
export function unlinked(value: string, max: number): string {
  let s = value.replace(/[\p{Cc}<>]/gu, ' ');
  if (linkish(s)) s = s.replace(/https?:|www\.|[./:@\\]/gi, ' ');
  return s.replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

function whole(value: unknown, what: string, min: number, max: number, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new CoreError('invalid', `${what} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

const clock = (raw: string): number | null => {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(raw.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2] ?? 0);
  return Number(m[2] ?? 0) < 60 && minutes <= 24 * 60 ? minutes : null;
};

export const clockText = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** "9:00-13:00, 14-18" to intervals. Empty text or "closed" is a day off. */
export function parseHours(input: unknown, what: string): [number, number][] {
  // Saved settings hold [from, to] minutes; forms and agents send text.
  const list = Array.isArray(input)
    ? input.map((v) =>
        Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n) && n >= 0)
          ? `${clockText(Number(v[0]))}-${clockText(Number(v[1]))}`
          : String(v),
      )
    : String(input ?? '').split(/[,;]/);
  const parts = list.map((p) => p.trim()).filter((p) => p && !/^closed$/i.test(p));
  if (parts.length > SLOT_LIMITS.intervals)
    throw new CoreError('invalid', `${what}: at most ${SLOT_LIMITS.intervals} intervals a day.`);
  const out = parts.map((p): [number, number] => {
    const [a, b, ...rest] = p.split(/\s*[-–—]\s*/);
    const from = clock(a ?? '');
    const to = clock(b ?? '');
    if (from === null || to === null || rest.length || to <= from) {
      throw new CoreError('invalid', `${what}: write hours like 09:00-13:00, 14:00-18:00.`);
    }
    return [from, to];
  });
  out.sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < out.length; i++) {
    if (out[i]![0] < out[i - 1]![1]) throw new CoreError('invalid', `${what}: hours overlap.`);
  }
  return out;
}

export const hoursText = (intervals: [number, number][] | undefined): string =>
  (intervals ?? []).map(([a, b]) => `${clockText(a)}-${clockText(b)}`).join(', ');

const slug = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);

/** Keeps a given id (existing bookings point at it), otherwise derives one from the name. */
function ids(raw: unknown, name: string, used: Set<string>): string {
  const given = typeof raw === 'string' && /^[a-z0-9-]{1,32}$/.test(raw) ? raw : '';
  const base = given || slug(name) || 'item';
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base.slice(0, 28)}-${i}`;
  used.add(id);
  return id;
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export function validateSlotConfig(input: unknown): SlotConfig {
  const c = record(input);
  const timezone = String(c.timezone ?? '').trim();
  if (!isTimeZone(timezone)) {
    throw new CoreError('invalid', 'Pick a time zone such as Europe/Prague.');
  }
  const rawServices = Array.isArray(c.services) ? c.services : [];
  const rawStaff = Array.isArray(c.staff) ? c.staff : [];
  if (rawServices.length < 1 || rawServices.length > SLOT_LIMITS.services)
    throw new CoreError('invalid', `Add 1 to ${SLOT_LIMITS.services} services.`);
  if (rawStaff.length < 1 || rawStaff.length > SLOT_LIMITS.staff)
    throw new CoreError('invalid', `Add 1 to ${SLOT_LIMITS.staff} people who take bookings.`);

  const usedService = new Set<string>();
  const services = rawServices.map((v): SlotService => {
    const s = record(v);
    const name = plainLabel(s.name, 'Service name', 60);
    return {
      id: ids(s.id, name, usedService),
      name,
      minutes: whole(s.minutes, `Length of "${name}" in minutes`, 5, 480, 30),
      price: plainLabel(s.price, 'Price', 30, true),
    };
  });

  const usedStaff = new Set<string>();
  const staff = rawStaff.map((v): SlotStaff => {
    const s = record(v);
    const name = plainLabel(s.name, 'Name', 60);
    const hours: SlotStaff['hours'] = {};
    const rawHours = record(s.hours);
    for (const day of WEEKDAYS) {
      const list = parseHours(rawHours[day], `${name}, ${day}`);
      if (list.length) hours[day] = list;
    }
    // Services may be named by id or by name (agents use names).
    const does = (Array.isArray(s.services) ? s.services : [])
      .map((x) => {
        const hit = services.find(
          (y) => y.id === x || y.name.toLowerCase() === String(x).trim().toLowerCase(),
        );
        if (!hit) throw new CoreError('invalid', `${name}: unknown service "${String(x)}".`);
        return hit.id;
      })
      .filter((id, i, all) => all.indexOf(id) === i);
    return { id: ids(s.id, name, usedStaff), name, hours, services: does };
  });

  return {
    timezone,
    services,
    staff,
    step: whole(c.step, 'Time step', 5, 120, 15),
    buffer: whole(c.buffer, 'Break after a visit', 0, 120, 0),
    notice: whole(c.notice, 'Minimum notice in minutes', 0, 14 * 1440, 120),
    horizon: whole(c.horizon, 'Days ahead', 1, 180, 60),
    cancelHours: whole(c.cancelHours, 'Cancellation window in hours', 0, 168, 2),
  };
}

/**
 * An agent describes the whole set of services and people by name. Ids are taken over from the
 * current settings so that existing bookings and closed times stay with the right person.
 */
export function withKnownIds(input: unknown, current: SlotConfig | null): unknown {
  if (!current) return input;
  const c = record(input);
  const keep = (list: unknown, known: { id: string; name: string }[]) =>
    Array.isArray(list)
      ? list.map((v) => {
          const item = record(v);
          const name = String(item.name ?? '')
            .trim()
            .toLowerCase();
          const hit = known.find((k) => k.name.toLowerCase() === name);
          return hit ? { ...item, id: hit.id } : item;
        })
      : list;
  return {
    ...current,
    ...c,
    services: c.services === undefined ? current.services : keep(c.services, current.services),
    staff: c.staff === undefined ? current.staff : keep(c.staff, current.staff),
  };
}

/** The settings in words, for a person or an agent to check. */
export function describeSlotConfig(c: SlotConfig): string {
  const names = new Map(c.services.map((s) => [s.id, s.name]));
  return [
    `Time zone: ${c.timezone}`,
    'Services:',
    ...c.services.map((s) => `- ${s.name}, ${s.minutes} min${s.price ? `, ${s.price}` : ''}`),
    'People:',
    ...c.staff.map((p) => {
      const days = WEEKDAYS.filter((d) => p.hours[d]).map((d) => `${d} ${hoursText(p.hours[d])}`);
      const does = p.services.length
        ? ` (only ${p.services.map((id) => names.get(id)).join(', ')})`
        : '';
      return `- ${p.name}${does}: ${days.join('; ') || 'no opening hours yet'}`;
    }),
    `Start times every ${c.step} min, ${c.buffer} min break after a visit, at least ${c.notice} min notice, ${c.horizon} days ahead, changes until ${c.cancelHours} h before.`,
  ].join('\n');
}

export const WEEKDAY_PROPS = Object.fromEntries(
  WEEKDAYS.map((d) => [d, { type: 'string', description: 'Like 09:00-13:00, 14:00-18:00' }]),
);

const attr = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/**
 * The block on a page. The widget script is added by the platform when the page is served; the
 * link inside is what a visitor without scripts gets.
 */
export function bookingSnippet(siteSlug: string, bookingUrl: string): string {
  return `<section style="max-width:40rem;margin:3rem auto;padding:0 1.25rem">
  <h2>Book a visit</h2>
  <div data-eolian-booking="${attr(siteSlug)}"><a href="${attr(bookingUrl)}">Book online</a></div>
</section>`;
}
