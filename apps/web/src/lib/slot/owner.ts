/** What the owner's dashboard does with Slot. Every caller has checked the session and the site. */
import {
  bookingSnippet,
  CoreError,
  isOnline,
  SLOT_LIMITS,
  WEEKDAYS,
  zonedToUtc,
  type Core,
  type Site,
  type SlotConfig,
} from '@eolian/core';
import { pickLang, siteLang } from './lang';
import { bookUrl, mailVisitor, type NotifyDeps } from './notify';

export const WIDGET_PATH = '/slot/widget.js';

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

/** A service removed in the same save is dropped, but nobody silently ends up doing everything. */
function servicesOf(form: FormData, i: number): string[] {
  const kept = Array.from(
    { length: SLOT_LIMITS.services },
    (_, j) => text(form, `service-${j}-name`) && text(form, `service-${j}-id`),
  );
  const ticked = form.getAll(`staff-${i}-does`).map(String);
  const left = ticked.filter((id) => kept.includes(id));
  if (ticked.length && !left.length)
    throw new CoreError(
      'invalid',
      `${text(form, `staff-${i}-name`)} only did services you removed. Tick what they do now, or untick all if they do everything.`,
    );
  return left;
}

/** The settings form: numbered rows, empty rows are ignored, a cleared name removes the row. */
export function configFromForm(form: FormData): unknown {
  const rows = <T>(max: number, read: (i: number) => T | null): T[] =>
    Array.from({ length: max }, (_, i) => read(i)).filter((x): x is T => x !== null);
  return {
    timezone: text(form, 'timezone'),
    step: text(form, 'step'),
    buffer: text(form, 'buffer'),
    notice: Math.round(Number(text(form, 'noticeHours') || 0) * 60),
    horizon: text(form, 'horizon'),
    cancelHours: text(form, 'cancelHours'),
    services: rows(SLOT_LIMITS.services, (i) =>
      text(form, `service-${i}-name`)
        ? {
            id: text(form, `service-${i}-id`),
            name: text(form, `service-${i}-name`),
            minutes: text(form, `service-${i}-minutes`),
            price: text(form, `service-${i}-price`),
            priceFact: text(form, `service-${i}-priceFact`),
            capacity: text(form, `service-${i}-capacity`),
            maxPeople: text(form, `service-${i}-maxPeople`),
            order: form.has(`service-${i}-order`),
            members: text(form, `service-${i}-members`),
          }
        : null,
    ),
    currency: text(form, 'currency'),
    items: rows(SLOT_LIMITS.items, (i) =>
      text(form, `item-${i}-name`)
        ? {
            id: text(form, `item-${i}-id`),
            name: text(form, `item-${i}-name`),
            price: text(form, `item-${i}-price`),
            priceFact: text(form, `item-${i}-priceFact`),
            description: text(form, `item-${i}-description`),
            allergens: text(form, `item-${i}-allergens`),
            photo: text(form, `item-${i}-photo`),
            soldOut: form.has(`item-${i}-soldOut`),
          }
        : null,
    ),
    staff: rows(SLOT_LIMITS.staff, (i) =>
      text(form, `staff-${i}-name`)
        ? {
            id: text(form, `staff-${i}-id`),
            name: text(form, `staff-${i}-name`),
            hours: Object.fromEntries(WEEKDAYS.map((d) => [d, text(form, `staff-${i}-${d}`)])),
            services: servicesOf(form, i),
            hoursFact: text(form, `staff-${i}-hoursFact`),
          }
        : null,
    ),
  };
}

/** A sensible start, so the first save is mostly typing names. */
export const STARTER: SlotConfig = {
  timezone: 'Europe/Prague',
  services: [],
  staff: [],
  items: [],
  currency: 'CZK',
  step: 15,
  buffer: 0,
  notice: 120,
  horizon: 60,
  cancelHours: 2,
};

