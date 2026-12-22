/**
 * The "Made with Eolian" line under claimed sites. Added when a page is served, never written
 * into the site's files, and the owner can switch it off (core.setBadge). Unclaimed sites carry
 * the report line instead.
 *
 * It takes the page's own text colour, so it reads on light and dark sites alike. The markup sits
 * at the end of <body>; the script then moves it after <body>, because inside a body laid out as
 * a row or a grid (a centred card) it would become one more column next to the content. It stays
 * where it is when the body is shorter than what it holds, or it would land on top of the text.
 */
const MOVE = `(function(){var e=document.currentScript.previousElementSibling,b=document.body;if(!e||!b||b.scrollHeight>b.offsetHeight+1)return;e.style.setProperty('color',getComputedStyle(b).color,'important');document.documentElement.appendChild(e)})()`;

const STYLE = [
  'all:initial',
  'display:block',
  'visibility:visible',
  'clear:both',
  'grid-column:1/-1',
  'padding:14px 16px',
  'color:inherit',
  'font:12px/1.5 system-ui,sans-serif',
  'text-align:center',
]
  .map((rule) => `${rule}!important`)
  .join(';');

export function injectBadge(html: string, href: string): string {
  const url = href.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const badge = `<div data-eolian-badge style="${STYLE}"><a href="${url}" target="_blank" rel="noopener" style="all:unset;cursor:pointer;opacity:.65">Made with Eolian</a></div><script>${MOVE}</script>`;
  const end = html.toLowerCase().lastIndexOf('</body>');
  return end === -1 ? html + badge : html.slice(0, end) + badge + html.slice(end);
}
