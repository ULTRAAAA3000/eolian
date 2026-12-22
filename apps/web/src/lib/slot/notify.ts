/**
 * Sending, within a budget. Every email costs money or a share of a free plan, and a stranger can
 * ask for some, so bookings get a fixed number a day and one site only a part of that number.
 * Also used by the reminder job in apps/serve, hence no web-only imports.
 */
import {
  formatMoney,
  formatWhen,
  unlinked,
  type Booking,
  type Core,
  type SlotConfig,
} from '@eolian/core';
import type { MailMessage, Mailer, SendResult } from '../waitlist/mailer';
import {
  renderOwnerEmail,
  renderVisitorEmail,
  type CustomerKind,
  type OwnerKind,
  type VisitFacts,
} from './emails';
import { pickLang, siteLang, type Lang } from './lang';
import { RESEND_DAILY_EMAILS } from './transport';

const DAY = 86_400_000;

export interface NotifyDeps {
  core: Core;
  mailer: Mailer;
  backup?: Mailer;
  /** Public origin of the main site. */
  origin: string;
  dashOrigin?: string;
  /** All booking emails per day. */
  dailyEmails?: number;
}

export interface SlotContext {
  site: { id: string; name: string; slug: string };
  config: SlotConfig;
}

export const manageUrl = (d: Pick<NotifyDeps, 'origin'>, token: string, lang = '') =>
  `${d.origin}/book/manage${lang && lang !== 'en' ? `?l=${lang}` : ''}#t=${token}`;
export const bookUrl = (d: Pick<NotifyDeps, 'origin'>, slug: string) => `${d.origin}/book/${slug}`;

/**
 * `fresh` is mail for a booking nobody has confirmed yet, the only kind a stranger can cause at
 * will. It stops at 60% of the budget, so that people who already booked, and the owner, still
 * hear about confirmations, moves and cancellations on a busy (or attacked) day.
 */
async function takeShare(
  d: NotifyDeps,
  key: string,
  total: number,
  siteId: string,
  fresh: boolean,
): Promise<boolean> {
  const all = Math.max(1, Math.floor(total * (fresh ? 0.6 : 1)));
  // The site's share first, so that a site over its share does not use up everyone's budget.
  const share = Math.max(1, Math.floor(all * 0.75));
  return (
    (await d.core.takeQuota(`${key}:${siteId}`, share, DAY)) &&
    (await d.core.takeQuota(key, all, DAY))
  );
}

export const takeMailBudget = (d: NotifyDeps, siteId: string, fresh = false): Promise<boolean> =>
  takeShare(d, 'mail', d.dailyEmails ?? RESEND_DAILY_EMAILS, siteId, fresh);

/** The first provider, then the backup. Null when the budget is spent. */
export async function deliver(
  d: NotifyDeps,
  siteId: string,
  message: MailMessage,
  fresh = false,
): Promise<SendResult | null> {
  if (!(await takeMailBudget(d, siteId, fresh))) return null;
  const first = await d.mailer.send(message);
  if (first.status !== 'failed' || first.final || !d.backup) return first;
  console.error('slot email: using the backup provider', first.reason);
  // Counted apart: the backup's free plan also carries sign-in and form mail.
  if (!(await takeShare(d, 'mail-backup', RESEND_DAILY_EMAILS, siteId, fresh))) return first;
  return d.backup.send(message);
}

/** The site's name is free text; in mail to a stranger it must not carry a link. */
const businessName = (name: string): string => unlinked(name, 60) || 'the business';

/** Who serves is worth naming for a visit to a person, not for a table or a pre-order. */
export function personOf(c: SlotConfig, b: Booking): string {
  const service = c.services.find((s) => s.id === b.serviceId);
  return service && (service.order || service.capacity > 1) ? '' : b.staffName;
}

const facts = (d: NotifyDeps, c: SlotContext, b: Booking, lang: Lang): VisitFacts => ({
  business: businessName(c.site.name),
  service: b.serviceName,
  person: personOf(c.config, b),
  when: formatWhen(b.start, c.config.timezone, lang),
  people: b.units,
  order: b.items.map((i) => `${i.qty}× ${i.name}`),
  total: b.items.length ? formatMoney(b.total, b.currency, lang) : '',
  siteUrl: d.origin,
});

/** True when the mail provider took it. */
export async function mailVisitor(
  d: NotifyDeps,
  c: SlotContext,
  b: Booking,
  kind: CustomerKind,
  url: string,
): Promise<boolean> {
  const lang = pickLang(b.lang);
  const r = await deliver(
    d,
    c.site.id,
    {
      ...renderVisitorEmail(kind, facts(d, c, b, lang), url, lang),
      to: b.email,
      idempotencyKey: `slot-${kind}-${b.id}-${b.updatedAt}`,
    },
    kind === 'confirm',
  );
  if (!r) return false;
  if (r.status === 'failed') console.error('slot email failed', kind, r.reason);
  return r.status === 'sent';
}

/** Best effort: the booking stands whether or not the owner's copy arrives. */
export async function mailOwner(
  d: NotifyDeps,
  c: SlotContext,
  b: Booking,
  kind: OwnerKind,
): Promise<void> {
  const to = await d.core.ownerEmail(c.site.id);
  if (!to) return;
  const url = `${d.dashOrigin ?? d.origin}/dashboard/extensions/slot/${c.site.id}`;
  const lang = pickLang(await siteLang(d.core, c.site.id));
  const r = await deliver(d, c.site.id, {
    ...renderOwnerEmail(kind, facts(d, c, b, lang), b, url, lang),
    to,
    replyTo: b.email,
    idempotencyKey: `slot-owner-${kind}-${b.id}-${b.updatedAt}`,
  });
  if (r?.status === 'failed') console.error('slot owner email failed', kind, r.reason);
}

/**
 * The day-before reminders. Each is claimed first, so two runs never send it twice. When the
 * day's mail budget is spent, reminders are what gets dropped: confirmations matter more.
 */
export async function sendReminders(
  d: NotifyDeps,
  /** Resend refuses more than 10 requests a second; Cloudflare publishes no figure. */
  pauseMs = 250,
): Promise<{ sent: number; due: number }> {
  const due = await d.core.dueReminders();
  let sent = 0;
  for (const b of due) {
    const site = await d.core.getSite(b.siteId).catch(() => null);
    const slot = await d.core.getSlot(b.siteId);
    // Claimed before anything is skipped, or skipped visits would fill every later batch.
    const token = await d.core.claimReminder(b.id);
    if (!token || !site || !slot || site.status === 'suspended') continue;
    if (
      await mailVisitor(
        d,
        { site, config: slot.config },
        b,
        'reminder',
        manageUrl(d, token, b.lang),
      )
    ) {
      sent++;
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
  return { sent, due: due.length };
}
