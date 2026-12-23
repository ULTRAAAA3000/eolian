/**
 * The public booking API, used by the widget on published sites (another origin) and by the
 * pages under /book. No cookies are read, so CORS is open. Abuse is bounded by the honeypot,
 * per-visitor and per-address quotas in D1, the hold-until-confirmed rule and the mail budget.
 */
import {
  CoreError,
  isOnline,
  formatMoney,
  formatWhen,
  localDate,
  SLOT_CAPS,
  type Booking,
  type Site,
  type SlotConfig,
  type SlotSite,
} from '@eolian/core';
import { clientKey } from '../doctor/rate-limit';
import { pickLang, problemText, siteLang, type Lang } from './lang';
import {
  bookUrl,
  mailOwner,
  mailVisitor,
  manageUrl,
  personOf,
  type NotifyDeps,
  type SlotContext,
} from './notify';

export interface SlotDeps extends NotifyDeps {
  /** False when no mail key is set: without email nothing can be confirmed. */
  mailEnabled: boolean;
  now?: () => number;
  /** Where a site's own files are served, ending in "/"; used for pictures of items. */
  filesBase?: (slug: string) => string;
  /** Reads the owner's calendar again before free times are shown. */
  refreshBusy?: (site: Site) => Promise<void>;
}

const MAX_BODY = 8_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const HOLDS_PER_VISITOR_HOUR = 6;
const HOLDS_PER_VISITOR_DAY = 15;
/** Confirmation emails one address can be sent per day, across all sites. */
const CONFIRMS_PER_ADDRESS_DAY = 4;
const ACTIONS_PER_VISITOR_HOUR = 40;
/** Each move mails the visitor. */
const MOVES_PER_BOOKING_DAY = 4;

/** One mailbox has many spellings ("ann+1@", and dots at Gmail); a quota must see just one. */
function mailbox(email: string): string {
  const [local = '', domain = ''] = email.toLowerCase().split('@');
  const base = local.split('+')[0]!;
  return /^(gmail|googlemail)\.com$/.test(domain)
    ? `${base.replaceAll('.', '')}@gmail.com`
    : `${base}@${domain}`;
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      ...CORS,
    },
  });
const problem = (status: number, message: string, lang: Lang = 'en') =>
  json(status, { ok: false, message: problemText(message, lang) });

const STATUS = { invalid: 400, not_found: 404, conflict: 409, limit: 429, blocked: 403 } as const;

async function hashed(value: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(d).slice(0, 12), (x) => x.toString(16).padStart(2, '0')).join(
    '',
  );
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  // JSON only: it cannot be sent from another site's plain HTML form.
  if (!/^application\/json/i.test(request.headers.get('content-type') ?? '')) return null;
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** A site that may take new bookings right now: claimed, live, installed and switched on. */
export async function openSlot(
  d: Pick<SlotDeps, 'core' | 'now'>,
  site: Site | null,
): Promise<SlotSite | null> {
  const now = (d.now ?? Date.now)();
  if (
    !site ||
    site.status !== 'claimed' ||
    !site.accountId ||
    !isOnline(site) ||
    (site.expiresAt !== null && site.expiresAt <= now)
  )
    return null;
  const slot = await d.core.getSlot(site.id);
  if (!slot?.enabled) return null;
  const installed = (await d.core.listExtensionConnections(site.accountId)).some(
    (c) => c.extensionId === 'slot',
  );
  return installed ? slot : null;
}

const publicConfig = (c: SlotConfig, files: string) => ({
  timezone: c.timezone,
  horizon: c.horizon,
  currency: c.currency,
  services: c.services.map(({ id, name, minutes, price, maxPeople, order, members }) => ({
    members: !!members,
    id,
    name,
    minutes,
    price,
    maxPeople,
    order,
  })),
  items: c.services.some((s) => s.order)
    ? c.items.map(({ id, name, price, description, allergens, photo, soldOut }) => ({
        id,
        name,
        price,
        description,
        allergens,
        photo: photo && files ? files + photo : '',
        soldOut,
      }))
    : [],
  // Opening hours, capacity and who is busy stay private; only free times are shown.
  staff: c.staff.map(({ id, name, services }) => ({ id, name, services })),
});

const CLOSED = 'Online booking is not available here right now.';

async function times(
  d: SlotDeps,
  c: SlotContext,
  q: { service: string; staff?: string; from?: string; ignore?: string; units?: number },
) {
  const days = await d.core.freeTimes(c.site.id, c.config, {
    serviceId: q.service,
    staffId: q.staff || undefined,
    from: q.from || localDate((d.now ?? Date.now)(), c.config.timezone),
    days: SLOT_CAPS.daysPerRequest,
    ignore: q.ignore,
    units: q.units,
  });
  return Object.fromEntries(
    Object.entries(days).map(([date, list]) => [date, list.map((t) => t.start)]),
  );
}