export async function switchBooking(
  core: Core,
  origin: string,
  site: Site,
  on: boolean,
): Promise<void> {
  if (on) {
    const slot = await core.getSlot(site.id);
    if (!slot) throw new CoreError('blocked', 'Save your services and hours first.');
    if (!isOnline(site)) throw new CoreError('blocked', 'Publish the site first.');
    if (!slot.config.staff.some((p) => Object.keys(p.hours).length))
      throw new CoreError('blocked', 'Add opening hours for at least one person first.');
    await core.setHeadScript(site.id, 'slot', `${origin}${WIDGET_PATH}`);
    await core.setSlotEnabled(site.id, true);
  } else {
    await core.setSlotEnabled(site.id, false);
    await core.removeHeadScript(site.id, 'slot');
  }
}

/** [heading, link] for a page that takes bookings, and for one that only takes orders. */
const BLOCK_WORDS = {
  en: [
    ['Book a visit', 'Book online'],
    ['Order ahead', 'Order online'],
  ],
  cs: [
    ['Rezervace', 'Rezervovat online'],
    ['Objednávka předem', 'Objednat online'],
  ],
  ru: [
    ['Запись', 'Записаться онлайн'],
    ['Предзаказ', 'Заказать онлайн'],
  ],
} as const;

/** Puts the booking block at the end of a page, above its footer, as a draft. */
export async function addBlock(
  core: Core,
  origin: string,
  site: Site,
  path: string,
): Promise<void> {
  if (!/\.html?$/i.test(path)) throw new CoreError('invalid', 'Pick a page.');
  const html = new TextDecoder().decode(await core.readFile(site.id, path, 'draft'));
  if (html.includes('data-eolian-booking'))
    throw new CoreError('conflict', 'That page already has the booking block.');
  // The heading and the no-script link are part of the site, so they follow its language.
  const config = (await core.getSlot(site.id))?.config;
  const orders = !!config?.services.length && config.services.every((s) => s.order);
  const [title, link] = BLOCK_WORDS[pickLang(await siteLang(core, site.id))][orders ? 1 : 0];
  const block = `${bookingSnippet(site.slug, bookUrl({ origin }, site.slug), title, link)}\n`;
  const at = [/<footer[\s>]/gi, /<\/main>/gi, /<\/body>/gi]
    .map((re) => [...html.matchAll(re)].at(-1)?.index)
    .find((i) => i !== undefined);
  const next = at === undefined ? html + block : html.slice(0, at) + block + html.slice(at);
  await core.writeDraft(site.id, [{ path, content: new TextEncoder().encode(next) }]);
}

export async function cancelByOwner(
  d: NotifyDeps,
  site: Site,
  config: SlotConfig,
  id: string,
): Promise<'told' | 'not told' | 'nothing'> {
  const booking = await d.core.getBooking(site.id, id);
  if (!booking || !(await d.core.cancelBooking(site.id, id))) return 'nothing';
  if (booking.status !== 'confirmed' || booking.start < Date.now()) return 'nothing';
  const sent = await mailVisitor(d, { site, config }, booking, 'cancelled', bookUrl(d, site.slug));
  return sent ? 'told' : 'not told';
}

/** Deletes a visitor's details. An upcoming visit is cancelled first, so that nobody comes for nothing. */
export async function eraseByOwner(
  d: NotifyDeps,
  site: Site,
  config: SlotConfig,
  id: string,
): Promise<'told' | 'not told' | 'nothing'> {
  const r = await cancelByOwner(d, site, config, id);
  await d.core.deleteBooking(site.id, id);
  return r;
}

/** "2027-03-05T13:00" from a datetime-local field, in the business's zone. */
export function fromLocalInput(value: string, timezone: string): number {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value);
  const at = m ? zonedToUtc(m[1]!, Number(m[2]) * 60 + Number(m[3]), timezone) : null;
  if (at === null) throw new CoreError('invalid', 'Pick a date and time.');
  return at;
}

/** Turning the extension off stops booking everywhere; settings and bookings are kept. */
export async function switchOffEverywhere(core: Core, accountId: string): Promise<void> {
  for (const s of await core.listSitesForAccount(accountId)) {
    await core.setSlotEnabled(s.id, false);
    await core.removeHeadScript(s.id, 'slot');
  }
}
