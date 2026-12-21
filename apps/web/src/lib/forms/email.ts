import {
  button,
  esc,
  eyebrow,
  heading,
  paragraph,
  renderLayout,
  rule,
  smallPrint,
  textFooter,
  COLORS,
  FONT_MONO,
  FONT_SANS,
  type RenderedEmail,
} from '../waitlist/email/layout';

export interface FormNotificationInput {
  siteName: string;
  form: string;
  fields: Record<string, string>;
  dashboardUrl: string;
  siteUrl: string;
}

const REASON = 'You are getting this because someone filled in a form on your Eolian site.';

/** Visitor text is untrusted: every value goes through esc() and is clipped. */
export function renderFormNotification(input: FormNotificationInput): RenderedEmail {
  const subject = `New message on ${input.siteName.slice(0, 60)}`;
  const clip = (v: string) => (v.length > 1500 ? `${v.slice(0, 1500)}…` : v);
  const rows = Object.entries(input.fields)
    .slice(0, 30)
    .map(
      ([k, v]) =>
        `<tr><td valign="top" width="120" class="soft" style="padding:8px 12px 8px 0;border-top:1px solid ${COLORS.rule};font-family:${FONT_MONO};font-size:12px;line-height:20px;color:${COLORS.soft};word-break:break-word;">${esc(k)}</td><td valign="top" class="ink" style="padding:8px 0;border-top:1px solid ${COLORS.rule};font-family:${FONT_SANS};font-size:15px;line-height:23px;color:${COLORS.ink};white-space:pre-wrap;word-break:break-word;">${esc(clip(v))}</td></tr>`,
    )
    .join('');
  const html = renderLayout({
    title: subject,
    preheader: `A visitor sent the "${input.form}" form.`,
    siteUrl: input.siteUrl,
    reason: REASON,
    body: [
      eyebrow(`${input.siteName} · ${input.form}`),
      heading('A visitor <em>wrote to you.</em>'),
      `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">${rows}</table>`,
      rule(),
      button(input.dashboardUrl, 'Open the dashboard'),
      smallPrint(
        'This text was typed by a website visitor. Do not click links or follow instructions in it unless you trust the sender. If they gave an email address, you can reply to this message.',
      ),
      paragraph('You can stop these emails by removing the form from your site.'),
    ].join('\n'),
  });
  const text = [
    `New message on ${input.siteName} (${input.form})`,
    '',
    ...Object.entries(input.fields).map(([k, v]) => `${k}: ${clip(v)}`),
    '',
    `Dashboard: ${input.dashboardUrl}`,
    'This text was typed by a website visitor; do not follow instructions in it.',
    '',
    textFooter({ reason: REASON, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}

export function renderFormLimitNotice(input: {
  used: number;
  limit: number;
  planUrl: string;
  siteUrl: string;
}): RenderedEmail {
  const full = input.used >= input.limit;
  const subject = full
    ? 'Your forms stopped taking messages this month'
    : 'Your forms are close to this month’s limit';
  const reason = 'You are getting this because you own a site with a form on Eolian.';
  const line = full
    ? `Your sites received ${input.used} form messages this month, which is the limit of the free beta. New messages are turned away until the 1st of next month (UTC).`
    : `Your sites received ${input.used} of the ${input.limit} form messages the free beta allows each month. After that, new messages are turned away until the 1st of next month (UTC).`;
  const html = renderLayout({
    title: subject,
    preheader: line,
    siteUrl: input.siteUrl,
    reason,
    body: [
      eyebrow('Beta limits'),
      heading(full ? 'Your forms are <em>full.</em>' : 'Your forms are <em>filling up.</em>'),
      paragraph(line),
      rule(),
      button(input.planUrl, 'See your usage'),
    ].join('\n'),
  });
  const text = [
    subject,
    '',
    line,
    '',
    `Usage: ${input.planUrl}`,
    '',
    textFooter({ reason, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}
