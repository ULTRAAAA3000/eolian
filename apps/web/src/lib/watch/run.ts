/** One turn of Watch, for the cron of eolian-serve. */
import type { Core, WatchNet } from '@eolian/core';
import type { Mailer } from '../waitlist/mailer';
import { renderWatchEmail } from './email';

export const ownHostsOf = (sitesDomain: string) => [`.${sitesDomain}`, '.eolian.app', 'eolian.app'];

export interface WatchRunDeps {
  core: Core;
  net: WatchNet;
  /** Null when no mail provider is set up: the dashboard still shows everything. */
  mailer: Mailer | null;
  sitesDomain: string;
  siteUrl: string;
  dashUrl?: string;
}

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
  if (!d.mailer) return false;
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
  const sent = await d.mailer.send({
    ...mail,
    to,
    idempotencyKey: `watch-${siteId}-${Math.floor(Date.now() / 86_400_000)}`,
  });
  if (sent.status !== 'sent') return false;
  await d.core.markWatchMailed(
    siteId,
    issues.map((i) => i.key),
  );
  return true;
}
