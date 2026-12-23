/** Small changes Warden can write into a draft. Nothing is published by them. */
import { attrOf, isElement, parseHtml, setAttr, splice, walk, type Element } from '../html';

/** Adds lang to the <html> tag; null when there is nothing to do. */
export function addLang(html: string, lang: string): string | null {
  const root = parseHtml(html);
  const el = root.children.find((c): c is Element => isElement(c) && c.name === 'html');
  if (!el || attrOf(el, 'lang')?.trim()) return null;
  return splice(html, [setAttr(html, el, 'lang', lang)]);
}

/** Takes the zoom lock out of the viewport tag. */
export function unlockZoom(html: string): string | null {
  let target: Element | null = null;
  walk(parseHtml(html), (el) => {
    if (el.name === 'meta' && attrOf(el, 'name')?.toLowerCase() === 'viewport') target = el;
    return true;
  });
  if (!target) return null;
  const el: Element = target;
  const content = attrOf(el, 'content') ?? '';
  const kept = content
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter((p) => {
      const [key, value] = p
        .toLowerCase()
        .split('=')
        .map((x) => x.trim());
      if (key === 'user-scalable') return value !== 'no' && value !== '0';
      if (key === 'maximum-scale') return Number(value) >= 2;
      return !!p;
    })
    .join(', ');
  return kept === content ? null : splice(html, [setAttr(html, el, 'content', kept)]);
}

/** Puts `block` just before the last </footer>, or before </body>. */
export function addToFooter(html: string, block: string): string | null {
  const lower = html.toLowerCase();
  let at = lower.lastIndexOf('</footer>');
  if (at < 0) at = lower.lastIndexOf('</body>');
  if (at < 0) return null;
  return splice(html, [{ start: at, end: at, text: `${block}\n` }]);
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The withdrawal form of the EU rule: a page, and a "Confirm withdrawal" button on it. */
export function withdrawPage(action: string, siteName: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Withdraw from contract - ${esc(siteName)}</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:1.5rem}
label{display:block;margin:1rem 0 0}
input,textarea{box-sizing:border-box;width:100%;padding:.6rem;font:inherit}
button{margin-top:1.25rem;padding:.8rem 1.2rem;font:inherit;font-weight:600}
</style>
</head>
<body>
<main>
<h1>Withdraw from contract</h1>
<p>Fill this in to withdraw from an order you made with us. We will confirm by email that we received it.</p>
<form method="post" action="${esc(action)}">
<label>Your name<input name="name" autocomplete="name" required></label>
<label>Your email, for the confirmation<input type="email" name="email" autocomplete="email" required></label>
<label>Order number or date and what you ordered<textarea name="order" rows="3" required></textarea></label>
<input type="text" name="_gotcha" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px">
<button type="submit">Confirm withdrawal</button>
</form>
<p><a href="/">Back to the site</a></p>
</main>
</body>
</html>
`;
}
