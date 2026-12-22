/**
 * Sending Quote's mail, within the same daily budget as booking mail. Also used by the nightly
 * job in apps/serve, hence no web-only imports.
 */
import { formatMoney, unlinked, type Core, type QuoteRequest } from '@eolian/core';
import { pickLang, siteLang } from '../slot/lang';
import { deliver, type NotifyDeps } from '../slot/notify';
import { renderClientEmail, renderOwnerEmail, type ClientKind, type OwnerKind } from './emails';

export interface QuoteSiteRef {
  id: string;
  name: string;
}

export const viewUrl = (d: Pick<NotifyDeps, 'origin'>, token: string, lang = '') =>
  `${d.origin}/quote/view${lang && lang !== 'en' ? `?l=${lang}` : ''}#t=${token}`;
export const requestUrl = (d: Pick<NotifyDeps, 'origin'>, slug: string) =>
  `${d.origin}/quote/${slug}`;

/** True when the mail provider took it. */
export async function mailClient(
  d: NotifyDeps,
  site: QuoteSiteRef,
  r: QuoteRequest,
  kind: ClientKind,
  token: string,
): Promise<boolean> {
  const lang = pickLang(r.lang);
  const sent = await deliver(
    d,
    site.id,
    {
      ...renderClientEmail(kind, {
        business: unlinked(site.name, 60) || 'the business',
        url: viewUrl(d, token, lang),
        siteUrl: d.origin,
        lang,
      }),
      to: r.email,
      idempotencyKey: `quote-${kind}-${r.id}-${r.revision}`,
    },
    kind === 'confirm',
  );
  if (!sent) return false;
  if (sent.status === 'failed') console.error('quote email failed', kind, sent.reason);
  return sent.status === 'sent';
}

/** Best effort: the request stands whether or not the owner's copy arrives. */
export async function mailQuoteOwner(
  d: NotifyDeps & { core: Core },
  site: QuoteSiteRef,
  r: QuoteRequest,
  kind: OwnerKind,
  said = '',
): Promise<void> {
  const to = await d.core.ownerEmail(site.id);
  if (!to) return;
  const lang = pickLang(await siteLang(d.core, site.id));
  const total = r.sent ? formatMoney(r.sent.total, r.sent.currency, lang) : '';
  const facts: [string, string][] = [
    ['›', `${r.jobName}${r.unit ? `, ${r.size} ${r.unit}` : ''}${total ? `, ${total}` : ''}`],
    ['@', `${r.name} · ${r.email}${r.phone ? ` · ${r.phone}` : ''}`],
    ['“', said || (kind === 'new' ? r.description.slice(0, 500) : '')],
  ];
  const sent = await deliver(d, site.id, {
    ...renderOwnerEmail(kind, {
      site: site.name,
      number: r.number,
      url: `${d.dashOrigin ?? d.origin}/dashboard/extensions/quote/${site.id}/${r.id}`,
      siteUrl: d.origin,
      lang,
      facts,
    }),
    to,
    replyTo: r.email,
    idempotencyKey: `quote-owner-${kind}-${r.id}-${r.updatedAt}`,
  });
  if (sent?.status === 'failed') console.error('quote owner email failed', kind, sent.reason);
}

/** The nightly reminder about quotes that were opened and left unanswered. */
export async function sendSilentReminders(d: NotifyDeps, pauseMs = 250): Promise<{ sent: number }> {
  let sent = 0;
  for (const r of await d.core.claimSilentQuotes()) {
    const site = await d.core.getSite(r.siteId).catch(() => null);
    if (!site || site.status === 'suspended') continue;
    await mailQuoteOwner(d, site, r, 'silent');
    sent++;
    await new Promise((done) => setTimeout(done, pauseMs));
  }
  return { sent };
}
