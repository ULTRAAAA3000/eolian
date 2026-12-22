/** Sending, within budgets, over the same providers as booking mail. Used by both Workers. */
import { unlinked, type Core } from '@eolian/core';
import type { MailMessage, Mailer, SendResult } from '../waitlist/mailer';

const DAY = 86_400_000;
/** All sites together, per day. Each one gets at most a third. */
export const CIRCLE_DAILY_EMAILS = 200;

export interface CircleMail {
  mailer: Mailer;
  backup?: Mailer;
}

/** The site's name is free text; in mail it must not carry a link. */
export const siteName = (name: string): string => unlinked(name, 60) || 'the site';

export async function sendWithin(
  core: Core,
  mail: CircleMail,
  siteId: string,
  message: MailMessage,
): Promise<SendResult | null> {
  if (
    !(await core.takeQuota(`cmail:${siteId}`, Math.ceil(CIRCLE_DAILY_EMAILS / 3), DAY)) ||
    !(await core.takeQuota('cmail', CIRCLE_DAILY_EMAILS, DAY))
  )
    return null;
  const first = await mail.mailer.send(message);
  if (first.status !== 'failed' || first.final || !mail.backup) return first;
  console.error('circle email: using the backup provider', first.reason);
  return mail.backup.send(message);
}