/** The signed-in member behind a one-time ticket of the site's closed part, if allowed. */
async function memberWith(d: SlotDeps, site: SlotContext['site'], only: string, ticket: unknown) {
  const proof = await d.core.circle.takeToken(site.id, ['ticket'], ticket);
  const member = proof && (await d.core.circle.memberByEmail(site.id, proof.email));
  if (!member || (member.until !== null && member.until <= (d.now ?? Date.now)())) return null;
  return only === '*' || member.groups.includes(only) ? member : null;
}

async function book(
  d: SlotDeps,
  c: SlotContext,
  body: Record<string, unknown>,
  visitorKey: string,
  lang: Lang,
): Promise<Response> {
  // Honeypot: pretend it worked, so that bots do not adapt.
  if (typeof body._gotcha === 'string' && body._gotcha.trim() !== '')
    return json(200, { ok: true });
  if (!d.mailEnabled) return problem(503, CLOSED, lang);

  const visitor = await hashed(visitorKey);
  if (
    !(await d.core.takeQuota(`ip:${visitor}`, HOLDS_PER_VISITOR_HOUR, HOUR)) ||
    !(await d.core.takeQuota(`ipd:${visitor}`, HOLDS_PER_VISITOR_DAY, DAY))
  )
    return problem(429, 'Too many requests. Please try again later.', lang);

  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  let email = str(body.email);
  const only = c.config.services.find((s) => s.id === str(body.service))?.members;
  if (only) {
    const member = await memberWith(d, c.site, only, body.ticket);
    if (!member) return problem(403, 'This is for members. Sign in on the site first.', lang);
    // The booking belongs to the address that was proved, whatever was typed.
    email = member.email;
  }
  const { booking, token } = await d.core.holdBooking(c.site.id, c.config, {
    serviceId: str(body.service),
    staffId: str(body.staff) || undefined,
    start: Number(body.start),
    name: str(body.name),
    email,
    phone: str(body.phone),
    note: str(body.note),
    units: body.units === undefined ? 1 : Number(body.units),
    order: body.order,
    lang,
  });
  const address = await hashed(mailbox(booking.email));
  const sent =
    (await d.core.takeQuota(`to:${address}`, CONFIRMS_PER_ADDRESS_DAY, DAY)) &&
    (await mailVisitor(d, c, booking, 'confirm', manageUrl(d, token, lang)));
  if (!sent) {
    // Nobody could ever confirm it, so free the time at once.
    await d.core.deleteBooking(c.site.id, booking.id);
    return problem(
      503,
      'The confirmation email could not be sent. Please try later or contact the business directly.',
      lang,
    );
  }
  return json(200, { ok: true });
}

const shown = (b: Booking, c: SlotContext, open: boolean, now: number, lang: Lang) => ({
  /** Names the calendar entry, so that a moved visit replaces the old one. */
  uid: b.id,
  revision: Math.floor(b.updatedAt / 1000),
  business: c.site.name,
  service: b.serviceName,
  serviceId: b.serviceId,
  person: personOf(c.config, b),
  people: b.units,
  order: b.items.map((i) => `${i.qty}× ${i.name}`),
  total: b.items.length ? formatMoney(b.total, b.currency, lang) : '',
  lang,
  start: b.start,
  end: b.end,
  when: formatWhen(b.start, c.config.timezone, lang),
  timezone: c.config.timezone,
  status: b.status === 'pending' && b.holdUntil <= now ? 'expired' : b.status,
  canChange: b.status !== 'cancelled' && now < b.start - c.config.cancelHours * HOUR,
  canMove: open,
  horizon: c.config.horizon,
  cancelHours: c.config.cancelHours,
});

