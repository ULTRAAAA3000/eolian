import { isUnsafeUrl } from './fields';

/**
 * The Markdown of article bodies, rendered to HTML. Raw HTML in the source is shown as text, so
 * content can never add scripts or markup of its own. Headings start at <h2>: the page's <h1>
 * belongs to the template.
 */

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const href = (url: string) => (isUnsafeUrl(url) ? '#' : url);

function inline(text: string): string {
  // Code spans and links are set aside first so that emphasis never reaches inside them.
  const held: string[] = [];
  const hold = (html: string) => `\u0000${held.push(html) - 1}\u0000`;
  // eslint-disable-next-line no-control-regex
  let s = esc(text.replace(/\u0000/g, ''));
  s = s.replace(/`([^`]+)`/g, (_, code: string) => hold(`<code>${code}</code>`));
  s = s.replace(/!\[([^[\]]*)\]\(([^()\s]{1,2000})\)/g, (_, alt: string, url: string) =>
    hold(`<img src="${href(url)}" alt="${alt}" loading="lazy">`),
  );
  s = s.replace(
    /\[([^[\]]+)\]\(((?:[^()\s]|\([^()\s]{0,200}\)){1,2000})\)/g,
    (_, label: string, url: string) => hold(`<a href="${href(url)}">${emphasis(label)}</a>`),
  );
  s = emphasis(s);
  // Held pieces may contain other held pieces (code inside a link label).
  // eslint-disable-next-line no-control-regex
  while (s.includes('\u0000')) s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => held[Number(i)]!);
  return s;
}

const emphasis = (s: string) =>
  s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');

const BLOCK = /^(#{1,6}\s|>|```|\s*([-*+]|\d{1,9}\.)\s|\s*(-{3,}|\*{3,})\s*$)/;

export function markdownToHtml(source: string, depth = 0): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    let m: RegExpExecArray | null;
    if (!line.trim()) i++;
    else if (line.startsWith('```')) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith('```'); i++) code.push(lines[i]!);
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    } else if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
      const level = Math.min(Math.max(m[1]!.length, 2), 6);
      out.push(`<h${level}>${inline(m[2]!.trim())}</h${level}>`);
      i++;
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push('<hr>');
      i++;
    } else if (line.startsWith('>')) {
      const quote: string[] = [];
      for (; i < lines.length && lines[i]!.startsWith('>'); i++)
        quote.push(lines[i]!.replace(/^>\s?/, ''));
      const body = quote.join('\n');
      out.push(
        `<blockquote>${depth < 3 ? markdownToHtml(body, depth + 1) : `<p>${inline(body)}</p>`}</blockquote>`,
      );
    } else if ((m = /^\s*([-*+]|\d{1,9}\.)\s+/.exec(line))) {
      const ordered = /\d/.test(m[1]!);
      const marker = ordered ? /^\s*\d{1,9}\.\s+/ : /^\s*[-*+]\s+/;
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const l = lines[i]!;
        if (marker.test(l)) items.push(l.replace(marker, ''));
        else if (/^\s+\S/.test(l) && items.length) items[items.length - 1] += ` ${l.trim()}`;
        else break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</${tag}>`);
    } else {
      const para = [line];
      for (i++; i < lines.length && lines[i]!.trim() && !BLOCK.test(lines[i]!); i++)
        para.push(lines[i]!);
      out.push(`<p>${inline(para.join('\n'))}</p>`);
    }
  }
  return out.join('\n');
}
