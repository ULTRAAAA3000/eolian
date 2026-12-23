/** Small changes Warden can write into a draft. Nothing is published by them. */
import {
  attrOf,
  isElement,
  parseHtml,
  setAttr,
  splice,
  walk,
  type Element,
  type Splice,
} from '../html';

/** Adds lang to the <html> tag; null when there is nothing to do. */
export function addLang(html: string, lang: string): string | null {
  const root = parseHtml(html);
  const el = root.children.find((c): c is Element => isElement(c) && c.name === 'html');
  if (!el) {
    // The <html> tag may be left out; a file without a doctype may be only a piece of a page.
    const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
    if (!doctype) return null;
    const at = doctype[0].length;
    return splice(html, [{ start: at, end: at, text: `\n<html lang="${lang}">` }]);
  }
  if (attrOf(el, 'lang')?.trim()) return null;
  return splice(html, [setAttr(html, el, 'lang', lang)]);
}

/** Takes the zoom lock out of the viewport tag. */
export function unlockZoom(html: string): string | null {
  const changes: Splice[] = [];
  walk(parseHtml(html), (el) => {
    if (el.name !== 'meta' || attrOf(el, 'name')?.toLowerCase() !== 'viewport') return true;
    const parts = (attrOf(el, 'content') ?? '')
      .split(/[,;]/)
      .map((p) => p.trim())
      .filter(Boolean);
    const kept = parts.filter((p) => {
      const [key, value] = p
        .toLowerCase()
        .split('=')
        .map((x) => x.trim());
      if (key === 'user-scalable') return value !== 'no' && value !== '0';
      if (key === 'maximum-scale') return Number(value) >= 2;
      return true;
    });
    // A page without a lock stays as it was written.
    if (kept.length < parts.length) changes.push(setAttr(html, el, 'content', kept.join(', ')));
    return true;
  });
  return changes.length ? splice(html, changes) : null;
}

/** Puts `block` at the end of the page's own footer, or of the body. */
export function addToFooter(html: string, block: string): string | null {
  let footer: Element | null = null;
  let body: Element | null = null;
  walk(parseHtml(html), (el) => {
    if (el.name === 'body' && el.closed) body = el;
    if (el.name === 'footer' && el.closed) footer = el;
    // The footer of an article or a quote is not the footer of the page.
    return !['article', 'blockquote', 'template', 'svg'].includes(el.name);
  });
  const el = (footer ?? body) as Element | null;
  if (!el) return null;
  return splice(html, [{ start: el.closeStart, end: el.closeStart, text: `${block}\n` }]);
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
<p>Use this form for an order you made with us. We will confirm by email what you sent and when we received it.</p>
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
