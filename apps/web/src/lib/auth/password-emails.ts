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
} from '../waitlist/email/layout';

const REASON_SIGNUP =
  'You are getting this because this address was used to create an Eolian account. If it was not you, ignore this email and nothing happens.';
const REASON_RESET =
  'You are getting this because a password reset was requested for this address on eolian.app. If it was not you, ignore this email; your password stays as it is.';

export function renderVerifyEmail(input: { url: string; siteUrl: string }): RenderedEmail {
  const subject = 'Confirm your email for Eolian';
  const html = renderLayout({
    title: subject,
    preheader: 'One click and your account is ready. The link works for 24 hours.',
    siteUrl: input.siteUrl,
    reason: REASON_SIGNUP,
    body: [
      eyebrow('Account · one more step'),
      heading('Confirm your <em>email.</em>'),
      paragraph('Confirm this address to finish creating your Eolian account.'),
      button(input.url, 'Confirm my email'),
      linkFallback(input.url),
      smallPrint('The link works for 24 hours and only once.'),
    ].join('\n'),
  });
  const text = [
    'Confirm your email',
    '',
    'Confirm this address to finish creating your Eolian account.',
    `Confirm my email: ${input.url}`,
    'The link works for 24 hours and only once.',
    '',
    textFooter({ reason: REASON_SIGNUP, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}

export function renderResetEmail(input: { url: string; siteUrl: string }): RenderedEmail {
  const subject = 'Reset your Eolian password';
  const html = renderLayout({
    title: subject,
    preheader: 'Choose a new password. The link works for 1 hour.',
    siteUrl: input.siteUrl,
    reason: REASON_RESET,
    body: [
      eyebrow('Account · password'),
      heading('Choose a new <em>password.</em>'),
      paragraph(
        'Use the button to set a new password. This also works if you have only used Google so far: it adds a password to your account. You will be signed out everywhere else.',
      ),
      button(input.url, 'Set a new password'),
      linkFallback(input.url),
      smallPrint('The link works for 1 hour and only once.'),
    ].join('\n'),
  });
  const text = [
    'Choose a new password',
    '',
    'Use this link to set a new password. You will be signed out everywhere else.',
    `Set a new password: ${input.url}`,
    'The link works for 1 hour and only once.',
    '',
    textFooter({ reason: REASON_RESET, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}

/** Sent instead of a verification link when someone signs up with an address that has an account. */
export function renderExistsEmail(input: {
  signInUrl: string;
  forgotUrl: string;
  siteUrl: string;
}): RenderedEmail {
  const subject = 'You already have an Eolian account';
  const html = renderLayout({
    title: subject,
    preheader: 'Someone tried to create an account with this address.',
    siteUrl: input.siteUrl,
    reason: REASON_SIGNUP,
    body: [
      eyebrow('Account'),
      heading('You are <em>already in.</em>'),
      paragraph(
        'Someone, hopefully you, tried to create an Eolian account with this address, but it already has one. Nothing was changed.',
      ),
      button(input.signInUrl, 'Sign in'),
      smallPrint(
        `Forgot your password? <a href="${input.forgotUrl}" style="color:#0071b3;">Reset it here</a>.`,
      ),
    ].join('\n'),
  });
  const text = [
    'You already have an Eolian account',
    '',
    'Someone, hopefully you, tried to create an account with this address, but it already has one. Nothing was changed.',
    `Sign in: ${input.signInUrl}`,
    `Forgot your password? ${input.forgotUrl}`,
    '',
    textFooter({ reason: REASON_SIGNUP, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}
