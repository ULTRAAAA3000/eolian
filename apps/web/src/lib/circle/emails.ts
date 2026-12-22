/**
 * Mail of the closed part. Some of it goes to addresses nobody has proved, so it carries only the
 * site's name (without links) and never what a visitor typed.
 */
import {
  button,
  heading,
  linkFallback,
  paragraph,
  renderLayout,
  smallPrint,
  textFooter,
  esc,
  type RenderedEmail,
} from '../waitlist/email/layout';
import type { Lang } from '../slot/lang';
import { WORDS } from './lang';

interface Input {
  subject: string;
  heading: string;
  lines: string[];
  action: string;
  url: string;
  lang: Lang;
  site: string;
  origin: string;
  small?: string;
  unsubscribeUrl?: string;
}

export function circleEmail(i: Input): RenderedEmail {
  const w = WORDS[i.lang];
  const body = [
    heading(esc(i.heading)),
    ...i.lines.map(paragraph),
    button(i.url, i.action),
    ...(i.small ? [smallPrint(esc(i.small))] : []),
    linkFallback(i.url),
  ].join('\n');
  const reason = w.reason(i.site);
  return {
    subject: i.subject,
    html: renderLayout({
      lang: i.lang,
      privacyLabel: w.privacy,
      title: i.subject,
      preheader: i.lines[0] ?? i.heading,
      body,
      siteUrl: i.origin,
      unsubscribeUrl: i.unsubscribeUrl,
      reason,
    }),
    text: [
      i.heading,
      '',
      ...i.lines,
      '',
      `${i.action}: ${i.url}`,
      ...(i.small ? ['', i.small] : []),
      '',
      textFooter({
        reason,
        unsubscribeUrl: i.unsubscribeUrl,
        siteUrl: i.origin,
        privacyLabel: w.privacy,
      }),
    ].join('\n'),
  };
}
