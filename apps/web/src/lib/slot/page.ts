import type { Lang } from './lang';

/**
 * The pages under /book: a visitor of some business lands here, so there is no Eolian chrome,
 * no analytics and no third-party script (the manage link's token must be seen by our widget
 * only).
 */
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'unsafe-inline'",
  // Pictures of items come from the site's own address.
  "img-src 'self' https:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const BY = { en: 'Booking by', cs: 'Rezervace běží na', ru: 'Запись работает на' };

export function bookPage(title: string, block: string, status = 200, lang: Lang = 'en'): Response {
  return new Response(
    `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
:root{color-scheme:light dark}
body{margin:0;font:17px/1.5 system-ui,-apple-system,sans-serif;background:#f6f4ee;color:#141a28}
main{max-width:34rem;margin:0 auto;padding:6vh 1.25rem 3rem}
h1{font:400 2.2rem/1.1 Georgia,serif;margin:0 0 1rem}
footer{margin-top:3rem;font-size:.8rem;opacity:.6}
a{color:inherit}
@media (prefers-color-scheme:dark){body{background:#10151f;color:#eceae4}}
</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
${block}
<footer>${BY[lang]} <a href="/">Eolian</a></footer>
</main>
<script src="/slot/widget.js" defer></script>
</body>
</html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'content-security-policy': CSP,
      },
    },
  );
}

export const bookingBlock = (slug: string) =>
  `<div data-eolian-booking="${esc(slug)}"><p>Online booking is not available right now.</p></div>`;
export const manageBlock =
  '<div data-eolian-booking-manage><p>This page needs JavaScript.</p></div>';