/** POST /api/slot/manage: everything a visitor can do with the link from their email. */
export async function handleManage(request: Request, d: SlotDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return problem(405, 'Method not allowed.');
  const body = await readBody(request);
  if (!body) return problem(400, 'The request could not be read.');
  const now = (d.now ?? Date.now)();
  const visitor = await hashed(clientKey(request));
  if (!(await d.core.takeQuota(`act:${visitor}`, ACTIONS_PER_VISITOR_HOUR, HOUR)))
    return problem(429, 'Too many requests. Please try again later.');

  let mailed = true;
  let booking = await d.core.bookingByToken(typeof body.token === 'string' ? body.token : '');
  const slot = booking ? await d.core.getSlot(booking.siteId) : null;
  const site = booking ? await d.core.getSite(booking.siteId).catch(() => null) : null;
  const lang = pickLang(booking?.lang, body.lang);
  if (!booking || !slot || !site) return problem(404, 'This link is not valid any more.', lang);
  const c: SlotContext = { site, config: slot.config };
  const open = !!(await openSlot(d, site));
  const token = body.token as string;
  const tooLate = () => now >= booking!.start - slot.config.cancelHours * HOUR;

  try {
    switch (body.action) {
      case 'view':
        break;
      case 'confirm': {
        if (!open) return problem(403, CLOSED, lang);
        if (await d.core.confirmBooking(booking)) {
          booking = (await d.core.getBooking(site.id, booking.id))!;
          // The owner first: the visitor already has a link, the owner knows nothing yet.
          await mailOwner(d, c, booking, 'booked');
          mailed = await mailVisitor(d, c, booking, 'booked', manageUrl(d, token, booking.lang));
        } else booking = (await d.core.getBooking(site.id, booking.id))!;
        break;
      }
      case 'cancel': {
        const wasConfirmed = booking.status === 'confirmed';
        if (wasConfirmed && tooLate())
          return problem(
            403,
            'It is too late to cancel online. Please contact the business.',
            lang,
          );
        if (await d.core.cancelBooking(site.id, booking.id)) {
          booking = (await d.core.getBooking(site.id, booking.id))!;
          // A request that was never confirmed concerns nobody else.
          if (wasConfirmed) {
            await mailVisitor(d, c, booking, 'cancelled', bookUrl(d, site.slug));
            await mailOwner(d, c, booking, 'cancelled');
          }
        }
        break;
      }
      case 'times': {
        if (!open) return problem(403, CLOSED, lang);
        return json(200, {
          ok: true,
          timezone: slot.config.timezone,
          days: await times(d, c, {
            service: booking.serviceId,
            from: typeof body.from === 'string' ? body.from : undefined,
            ignore: booking.id,
            units: booking.units,
          }),
        });
      }
      case 'move': {
        if (!open) return problem(403, CLOSED, lang);
        if (tooLate())
          return problem(
            403,
            'It is too late to move this online. Please contact the business.',
            lang,
          );
        if (!(await d.core.takeQuota(`mv:${booking.id}`, MOVES_PER_BOOKING_DAY, DAY)))
          return problem(
            429,
            'This booking was moved too often today. Contact the business.',
            lang,
          );
        booking = await d.core.moveBooking(booking, slot.config, Number(body.start));
        mailed = await mailVisitor(d, c, booking, 'moved', manageUrl(d, token, booking.lang));
        break;
      }
      default:
        return problem(400, 'Unknown action.');
    }
  } catch (e) {
    if (e instanceof CoreError) return problem(STATUS[e.code] ?? 400, e.message, lang);
    throw e;
  }
  return json(200, { ok: true, mailed, booking: shown(booking, c, open, now, lang) });
}

/** GET /api/slot/<site>, GET /api/slot/<site>/times, POST /api/slot/<site>/book */
export async function handleSlot(
  request: Request,
  slug: string,
  op: string,
  d: SlotDeps,
): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  const asked = url.searchParams.get('lang');
  const site = /^[a-z0-9-]{1,80}$/.test(slug) ? await d.core.getSiteBySlug(slug) : null;
  const slot = await openSlot(d, site);
  if (!site || !slot) return problem(404, CLOSED, pickLang(asked));
  const c: SlotContext = { site, config: slot.config };
  let lang = pickLang(asked);
  try {
    if (op === '' && request.method === 'GET') {
      lang = pickLang(asked, await siteLang(d.core, site.id));
      await d.core.noteExternalSeen(site, request.headers.get('origin'));
      return json(200, {
        ok: true,
        lang,
        business: site.name,
        available: d.mailEnabled,
        ...publicConfig(slot.config, site.externalUrl ? '' : (d.filesBase?.(site.slug) ?? '')),
      });
    }
    if (op === 'times' && request.method === 'GET') {
      // A calendar that does not answer never stops booking; the last known times stand.
      await d.refreshBusy?.(site).catch(() => undefined);
      const service = slot.config.services.find((s) => s.id === url.searchParams.get('service'));
      const units = Number(url.searchParams.get('units') ?? 1);
      // More than one booking may take would only reveal how much is left.
      if (service && !(Number.isInteger(units) && units >= 1 && units <= service.maxPeople))
        return problem(400, 'Choose how many people are coming.', lang);
      return json(200, {
        ok: true,
        days: await times(d, c, {
          service: url.searchParams.get('service') ?? '',
          staff: url.searchParams.get('staff') ?? '',
          from: url.searchParams.get('from') ?? '',
          units,
        }),
      });
    }
    if (op === 'book' && request.method === 'POST') {
      const body = await readBody(request);
      if (!body) return problem(400, 'The request could not be read.', lang);
      lang = pickLang(body.lang, await siteLang(d.core, site.id));
      return await book(d, c, body, clientKey(request), lang);
    }
    return problem(404, 'Not found.', lang);
  } catch (e) {
    if (e instanceof CoreError) return problem(STATUS[e.code] ?? 400, e.message, lang);
    throw e;
  }
}
