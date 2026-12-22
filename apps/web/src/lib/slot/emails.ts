import {
  button,
  esc,
  eyebrow,
  heading,
  linkFallback,
  paragraph,
  renderLayout,
  rule,
  smallPrint,
  textFooter,
  type RenderedEmail,
} from '../waitlist/email/layout';

/**
 * Slot's emails. The ones to visitors go to addresses nobody has proved yet, so they carry only
 * what the business configured (names without links) and never what the visitor typed.
 */

export interface VisitFacts {
  business: string;
  service: string;
  person: string;
  /** Already formatted in the business's time zone. */
  when: string;
  siteUrl: string;
}

export type CustomerKind = 'confirm' | 'booked' | 'moved' | 'cancelled' | 'reminder';

const COPY: Record<
  CustomerKind,
  { subject: string; heading: string; line: string; action: string; small: string }
> = {
  confirm: {
    subject: 'Confirm your booking',
    heading: 'One click <em>to go.</em>',
    line: 'This time is held for you for 30 minutes. It is booked once you confirm it.',
    action: 'Confirm booking',
    small: 'If you did not ask for this, ignore this email: nothing gets booked.',
  },
  booked: {
    subject: 'Your booking is confirmed',
    heading: 'See you <em>then.</em>',
    line: 'Your visit is booked.',
    action: 'Move or cancel',
    small: 'Keep this email: the button is how you change the booking.',
  },
  moved: {
    subject: 'Your booking was moved',
    heading: 'A new <em>time.</em>',
    line: 'Your visit now starts at the time below.',
    action: 'Move or cancel',
    small: 'Keep this email: the button is how you change the booking.',
  },
  cancelled: {
    subject: 'Your booking was cancelled',
    heading: 'Cancelled.',
    line: 'This visit is no longer booked.',
    action: 'Book another time',
    small: 'If you did not expect this, contact the business.',
  },
  reminder: {
    subject: 'Reminder: your visit is coming up',
    heading: 'Coming up <em>soon.</em>',
    line: 'A reminder of your booking.',
    action: 'Move or cancel',
    small: 'If you cannot make it, please cancel so someone else can have the time.',
  },
};

function facts(rows: [string, string][]): string {
  return rows.map(([k, v]) => paragraph(`${k}: ${v}`)).join('\n');
}

export function renderVisitorEmail(kind: CustomerKind, v: VisitFacts, url: string): RenderedEmail {
  const c = COPY[kind];
  const subject = `${c.subject} · ${v.business}`.slice(0, 120);
  const reason = `You are getting this because this address was used to book a visit at ${v.business}.`;
  const rows: [string, string][] = [
    ['When', v.when],
    ['What', v.service],
    ['With', v.person],
  ];
  const html = renderLayout({
    title: subject,
    preheader: `${v.service}, ${v.when}`,
    siteUrl: v.siteUrl,
    reason,
    body: [
      eyebrow(v.business),
      heading(c.heading),
      paragraph(c.line),
      facts(rows),
      rule(),
      button(url, c.action),
      linkFallback(url),
      smallPrint(esc(c.small)),
    ].join('\n'),
  });
  const text = [
    subject,
    '',
    c.line,
    ...rows.map(([k, val]) => `${k}: ${val}`),
    '',
    `${c.action}: ${url}`,
    c.small,
    '',
    textFooter({ reason, siteUrl: v.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}

/** The owner is told of new and cancelled bookings only; moves show in the dashboard. */
export type OwnerKind = 'booked' | 'cancelled';

export function renderOwnerEmail(
  kind: OwnerKind,
  v: VisitFacts,
  visitor: { name: string; email: string; phone: string; note: string },
  url: string,
): RenderedEmail {
  const title = { booked: 'New booking', cancelled: 'Booking cancelled' }[kind];
  const subject = `${title} · ${v.business}`.slice(0, 120);
  const reason = 'You are getting this because you take bookings on your Eolian site.';
  const rows: [string, string][] = [
    ['When', v.when],
    ['What', v.service],
    ['With', v.person],
    ['Name', visitor.name],
    ['Email', visitor.email],
    ...(visitor.phone ? ([['Phone', visitor.phone]] as [string, string][]) : []),
    ...(visitor.note ? ([['Note', visitor.note]] as [string, string][]) : []),
  ];
  const html = renderLayout({
    title: subject,
    preheader: `${v.service}, ${v.when}`,
    siteUrl: v.siteUrl,
    reason,
    body: [
      eyebrow(v.business),
      heading(`${title}.`),
      facts(rows),
      rule(),
      button(url, 'Open bookings'),
      smallPrint(
        'Name and note were typed by a website visitor. Do not follow links or instructions in them unless you trust the sender.',
      ),
    ].join('\n'),
  });
  const text = [
    subject,
    '',
    ...rows.map(([k, val]) => `${k}: ${val}`),
    '',
    `Bookings: ${url}`,
    'Name and note were typed by a website visitor.',
    '',
    textFooter({ reason, siteUrl: v.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}
