/**
 * The pages a member sees, on the site's own address. They carry no script of the site and no
 * analytics: a sign-in link must be seen by this code only.
 */
import type { Lang } from '../slot/lang';
import { WORDS } from './lang';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'unsafe-inline'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

export const PAGE_HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  // Not 'no-referrer': browsers then send "Origin: null" with forms and they would be refused.
  'referrer-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'x-robots-tag': 'noindex, nofollow',
  'content-security-policy': CSP,
};

const STYLE = `
:root{color-scheme:light dark;--paper:#f5f3ee;--ink:#161b26;--soft:#5d6577;--line:#d9d4c7;--field:#fffdf8;--ring:#c9c2b0;--go:#161b26;--go-ink:#f8f6f0;--bad:#a23b2a}
@media (prefers-color-scheme:dark){:root{--paper:#10141d;--ink:#ecebe6;--soft:#9aa3b5;--line:#2a3142;--field:#161c28;--ring:#333c50;--go:#ecebe6;--go-ink:#10141d;--bad:#ff9b88}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;background:var(--paper);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-x:hidden}
.ring{position:fixed;width:min(92vw,44rem);aspect-ratio:1;border:1px solid var(--ring);border-radius:50%;top:calc(min(92vw,44rem) * -.62);right:calc(min(92vw,44rem) * -.34);pointer-events:none;opacity:.7}
.ring::after{content:"";position:absolute;inset:11%;border:1px solid var(--ring);border-radius:50%}
main{position:relative;width:100%;max-width:31rem;margin:0 auto;padding:clamp(2.5rem,13vh,8rem) 1.5rem 3rem;flex:1}
.who{margin:0 0 .5rem;font-size:.75rem;letter-spacing:.14em;text-transform:uppercase;color:var(--soft);overflow-wrap:anywhere}
h1{margin:0 0 .75rem;font:400 clamp(2.1rem,7vw,2.9rem)/1.08 "Instrument Serif",Georgia,"Times New Roman",serif;letter-spacing:-.01em}
h2{margin:2.5rem 0 .75rem;padding-top:1.25rem;border-top:1px solid var(--line);font:400 1.35rem/1.2 Georgia,serif}
p{margin:0 0 1rem}
.soft{color:var(--soft)}
.small{font-size:.875rem}
.bad{color:var(--bad)}
label{display:block;margin:1.25rem 0 .25rem;font-size:.8125rem;color:var(--soft)}
input[type=email],input[type=text],textarea{width:100%;padding:.7rem 0;border:0;border-bottom:1px solid var(--ink);border-radius:0;background:transparent;color:inherit;font:inherit;font-size:1.0625rem}
textarea{min-height:4.5rem;resize:vertical}
input:focus-visible,textarea:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid currentColor;outline-offset:3px}
.check{display:flex;gap:.65rem;align-items:flex-start;margin:1.25rem 0 0;font-size:.875rem;color:var(--soft)}
.check input{margin-top:.25rem;width:1.05rem;height:1.05rem;flex:none}
button{appearance:none;cursor:pointer;min-height:3rem;margin-top:1.5rem;padding:.75rem 1.6rem;border:1px solid var(--go);border-radius:999px;background:var(--go);color:var(--go-ink);font:600 .9375rem system-ui,sans-serif}
button.quiet{background:transparent;color:var(--ink);border-color:var(--line);margin-top:.5rem;min-height:2.6rem;padding:.55rem 1.1rem;font-weight:500}
a{color:inherit;text-underline-offset:3px}
ul{list-style:none;margin:0;padding:0}
li{display:flex;justify-content:space-between;gap:1rem;align-items:baseline;padding:.75rem 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
li span{color:var(--soft);font-size:.8125rem;white-space:nowrap}
dl{display:grid;grid-template-columns:auto 1fr;gap:.35rem 1.25rem;margin:0}
dt{color:var(--soft);font-size:.875rem}
dd{margin:0;overflow-wrap:anywhere}
form+p,form+a{margin-top:1.5rem}
dl{margin-top:1.25rem}
.hp{position:absolute;left:-9999px}
footer{padding:1.5rem;text-align:center;font-size:.75rem;color:var(--soft)}
`;

export function page(input: {
  lang: Lang;
  site: string;
  title: string;
  body: string;
  status?: number;
  headers?: Record<string, string>;
  script?: boolean;
}): Response {
  const w = WORDS[input.lang];
  return new Response(
    `<!doctype html>
<html lang="${input.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(input.title)} · ${esc(input.site)}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="ring" aria-hidden="true"></div>
<main>
<p class="who">${esc(input.site)}</p>
<h1>${esc(input.title)}</h1>
${input.body}
</main>
<footer>${esc(w.madeWith)} <a href="https://eolian.app" rel="noopener">Eolian</a></footer>
${input.script ? '<script src="/_circle/enter.js" defer></script>' : ''}
</body>
</html>`,
    { status: input.status ?? 200, headers: { ...PAGE_HEADERS, ...input.headers } },
  );
}

/** The link's secret travels after "#", so it is in no server log; this hands it to the form. */
export const ENTER_JS = `(()=>{const f=document.getElementById('enter');const t=location.hash.slice(1);if(f&&t){f.elements.token.value=t;history.replaceState(null,'',location.pathname);}})();`;

export const emailForm = (lang: Lang, to: string, label = WORDS[lang].send) => {
  const w = WORDS[lang];
  return `<form method="post" action="/_circle/signin">
<input type="hidden" name="to" value="${esc(to)}">
<input class="hp" name="_gotcha" tabindex="-1" autocomplete="off" aria-hidden="true">
<label for="email">${esc(w.email)}</label>
<input id="email" type="email" name="email" required autocomplete="email" maxlength="254">
<button>${esc(label)}</button>
</form>`;
};
