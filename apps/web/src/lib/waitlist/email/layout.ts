/**
 * Email building blocks for Eolian. Everything here is table based with inline styles
 * because that is what survives Outlook, Gmail and Apple Mail. Rules of the house:
 *
 *  - paper ground, navy band with the ribbon-E, one blue accent, serif headlines
 *  - web fonts are not loaded (clients drop them); the stacks fall back to Georgia and
 *    system sans, which keeps the editorial feel
 *  - dark mode: a prefers-color-scheme block re-colours the surfaces; the colours are
 *    soft (no pure black or white) so clients that auto-invert still look right
 *  - no tracking pixels, no tracked links, no remote CSS; the only remote asset is the logo
 *  - every email has a plain-text alternative and an unsubscribe link
 *
 * Block helpers return HTML strings. Anything that is not hard-coded must go through
 * `esc()`; `heading()` takes trusted markup so the accent `<em>` can be used.
 */
import { OPERATOR } from '../../legal';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export const COLORS = {
  paper: '#f3f0e8',
  card: '#fbfaf6',
  ink: '#121a2b',
  soft: '#4b5568',
  rule: '#d8d3c4',
  night: '#0d1424',
  brand: '#00a6ff',
  brandDeep: '#0071b3',
} as const;

export const FONT_SERIF = "'Instrument Serif', Georgia, 'Times New Roman', serif";
export const FONT_SANS =
  "'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
export const FONT_MONO = "'Geist Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

/** Shown in every footer: who sends the email. */
export const LEGAL_LINE = `Eolian · ${OPERATOR.name}, IČO ${OPERATOR.id} · ${OPERATOR.address}`;

export function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function eyebrow(text: string): string {
  return `<p class="mono soft" style="margin:0 0 14px;font-family:${FONT_MONO};font-size:11px;line-height:16px;letter-spacing:1.4px;text-transform:uppercase;color:${COLORS.soft};">${esc(text)}</p>`;
}

/** `html` is trusted markup. Wrap the accent word in <em>…</em>. */
export function heading(html: string): string {
  return `<h1 class="ink serif" style="margin:0 0 20px;font-family:${FONT_SERIF};font-weight:400;font-size:42px;line-height:44px;letter-spacing:-0.4px;color:${COLORS.ink};">${html.replaceAll(
    '<em>',
    `<em class="accent" style="font-style:italic;color:${COLORS.brandDeep};">`,
  )}</h1>`;
}

export function paragraph(text: string): string {
  return `<p class="ink" style="margin:0 0 18px;font-family:${FONT_SANS};font-size:16px;line-height:26px;color:${COLORS.ink};">${esc(text)}</p>`;
}

export function smallPrint(html: string): string {
  return `<p class="soft" style="margin:0 0 12px;font-family:${FONT_SANS};font-size:13px;line-height:21px;color:${COLORS.soft};">${html}</p>`;
}

/** Bulletproof button: the colour lives on the cell so Outlook keeps it. */
export function button(href: string, label: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin:8px 0 26px;"><tr><td class="btn" align="center" bgcolor="${COLORS.brand}" style="background-color:${COLORS.brand};border-radius:2px;"><a href="${esc(href)}" target="_blank" class="btn-a" style="display:inline-block;padding:15px 28px;font-family:${FONT_SANS};font-size:16px;line-height:20px;font-weight:600;color:${COLORS.night};text-decoration:none;">${esc(label)}</a></td></tr></table>`;
}

export function rule(): string {
  return `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:6px 0 22px;"><tr><td class="rule" height="1" style="height:1px;line-height:1px;font-size:1px;background-color:${COLORS.rule};">&nbsp;</td></tr></table>`;
}

/** "Button not working?" fallback: the raw URL in mono, wrapped safely. */
export function linkFallback(url: string): string {
  return `<p class="soft" style="margin:0 0 6px;font-family:${FONT_SANS};font-size:13px;line-height:21px;color:${COLORS.soft};">If the button does not work, paste this address into your browser:</p><p class="soft" style="margin:0 0 20px;font-family:${FONT_MONO};font-size:12px;line-height:19px;color:${COLORS.brandDeep};word-break:break-all;"><a class="accent" href="${esc(url)}" style="color:${COLORS.brandDeep};text-decoration:underline;">${esc(url)}</a></p>`;
}

/** A labelled step or fact, set in the editorial two-column style. */
export function listItem(label: string, text: string): string {
  return `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td width="44" valign="top" class="mono accent" style="padding:2px 0 14px;font-family:${FONT_MONO};font-size:12px;line-height:22px;color:${COLORS.brandDeep};">${esc(label)}</td><td valign="top" class="ink" style="padding:0 0 14px;font-family:${FONT_SANS};font-size:15px;line-height:23px;color:${COLORS.ink};">${esc(text)}</td></tr></table>`;
}

