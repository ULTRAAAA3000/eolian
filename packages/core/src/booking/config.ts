import { factText, isCurrent, isFactId, type CanonDoc, type Fact } from '../canon/doc';
import { CoreError } from '../errors';
import { transliterate } from '../translit';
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
  /**
   * How much fits at once with one person: seats, places, orders. A party of four takes four.
   * 1 is a normal visit.
   */
  capacity: number;
  /** How many of those one booking may take (guests, places). 1: the visitor is not asked. */
  maxPeople: number;
  /** A pre-order: the visitor picks items and then the time. */
  order: boolean;
  /** A Canon price fact that decides `price`. */
  priceFact?: string;
  /** Only for members of the site's closed part: "*" for any member, or one group's id. */
  members?: string;
}

export interface SlotItem {
  id: string;
  name: string;
  /** In `currency`, at most two decimals. Paid on the spot. */
  price: number;
  description: string;
  allergens: string;
  /** A picture among the site's own files, e.g. "images/pizza.jpg"; empty for none. */
  photo: string;
  soldOut: boolean;
  /** A Canon price fact that decides `price`. */
  priceFact?: string;
}

export interface SlotStaff {
  id: string;
  name: string;
  /** Opening hours per weekday as [from, to] minutes after midnight. */
  hours: Partial<Record<Weekday, [number, number][]>>;
  /** Services this person does; empty means all. */
  services: string[];
  /** A Canon hours fact that decides `hours`. */
  hoursFact?: string;
}

export interface SlotConfig {
  timezone: string;
  services: SlotService[];
  staff: SlotStaff[];
  /** What can be pre-ordered, for services with `order`. */
  items: SlotItem[];
  /** ISO code of the items' prices. */
  currency: string;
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

export const SLOT_LIMITS = {
  services: 30,
  staff: 10,
  intervals: 4,
  items: 60,
  capacity: 500,
  maxPeople: 50,
} as const;

/** Settings saved before pre-orders and capacity existed lack these fields. */
export function withDefaults(c: SlotConfig): SlotConfig {
  return {
    ...c,
    items: c.items ?? [],
    currency: c.currency ?? (c.timezone === 'Europe/Prague' ? 'CZK' : 'EUR'),
    services: c.services.map((s) => ({
      ...s,
      capacity: s.capacity ?? 1,
      maxPeople: s.maxPeople ?? 1,
      order: s.order ?? false,
    })),
  };
}

function money(value: unknown, what: string): number {
  const raw = typeof value === 'number' ? String(value) : String(value ?? '').trim();
  const s = raw.replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s))
    throw new CoreError('invalid', `${what} must be a number such as 149 or 149.50.`);
  return Number(s);
}

/** A path that can be the photo of an item: a picture file with a plain name. */
export const isItemPicture = (path: string): boolean =>
  path.length <= 200 &&
  /^[A-Za-z0-9_\-./]+\.(jpe?g|png|webp|avif|gif)$/i.test(path) &&
  !path.split('/').some((part) => part === '' || part.startsWith('.'));

function picture(value: unknown, what: string): string {
  const s = String(value ?? '')
    .trim()
    .replace(/^\/+/, '');
  if (!s) return '';
  if (!isItemPicture(s))
    throw new CoreError('invalid', `${what}: give a picture of the site, like images/a.jpg.`);
  return s;
}

function membersOnly(value: unknown, name: string): { members?: string } {
  if (value === undefined || value === null || value === '') return {};
  if (typeof value !== 'string' || !/^(\*|g[0-9a-f]{12})$/.test(value))
    throw new CoreError('invalid', `Choose who may book "${name}" again.`);
  return { members: value };
}

/** A link to a Canon fact: `{ priceFact: id }`, or nothing. */
const factRef = <K extends 'priceFact' | 'hoursFact'>(key: K, value: unknown) => {
  const id = typeof value === 'string' ? value.trim() : '';
  return (isFactId(id) ? { [key]: id } : {}) as { [P in K]?: string };
};

const yes = (v: unknown) => v === true || v === 'true' || v === 'on' || v === 1;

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

/** For a name with no Latin or Cyrillic letters: always the same id for the same name. */
function nameHash(name: string): string {
  let h = 0x811c9dc5;
  for (const ch of name) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return h.toString(36);
}

