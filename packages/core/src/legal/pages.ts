import { escapeAttr, escapeText } from '../html';
import type { SiteFeatures } from './detect';
import type { LegalFacts } from './facts';
import { LEGAL_TEXT, type LegalLang } from './text';

export const LEGAL_PATHS = ['privacy.html', 'cookies.html', 'imprint.html'] as const;
export type LegalPath = (typeof LEGAL_PATHS)[number];

export interface LegalPageInput {
  facts: LegalFacts;
  features: SiteFeatures;
  lang: LegalLang;
  siteName: string;
  /** ISO date, "2026-12-21". */
  date: string;
  /** The owner has read the texts: leave out the draft notice. */
  reviewed: boolean;
  /** Stylesheets of the home page, so the legal pages look like the site. */
  stylesheets: string[];
}

const e = escapeText;

export function footerLinks(lang: LegalLang): string {
  const t = LEGAL_TEXT[lang].titles;
  return `<a href="/privacy">${e(t.privacy)}</a> · <a href="/cookies">${e(t.cookies)}</a> · <a href="/imprint">${e(t.imprint)}</a>`;
}

const STYLE =
  '.eolian-legal{box-sizing:border-box;max-width:44rem;margin:0 auto;padding:2.5rem 1.25rem;line-height:1.65;overflow-wrap:anywhere}' +
  '.eolian-legal h1{line-height:1.2}.eolian-legal h2{margin-top:2rem;line-height:1.3}' +
  '.eolian-legal .legal-draft{border:2px dashed currentColor;border-radius:.5rem;padding:.75rem 1rem}' +
  '.eolian-legal dt{font-weight:600}.eolian-legal dd{margin:0 0 .75rem}' +
  '.eolian-legal mark{background:#ffe58a;color:#1a1a1a;padding:0 .2em}' +
  '.eolian-legal footer{margin-top:3rem;font-size:.9em}';

function body(path: LegalPath, i: LegalPageInput): string {
  const t = LEGAL_TEXT[i.lang];
  const { facts, features } = i;
  const todo = (what: string) => `<mark data-eolian-todo>${e(t.add(what))}</mark>`;
  const fact = (k: 'name' | 'address' | 'email') =>
    facts[k] ? e(facts[k]) : todo(t.fields[k]!.toLowerCase());
  const h2 = (s: string) => `<h2>${e(s)}</h2>`;
  const p = (s: string) => `<p>${e(s)}</p>`;
  const list = (items: string[]) => `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  const link = (s: { name: string; privacy: string }) =>
    `<a href="${escapeAttr(s.privacy)}" rel="noopener">${e(`${s.name}: ${t.privacyOf}`)}</a>`;

  if (path === 'imprint.html') {
    const rows = (
      [
        'name',
        'address',
        'companyId',
        'vatId',
        'register',
        'representative',
        'email',
        'phone',
      ] as const
    )
      .map((k) => {
        const required = k === 'name' || k === 'address' || k === 'email';
        const value = facts[k] ? e(facts[k]) : required ? todo(t.fields[k]!.toLowerCase()) : '';
        return value ? `<dt>${e(t.fields[k]!)}</dt><dd>${value}</dd>` : '';
      })
      .join('');
    return `<dl>${rows}</dl>`;
  }

  if (path === 'privacy.html') {
    const x = t.p;
    // Escape the sentence first, then put each fact (or the marked gap) in its place.
    const slot = (k: string) => `{{${k}}}`;
    const filled = (sentence: string) =>
      e(sentence).replace(/\{\{(name|address|email)\}\}/g, (_, k: 'name' | 'address' | 'email') =>
        fact(k),
      );
    const who = filled(x.whoText(slot('name'), slot('address'), slot('email')));
    const forms = features.hasForms
      ? `<h3>${e(x.forms)}</h3>${p(x.formsText(features.formFields.join(', ')))}`
      : '';
    const booking = features.booking ? `<h3>${e(x.booking)}</h3>${p(x.bookingText)}` : '';
    const quote = features.quote ? `<h3>${e(x.quote)}</h3>${p(x.quoteText)}` : '';
    const members = features.members ? `<h3>${e(x.members)}</h3>${p(x.membersText)}` : '';
    const recipients = [
      e(x.eolian),
      ...(features.hasForms && features.formMail !== false ? [e(x.mail)] : []),
      ...(features.booking ? [e(x.bookingMail)] : []),
      ...(features.quote ? [e(x.quoteMail)] : []),
      ...(features.members ? [e(x.membersMail)] : []),
      ...(features.hasForms && features.webhookHost ? [e(x.webhook(features.webhookHost))] : []),
      ...(features.cookieBanner ? [e(x.banner)] : []),
      ...features.services.map((s) => `${e(x.service(s.name))} ${link(s)}`),
    ];
    return [
      h2(x.who),
      `<p>${who}</p>`,
      h2(x.what),
      `<h3>${e(x.visit)}</h3>`,
      p(x.visitText),
      forms,
      booking,
      quote,
      members,
      h2(x.recipients),
      list(recipients),
      h2(x.transfers),
      p(x.transfersText),
      h2(x.cookies),
      `<p><a href="/cookies">${e(x.cookiesText)}</a></p>`,
      h2(x.rights),
      `<p>${filled(x.rightsText(slot('email')))}</p>`,
      p(x.complain(facts.country === 'CZ' ? t.authority.cz : t.authority.other)),
    ].join('\n');
  }

  const c = t.c;
  const optional = features.services.filter((s) => s.consent);
  return [
    p(c.intro),
    p(c.platform),
    features.cookieBanner
      ? `${p(c.banner)}<p><a href="#gladnod-settings">${e(c.settings)}</a></p>`
      : '',
    optional.length
      ? `${p(c.services)}${list(optional.map((s) => `${e(s.name)}. ${link(s)}`))}${features.cookieBanner ? '' : `<p>${todo(c.noBanner)}</p>`}`
      : p(c.none),
    h2(c.control),
    p(c.controlText),
  ]
    .filter(Boolean)
    .join('\n');
}

export function legalPage(path: LegalPath, i: LegalPageInput): string {
  const t = LEGAL_TEXT[i.lang];
  const title = t.titles[path.slice(0, -5) as keyof typeof t.titles];
  const styles = i.stylesheets
    .map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}">\n`)
    .join('');
  return `<!doctype html>
<html lang="${i.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(`${title} · ${i.siteName}`)}</title>
<meta name="description" content="${escapeAttr(`${title}: ${i.siteName}`)}">
${styles}<style>${STYLE}</style>
</head>
<body>
<main class="eolian-legal">
<p><a href="/">← ${e(t.home)}</a></p>
<h1>${e(title)}</h1>
${i.reviewed ? '' : `<p class="legal-draft" data-eolian-draft>${e(t.draft)}</p>\n`}${body(path, i)}
<p data-eolian-date>${e(t.updated)}: ${i.date}</p>
<footer>${footerLinks(i.lang)}</footer>
</main>
</body>
</html>
`;
}
