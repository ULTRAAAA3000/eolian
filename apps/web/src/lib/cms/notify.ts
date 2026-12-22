import type { Core, Site } from '@eolian/core';
import type { Mailer } from '../waitlist/mailer';
import { renderApprovalEmail } from './approval-email';
import { reviewUrl, type UrlConfig } from './urls';

/** Tells the owner that an agent is waiting for their OK. Never fails the request itself. */
export async function sendApprovalMail(
  deps: UrlConfig & { core: Core; mailer?: Mailer },
  site: Site,
  message: string,
): Promise<void> {
  if (!deps.mailer) return;
  try {
    const to = await deps.core.ownerEmail(site.id);
    if (!to) return;
    const mail = renderApprovalEmail({
      siteName: site.name,
      message,
      url: reviewUrl(deps, site),
      siteUrl: deps.origin,
    });
    await deps.mailer.send({
      ...mail,
      to,
      idempotencyKey: `approve-${site.id}-${Math.floor(Date.now() / 3_600_000)}`,
    });
  } catch (e) {
    // The request is filed either way and the agent hands over the link.
    console.error('approval email failed', e);
  }
}
