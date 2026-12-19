import {
  button,
  eyebrow,
  heading,
  linkFallback,
  paragraph,
  renderLayout,
  smallPrint,
  textFooter,
  type RenderedEmail,
} from './layout';

export interface ConfirmationInput {
  confirmUrl: string;
  unsubscribeUrl: string;
  siteUrl: string;
}

const REASON =
  'You are getting this because this address was entered on the Eolian waitlist at eolian.app. If it was not you, ignore this email and nothing happens.';

export function renderConfirmationEmail(input: ConfirmationInput): RenderedEmail {
  const subject = 'Confirm your place on the Eolian waitlist';
  const html = renderLayout({
    title: subject,
    preheader: 'One click and you are on the list. The link works for 7 days.',
    siteUrl: input.siteUrl,
    unsubscribeUrl: input.unsubscribeUrl,
    reason: REASON,
    body: [
      eyebrow('Waitlist · one more step'),
      heading('Confirm your <em>address.</em>'),
      paragraph(
        'Someone, hopefully you, asked to hear from Eolian when it opens. Confirm below and we will write to you once, when there is something real to try.',
      ),
      button(input.confirmUrl, 'Confirm my email'),
      linkFallback(input.confirmUrl),
      smallPrint(
        'The link works for 7 days and only once. If you did not sign up, you can ignore this.',
      ),
    ].join('\n'),
  });
  const text = [
    'Confirm your address',
    '',
    'Someone, hopefully you, asked to hear from Eolian when it opens.',
    'Confirm below and we will write to you once, when there is something real to try.',
    '',
    `Confirm my email: ${input.confirmUrl}`,
    '',
    'The link works for 7 days and only once. If you did not sign up, ignore this.',
    '',
    textFooter({ reason: REASON, unsubscribeUrl: input.unsubscribeUrl, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}
