/**
 * Sending, within a budget. Email is Slot's scarce resource: one Resend account serves sign-in,
 * forms and bookings, so bookings may only use a fixed share of the day, and one site only a
 * part of that share. Also used by the reminder job in apps/serve, hence no web-only imports.
 */
import { formatWhen, unlinked, type Booking, type Core, type SlotConfig } from '@eolian/core';
import type { Mailer } from '../waitlist/mailer';
import {
  renderOwnerEmail,
  renderVisitorEmail,
  type CustomerKind,
  type OwnerKind,
  type VisitFacts,
} from './emails';

/** Free Resend allows 100 a day for the whole account. */
export const DEFAULT_DAILY_EMAILS = 80;
const DAY = 86_400_000;

export interface NotifyDeps {
  core: Core;
  mailer: Mailer;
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

export const manageUrl = (d: Pick<NotifyDeps, 'origin'>, token: string) =>
  `${d.origin}/book/manage#t=${token}`;
export const bookUrl = (d: Pick<NotifyDeps, 'origin'>, slug: string) => `${d.origin}/book/${slug}`;

/**
 * `fresh` is mail for a booking nobody has confirmed yet, the only kind a stranger can cause at
 * will. It stops at 60% of the budget, so that people who already booked, and the owner, still
 * hear about confirmations, moves and cancellations on a busy (or attacked) day.
 */
export async function takeMailBudget(
  d: NotifyDeps,
  siteId: string,
  fresh = false,
): Promise<boolean> {
  const all = Math.max(1, Math.floor((d.dailyEmails ?? DEFAULT_DAILY_EMAILS) * (fresh ? 0.6 : 1)));
  // The site's share first, so that a site over its share does not use up everyone's budget.
  const share = Math.max(1, Math.floor(all * 0.75));
  return (
    (await d.core.takeQuota(`mail:${siteId}`, share, DAY)) &&
    (await d.core.takeQuota('mail', all, DAY))
  );
}

/** The site's name is free text; in mail to a stranger it must not carry a link. */
const businessName = (name: string): string => unlinked(name, 60) || 'the business';

const facts = (d: NotifyDeps, c: SlotContext, b: Booking): VisitFacts => ({
  business: businessName(c.site.name),
  service: b.serviceName,
  person: b.staffName,
  when: formatWhen(b.start, c.config.timezone),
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
  if (!(await takeMailBudget(d, c.site.id, kind === 'confirm'))) return false;
  const r = await d.mailer.send({
    ...renderVisitorEmail(kind, facts(d, c, b), url),
    to: b.email,
    idempotencyKey: `slot-${kind}-${b.id}-${b.updatedAt}`,
  });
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
  if (!to || !(await takeMailBudget(d, c.site.id))) return;
  const url = `${d.dashOrigin ?? d.origin}/dashboard/extensions/slot/${c.site.id}`;
  const r = await d.mailer.send({
    ...renderOwnerEmail(kind, facts(d, c, b), b, url),
    to,
    replyTo: b.email,
    idempotencyKey: `slot-owner-${kind}-${b.id}-${b.updatedAt}`,
  });
  if (r.status === 'failed') console.error('slot owner email failed', kind, r.reason);
}

/**
 * The day-before reminders. Each is claimed first, so two runs never send it twice. When the
 * day's mail budget is spent, reminders are what gets dropped: confirmations matter more.
 */
export async function sendReminders(
  d: NotifyDeps,
  /** Resend refuses more than 10 requests a second for the whole account. */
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
    if (await mailVisitor(d, { site, config: slot.config }, b, 'reminder', manageUrl(d, token))) {
      sent++;
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
  return { sent, due: due.length };
}
