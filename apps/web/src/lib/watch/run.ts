/** One turn of Watch, for the cron of eolian-serve. */
import type { Core, WatchNet } from '@eolian/core';
import { deliver } from '../slot/notify';
import type { SlotMail } from '../slot/transport';
import { renderWatchEmail } from './email';

export const ownHostsOf = (sitesDomain: string) => [`.${sitesDomain}`, '.eolian.app', 'eolian.app'];

export interface WatchRunDeps {
  core: Core;
  net: WatchNet;
  /** Null when no mail provider is set up: the dashboard still shows everything. */
  mail: SlotMail | null;
  sitesDomain: string;
  siteUrl: string;
  dashUrl?: string;
}

/** Watch gets this part of the day's emails: bookings and sign-in must never wait for it. */
const MAIL_SHARE = 0.25;

/** Sites looked at in one run: every minute, so about 2800 a day. */
export const SITES_PER_RUN = 2;

export async function runWatch(
  d: WatchRunDeps,
  enqueue: boolean,
): Promise<{ checked: number; mailed: number }> {
  if (enqueue) await d.core.enqueueWatch();
  const ids = await d.core.dueForWatch(SITES_PER_RUN);
  let mailed = 0;
  let failure: unknown;
  for (const id of ids) {
    // One site that cannot be read never keeps the next one from its turn.
    try {
      await d.core.checkSite(id, d.net, { ownHosts: ownHostsOf(d.sitesDomain) });
      if (await tellOwner(d, id)) mailed++;
    } catch (e) {
      console.error('watch failed', id, e);
      failure = e;
    }
  }
  if (failure) throw failure;
  return { checked: ids.length, mailed };
}

async function tellOwner(d: WatchRunDeps, siteId: string): Promise<boolean> {
  if (!d.mail) return false;
  const issues = await d.core.watchNews(siteId);
  if (!issues.length) return false;
  const to = await d.core.ownerEmail(siteId);
  if (!to) return false;
  const site = await d.core.getSite(siteId);
  const mail = renderWatchEmail({
    siteName: site.name,
    issues,
    url: `${(d.dashUrl || d.siteUrl).replace(/\/+$/, '')}/dashboard/${siteId}/watch`,
    siteUrl: d.siteUrl,
  });
  const day = 86_400_000;
  // Over the budget it waits for the next look, a day later.
  const share = Math.max(1, Math.floor(d.mail.dailyEmails * MAIL_SHARE));
  if (!(await d.core.takeQuota('watch-mail', share, day))) return false;
  const sent = await deliver({ core: d.core, ...d.mail, origin: d.siteUrl }, siteId, {
    ...mail,
    to,
    idempotencyKey: `watch-${siteId}-${Math.floor(Date.now() / day)}`,
  });
  // An address that refuses mail for good is not tried again every day.
  const refused = sent?.status === 'failed' && sent.final === true;
  if (sent?.status !== 'sent' && !refused) return false;
  await d.core.markWatchMailed(
    siteId,
    issues.map((i) => i.key),
  );
  return !refused;
}
