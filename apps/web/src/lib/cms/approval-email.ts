import {
  button,
  esc,
  eyebrow,
  heading,
  linkFallback,
  paragraph,
  renderLayout,
  smallPrint,
  textFooter,
  type RenderedEmail,
} from '../waitlist/email/layout';

const REASON =
  'You are getting this because an agent with access to your Eolian site asked to publish. Nothing changes until you approve it.';

export function renderApprovalEmail(input: {
  siteName: string;
  message: string;
  url: string;
  siteUrl: string;
}): RenderedEmail {
  // Both come from an agent or a form field: one line, bounded, escaped in the HTML part.
  const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
  const name = oneLine(input.siteName);
  const message = oneLine(input.message);
  const subject = `Waiting for your OK: ${name}`;
  const html = renderLayout({
    title: subject,
    preheader: 'See it before and after, then publish or send it back.',
    siteUrl: input.siteUrl,
    reason: REASON,
    body: [
      eyebrow('Publishing · your OK needed'),
      heading('Your agent has a <em>change.</em>'),
      paragraph(`It wants to publish to <strong>${esc(name)}</strong>: “${esc(message)}”`),
      button(input.url, 'Review and publish'),
      linkFallback(input.url),
      smallPrint('Your live site stays as it is until you say so.'),
    ].join('\n'),
  });
  const text = [
    'Your agent has a change',
    '',
    `It wants to publish to ${name}: "${message}"`,
    `Review and publish: ${input.url}`,
    'Your live site stays as it is until you say so.',
    '',
    textFooter({ reason: REASON, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}