export interface LayoutInput {
  /** Both default to English. */
  lang?: string;
  privacyLabel?: string;
  /** Document title, also the inbox preview heading in some clients. */
  title: string;
  /** Hidden inbox preview text. */
  preheader: string;
  /** Body blocks, already built with the helpers above. */
  body: string;
  siteUrl: string;
  /** Link for the human unsubscribe page. Omit for transactional mail. */
  unsubscribeUrl?: string;
  /** Why the recipient is getting this. */
  reason: string;
}

const DARK_CSS = `
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  @media (prefers-color-scheme: dark) {
    .bg-outer { background-color: #0a101d !important; }
    .bg-card { background-color: #111a2e !important; border-color: #25304a !important; }
    .ink { color: #e9edf5 !important; }
    .soft { color: #9aa6bd !important; }
    .accent { color: #4cc0ff !important; }
    .rule { background-color: #25304a !important; }
    .btn { background-color: #00a6ff !important; }
    .btn-a { color: #0d1424 !important; }
  }
  @media only screen and (max-width: 620px) {
    .container { width: 100% !important; }
    .pad { padding-left: 22px !important; padding-right: 22px !important; }
    h1 { font-size: 36px !important; line-height: 38px !important; }
  }
  a { text-decoration: underline; }
`;

export function renderLayout(input: LayoutInput): string {
  const logo = `${input.siteUrl}/email/logo-mark-light.png`;
  const privacy = `${input.siteUrl}/privacy`;
  return `<!doctype html>
<html lang="${input.lang ?? 'en'}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${esc(input.title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>${DARK_CSS}</style>
</head>
<body class="bg-outer" style="margin:0;padding:0;background-color:${COLORS.paper};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${COLORS.paper};opacity:0;">${esc(input.preheader)}${'&nbsp;&zwnj;'.repeat(40)}</div>
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" class="bg-outer" bgcolor="${COLORS.paper}" style="background-color:${COLORS.paper};">
<tr><td align="center" style="padding:28px 12px 40px;">
  <table role="presentation" width="600" border="0" cellpadding="0" cellspacing="0" class="container" style="width:600px;max-width:600px;">
    <tr><td bgcolor="${COLORS.night}" style="background-color:${COLORS.night};padding:22px 36px;" class="pad">
      <table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>
        <td valign="middle" style="padding-right:12px;"><a href="${esc(input.siteUrl)}" target="_blank"><img src="${esc(logo)}" width="36" height="36" alt="" style="display:block;border:0;width:36px;height:36px;"></a></td>
        <td valign="middle" style="font-family:${FONT_SERIF};font-size:28px;line-height:32px;color:${COLORS.paper};letter-spacing:-0.2px;"><a href="${esc(input.siteUrl)}" target="_blank" style="color:${COLORS.paper};text-decoration:none;">Eolian</a></td>
      </tr></table>
    </td></tr>
    <tr><td class="bg-card pad" bgcolor="${COLORS.card}" style="background-color:${COLORS.card};border:1px solid ${COLORS.rule};border-top:0;padding:44px 36px 28px;">
${input.body}
    </td></tr>
    <tr><td class="pad" style="padding:22px 36px 0;">
      <p class="soft" style="margin:0 0 8px;font-family:${FONT_SANS};font-size:12px;line-height:19px;color:${COLORS.soft};">${esc(input.reason)}</p>
      <p class="soft" style="margin:0 0 8px;font-family:${FONT_SANS};font-size:12px;line-height:19px;color:${COLORS.soft};">${input.unsubscribeUrl ? `<a class="soft" href="${esc(input.unsubscribeUrl)}" style="color:${COLORS.soft};text-decoration:underline;">Unsubscribe</a> &nbsp;·&nbsp; ` : ''}<a class="soft" href="${esc(privacy)}" style="color:${COLORS.soft};text-decoration:underline;">${esc(input.privacyLabel ?? 'Privacy')}</a></p>
      <p class="soft mono" style="margin:0;font-family:${FONT_MONO};font-size:11px;line-height:17px;letter-spacing:0.4px;color:${COLORS.soft};">${esc(LEGAL_LINE)}</p>
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}

/** Plain-text footer shared by every email. */
export function textFooter(input: {
  reason: string;
  unsubscribeUrl?: string;
  siteUrl: string;
  privacyLabel?: string;
}) {
  return [
    '--',
    input.reason,
    ...(input.unsubscribeUrl ? [`Unsubscribe: ${input.unsubscribeUrl}`] : []),
    `${input.privacyLabel ?? 'Privacy'}: ${input.siteUrl}/privacy`,
    LEGAL_LINE,
  ].join('\n');
}