/**
 * Ids for a list. Given ids are kept, whatever the order of the rows, because bookings and open
 * pages point at them. New ones come from the name, so a removed entry's id is not handed to a
 * different one.
 */
function idsFor(rows: { id: unknown; name: string }[]): string[] {
  const used = new Set<string>();
  const given = rows.map(({ id }) => {
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(id) || used.has(id)) return '';
    used.add(id);
    return id;
  });
  return rows.map(({ name }, i) => {
    if (given[i]) return given[i];
    const base = transliterate(name).slice(0, 28).replace(/-+$/, '') || `x-${nameHash(name)}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  });
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

function sizes(s: Record<string, unknown>, name: string) {
  const capacity = whole(s.capacity, `Capacity of "${name}"`, 1, SLOT_LIMITS.capacity, 1);
  const maxPeople = whole(s.maxPeople, `Most people for "${name}"`, 1, SLOT_LIMITS.maxPeople, 1);
  if (maxPeople > capacity)
    throw new CoreError('invalid', `"${name}": one booking cannot take more than the capacity.`);
  return { capacity, maxPeople };
}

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

  const step = whole(c.step, 'Time step', 5, 120, 15);
  /** The rows with a checked name and an id. */
  const named = (raw: unknown[], what: string) => {
    const rows = raw.map((v) => {
      const row = record(v);
      return { row, id: row.id, name: plainLabel(row.name, what, 60) };
    });
    const ids = idsFor(rows);
    return rows.map(({ row, name }, i) => ({ row, name, id: ids[i]! }));
  };

  const services = named(rawServices, 'Service name').map(({ row: s, name, id }): SlotService => {
    const order = yes(s.order);
    return {
      id,
      name,
      // An order as long as the step leaves the next start time its full capacity.
      minutes: whole(s.minutes, `Length of "${name}" in minutes`, 5, 480, order ? step : 30),
      price: plainLabel(s.price, 'Price', 30, true),
      ...sizes(s, name),
      order,
      ...factRef('priceFact', s.priceFact),
      ...membersOnly(s.members, name),
    };
  });

  const rawItems = Array.isArray(c.items) ? c.items : [];
  if (rawItems.length > SLOT_LIMITS.items)
    throw new CoreError('invalid', `At most ${SLOT_LIMITS.items} items.`);
  const items = named(rawItems, 'Item name').map(({ row: it, name, id }): SlotItem => {
    return {
      id,
      name,
      price: money(it.price, `Price of "${name}"`),
      description: plainLabel(it.description, `Description of "${name}"`, 200, true),
      allergens: plainLabel(it.allergens, `Allergens of "${name}"`, 100, true),
      photo: picture(it.photo, `Photo of "${name}"`),
      soldOut: yes(it.soldOut),
      ...factRef('priceFact', it.priceFact),
    };
  });
  if (services.some((s) => s.order) && !items.length)
    throw new CoreError('invalid', 'Add at least one item that can be ordered.');
  const currency = String(c.currency || (timezone === 'Europe/Prague' ? 'CZK' : 'EUR'))
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency))
    throw new CoreError('invalid', 'Write the currency as a code such as CZK or EUR.');

  const staff = named(rawStaff, 'Name').map(({ row: s, name, id }): SlotStaff => {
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
    return { id, name, hours, services: does, ...factRef('hoursFact', s.hoursFact) };
  });

  return {
    timezone,
    services,
    staff,
    items,
    currency,
    step,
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
  const keep = (list: unknown, known: { id: string; name: string }[], fill = false) =>
    Array.isArray(list)
      ? list.map((v) => {
          const item = record(v);
          const name = String(item.name ?? '')
            .trim()
            .toLowerCase();
          const hit = known.find((k) => k.name.toLowerCase() === name);
          return hit ? { ...(fill ? hit : {}), ...item, id: hit.id } : item;
        })
      : list;
  return {
    ...current,
    ...c,
    // A service described again without its sizes keeps them.
    services:
      c.services === undefined ? current.services : keep(c.services, current.services, true),
    items: c.items === undefined ? current.items : keep(c.items, current.items, true),
    staff: c.staff === undefined ? current.staff : keepHoursLink(keep(c.staff, current.staff)),
  };

  /** A person described again without hours of their own keeps following the fact. */
  function keepHoursLink(list: unknown): unknown {
    if (!Array.isArray(list)) return list;
    return list.map((v) => {
      const p = record(v);
      const linked = current!.staff.find((k) => k.id === p.id)?.hoursFact;
      return linked && p.hours === undefined && p.hoursFact === undefined
        ? { ...p, hoursFact: linked }
        : p;
    });
  }
}

/**
 * People whose kinds of booking get in each other's way: one take-away order would close every
 * table at that time. Fine for a barber, almost never meant for a kitchen and a dining room.
 */
export function clashingStaff(c: SlotConfig): string[] {
  return c.staff
    .filter((p) => {
      const does = c.services.filter((s) => !p.services.length || p.services.includes(s.id));
      return does.length > 1 && does.some((s) => s.order || s.capacity > 1);
    })
    .map((p) => p.name);
}

/**
 * The settings as they apply today: a linked price or opening hours come from the fact, a
 * removed one from its last value. A fact that is over, or in another currency, leaves what was
 * saved.
 */
export function withFacts(c: SlotConfig, doc: CanonDoc, now: number): SlotConfig {
  const known = [...doc.facts, ...(doc.removed ?? []).map((r) => r.fact)];
  const fact = (id: string | undefined, type: Fact['type']) =>
    id
      ? known.find((f) => f.id === id && f.type === type && isCurrent(f, doc.timezone, now))
      : undefined;
  return {
    ...c,
    services: c.services.map((s) => {
      const f = fact(s.priceFact, 'price');
      return f ? { ...s, price: factText(f) } : s;
    }),
    items: c.items.map((i) => {
      const f = fact(i.priceFact, 'price');
      return f && f.currency === c.currency ? { ...i, price: Number(f.value) } : i;
    }),
    staff: c.staff.map((p) => {
      const f = fact(p.hoursFact, 'hours');
      return f ? { ...p, hours: f.hours! } : p;
    }),
  };
}

/** The settings in words, for a person or an agent to check. */
export function describeSlotConfig(c: SlotConfig): string {
  const names = new Map(c.services.map((s) => [s.id, s.name]));
  return [
    `Time zone: ${c.timezone}`,
    'Services:',
    ...c.services.map((s) =>
      [
        `- ${s.name}, ${s.minutes} min`,
        s.price,
        s.order ? 'pre-order of items' : '',
        s.capacity > 1 ? `${s.capacity} at once` : '',
        s.maxPeople > 1 ? `up to ${s.maxPeople} per booking` : '',
        s.members ? 'members only' : '',
      ]
        .filter(Boolean)
        .join(', '),
    ),
    ...(c.items.length ? [`Items (prices in ${c.currency}):`] : []),
    ...c.items.map((i) =>
      [
        `- ${i.name}, ${i.price}`,
        i.description,
        i.allergens ? `allergens: ${i.allergens}` : '',
        i.photo ? `photo ${i.photo}` : '',
        i.soldOut ? 'SOLD OUT' : '',
      ]
        .filter(Boolean)
        .join(', '),
    ),
    'People:',
    ...c.staff.map((p) => {
      const days = WEEKDAYS.filter((d) => p.hours[d]).map((d) => `${d} ${hoursText(p.hours[d])}`);
      const does = p.services.length
        ? ` (only ${p.services.map((id) => names.get(id)).join(', ')})`
        : '';
      return `- ${p.name}${does}: ${days.join('; ') || 'no opening hours yet'}`;
    }),
    `Start times every ${c.step} min, ${c.buffer} min break after a visit, at least ${c.notice} min notice, ${c.horizon} days ahead, changes until ${c.cancelHours} h before.`,
    ...clashingStaff(c).map(
      (name) =>
        `Warning: a booking of one service with ${name} blocks that time for the other services of ${name}. If they can run side by side, give each its own person (such as "Kitchen" and "Hall") and list its services.`,
    ),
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
export function bookingSnippet(
  siteSlug: string,
  bookingUrl: string,
  title = 'Book a visit',
  link = 'Book online',
): string {
  return `<section style="max-width:40rem;margin:3rem auto;padding:0 1.25rem">
  <h2>${attr(title)}</h2>
  <div data-eolian-booking="${attr(siteSlug)}"><a href="${attr(bookingUrl)}">${attr(link)}</a></div>
</section>`;
}
