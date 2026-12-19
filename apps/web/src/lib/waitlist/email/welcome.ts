import {
  button,
  esc,
  eyebrow,
  heading,
  listItem,
  paragraph,
  renderLayout,
  rule,
  smallPrint,
  textFooter,
  type RenderedEmail,
} from './layout';

export interface WelcomeInput {
  unsubscribeUrl: string;
  siteUrl: string;
}

const REASON = 'You are getting this because you confirmed your email on the Eolian waitlist.';

export function renderWelcomeEmail(input: WelcomeInput): RenderedEmail {
  const subject = 'You are on the Eolian waitlist';
  const doctor = `${input.siteUrl}/doctor`;
  const how = `${input.siteUrl}/how-it-works`;
  const html = renderLayout({
    title: subject,
    preheader: 'Confirmed. We will write once, when Eolian opens.',
    siteUrl: input.siteUrl,
    unsubscribeUrl: input.unsubscribeUrl,
    reason: REASON,
    body: [
      eyebrow('Waitlist · confirmed'),
      heading('You are on <em>the list.</em>'),
      paragraph(
        'Thank you. Eolian is a CMS with no admin panel: you connect your AI assistant over MCP and manage the site by asking. It is being built in the open and is not ready yet.',
      ),
      rule(),
      listItem(
        '01',
        'We write to you once, the day Eolian opens. No newsletter, no drip sequence.',
      ),
      listItem(
        '02',
        'Until then, Site Doctor is live and free. Paste a domain, get a plain report.',
      ),
      listItem('03', 'Reply to this email any time. A person reads it.'),
      button(doctor, 'Try Site Doctor'),
      smallPrint(
        `Curious how it works? <a class="accent" href="${esc(how)}" style="color:#0071b3;text-decoration:underline;">Read the short version</a>.`,
      ),
    ].join('\n'),
  });
  const text = [
    'You are on the list',
    '',
    'Thank you. Eolian is a CMS with no admin panel: you connect your AI assistant',
    'over MCP and manage the site by asking. It is being built in the open and is not ready yet.',
    '',
    '01  We write to you once, the day Eolian opens. No newsletter, no drip sequence.',
    '02  Until then, Site Doctor is live and free. Paste a domain, get a plain report.',
    '03  Reply to this email any time. A person reads it.',
    '',
    `Try Site Doctor: ${doctor}`,
    `How it works: ${how}`,
    '',
    textFooter({ reason: REASON, unsubscribeUrl: input.unsubscribeUrl, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}
