/**
 * A dated fact has left the pages: tell the owner once. Runs from the cron in apps/serve, hence
 * no web-only imports.
 */
import { factText, type Core, type Fact } from '@eolian/core';
import type { Mailer } from '../waitlist/mailer';
import {
  button,
  esc,
  eyebrow,
  heading,
  linkFallback,
  paragraph,
  renderLayout,
  textFooter,
  type RenderedEmail,
} from '../waitlist/email/layout';

const REASON =
  'You are getting this because you gave a fact on your Eolian site an end date, and that date passed.';

export function renderEndedEmail(input: {
  siteName: string;
  facts: Fact[];
  url: string;
  siteUrl: string;
}): RenderedEmail {
  const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
  const name = oneLine(input.siteName);
  const subject = `Ended and taken off your site: ${name}`;
  const lines = input.facts
    .slice(0, 20)
    .map((f) => `${oneLine(f.label)}: ${oneLine(factText(f))} (until ${f.until})`);
  const html = renderLayout({
    title: subject,
    preheader: 'Visitors no longer see it.',
    siteUrl: input.siteUrl,
    reason: REASON,
    body: [
      eyebrow('Facts · date passed'),
      heading('Taken off your <em>site.</em>'),
      paragraph(`On <strong>${esc(name)}</strong> visitors no longer see:`),
      ...lines.map((l) => paragraph(esc(l))),
      button(input.url, 'Open your facts'),
      linkFallback(input.url),
    ].join('\n'),
  });
  const text = [
    `Taken off ${name}:`,
    ...lines,
    '',
    `Open your facts: ${input.url}`,
    '',
    textFooter({ reason: REASON, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}

export async function sendEndedMail(deps: {
  core: Core;
  mailer: Mailer;
  origin: string;
}): Promise<{ sent: number }> {
  let sent = 0;
  for (const { siteId, facts } of await deps.core.endedFacts()) {
    const to = facts.length ? await deps.core.ownerEmail(siteId) : null;
    if (to) {
      const site = await deps.core.getSite(siteId);
      const mail = renderEndedEmail({
        siteName: site.name,
        facts,
        url: `${deps.origin}/dashboard/${siteId}/facts`,
        siteUrl: deps.origin,
      });
      const result = await deps.mailer.send({
        ...mail,
        to,
        idempotencyKey: `ended-${siteId}-${facts.map((f) => f.until).sort()[0]}-${facts.length}`,
      });
      // A passing failure is tried again on the next run.
      if (result.status !== 'sent' && !(result.status === 'failed' && result.final)) continue;
      if (result.status === 'sent') sent++;
    }
    await deps.core.claimEnded(siteId);
  }
  return { sent };
}
