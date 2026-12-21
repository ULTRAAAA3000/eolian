import { REPORT_CATEGORIES, type ReportCategory } from '@eolian/core';
import {
  button,
  eyebrow,
  heading,
  paragraph,
  renderLayout,
  textFooter,
  type RenderedEmail,
} from '../waitlist/email/layout';

export const APPEAL_EMAIL = 'hello@eolian.app';

/** To the operator. Report text is untrusted: the layout helpers escape it. */
export function renderReportNotification(input: {
  slug: string;
  category: ReportCategory;
  details: string;
  adminUrl: string;
  siteUrl: string;
}): RenderedEmail {
  const subject = `Abuse report: ${input.slug}`;
  const reason = 'You are getting this because you handle abuse reports for Eolian.';
  const category = REPORT_CATEGORIES[input.category];
  const html = renderLayout({
    title: subject,
    preheader: category,
    siteUrl: input.siteUrl,
    reason,
    body: [
      eyebrow(`${category} · ${input.slug}`),
      heading('A site was <em>reported.</em>'),
      paragraph(input.details.slice(0, 2000)),
      button(input.adminUrl, 'Open moderation'),
    ].join('\n'),
  });
  const text = [
    `${subject} (${category})`,
    '',
    input.details,
    '',
    `Moderation: ${input.adminUrl}`,
    '',
    textFooter({ reason, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}

/** To the owner of a site that was switched off: what, why and how to contest it (EU DSA). */
export function renderTakedownNotice(input: {
  siteName: string;
  reason: string;
  siteUrl: string;
}): RenderedEmail {
  const subject = `Your site "${input.siteName.slice(0, 60)}" was switched off`;
  const why = 'You are getting this because you own a site published with Eolian.';
  const effect =
    'Visitors can no longer open it and agent access to it was revoked. Your files are kept.';
  const appeal = `If you think this is a mistake, write to ${APPEAL_EMAIL} and name the site. A person will look at it again.`;
  const html = renderLayout({
    title: subject,
    preheader: 'What happened and how to contest it.',
    siteUrl: input.siteUrl,
    reason: why,
    body: [
      eyebrow(input.siteName),
      heading('Your site was <em>switched off.</em>'),
      paragraph(`Reason: ${input.reason}`),
      paragraph(effect),
      paragraph(appeal),
    ].join('\n'),
  });
  const text = [
    subject,
    '',
    `Reason: ${input.reason}`,
    effect,
    appeal,
    '',
    textFooter({ reason: why, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}
