import type { StoredIssue } from '@eolian/core';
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
  'You are getting this because Eolian watches your published site. You can switch these emails off on the Watch screen of the site.';
const SHOWN = 6;

export function renderWatchEmail(input: {
  siteName: string;
  issues: StoredIssue[];
  url: string;
  siteUrl: string;
}): RenderedEmail {
  // Titles and details can quote the site: one line, bounded, escaped in the HTML part.
  const line = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 300);
  const name = line(input.siteName);
  const count = input.issues.length;
  const subject =
    count === 1
      ? `${name}: ${line(input.issues[0]!.title)}`
      : `${name}: ${count} things need a look`;
  const shown = input.issues.slice(0, SHOWN);
  const more = count > shown.length ? `And ${count - shown.length} more.` : '';
  const fixable = input.issues.some((i) => i.fix);
  const action = fixable ? 'See it and fix it' : 'See what to do';
  const safety = 'Your live site stays as it is until you publish a change.';
  const html = renderLayout({
    title: subject,
    preheader: line(shown[0]!.detail).slice(0, 120),
    siteUrl: input.siteUrl,
    reason: REASON,
    body: [
      eyebrow('Watch'),
      heading('Something on your site <em>changed.</em>'),
      paragraph(`We looked at <strong>${esc(name)}</strong> and found this:`),
      ...shown.map((i) =>
        paragraph(`<strong>${esc(line(i.title))}</strong><br>${esc(line(i.detail))}`),
      ),
      ...(more ? [paragraph(more)] : []),
      button(input.url, action),
      linkFallback(input.url),
      smallPrint(safety),
    ].join('\n'),
  });
  const text = [
    `We looked at ${name} and found this:`,
    '',
    ...shown.flatMap((i) => [line(i.title), line(i.detail), '']),
    ...(more ? [more, ''] : []),
    `${action}: ${input.url}`,
    safety,
    '',
    textFooter({ reason: REASON, siteUrl: input.siteUrl }),
  ].join('\n');
  return { subject, html, text };
}
