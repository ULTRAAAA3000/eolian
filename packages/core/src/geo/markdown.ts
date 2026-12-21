import { findAll, pageMeta, type Element, type Node } from './html';

/** Page chrome and controls that carry no content for a reader of the text. */
const SKIP = new Set(
  'script style template noscript svg canvas iframe nav head title input select textarea button dialog'.split(
    ' ',
  ),
);
const BLOCK = new Set(
  'address article aside body dd details div dl dt fieldset figcaption figure footer form header html main p section summary'.split(
    ' ',
  ),
);

/** Characters that would turn plain text into Markdown syntax. */
const escapeText = (t: string) => t.replace(/([\\`*[\]<>])/g, '\\$1');

export function absoluteUrl(href: string, base: string | undefined): string {
  const h = href.trim();
  if (!base) return h;
  try {
    return new URL(h, base).toString();
  } catch {
    return h;
  }
}

const linkTarget = (href: string) => href.replace(/[\s()<>]/g, (c) => encodeURIComponent(c));

function render(node: Node, base: string | undefined): string {
  if (typeof node === 'string') return escapeText(node.replace(/\s+/g, ' '));
  const { tag, attrs } = node;
  if (SKIP.has(tag) || 'hidden' in attrs || attrs['aria-hidden'] === 'true') return '';
  const inner = () => node.children.map((c) => render(c, base)).join('');
  const block = (s: string) => `\n\n${s}\n\n`;
  const wrap = (mark: string) => {
    const s = inner();
    const t = s.trim();
    if (!t) return s;
    return `${/^\s/.test(s) ? ' ' : ''}${mark}${t}${mark}${/\s$/.test(s) ? ' ' : ''}`;
  };
  switch (tag) {
    case 'br':
      return '\n';
    case 'hr':
      return block('---');
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return block(`${'#'.repeat(Number(tag[1]))} ${oneLine(inner())}`);
    case 'strong':
    case 'b':
      return wrap('**');
    case 'em':
    case 'i':
      return wrap('*');
    case 'code':
      return `\`${rawText(node).replace(/`/g, "'")}\``;
    case 'pre':
      return block(
        `\`\`\`\n${rawText(node)
          .replace(/```/g, "'''")
          .replace(/^\n+|\s+$/g, '')}\n\`\`\``,
      );
    case 'a': {
      const s = oneLine(inner());
      const href = attrs.href ?? '';
      if (!s) return '';
      if (!href || href.startsWith('#') || /^\s*(javascript|data):/i.test(href)) return s;
      return `[${s}](${linkTarget(absoluteUrl(href, base))})`;
    }
    case 'img': {
      const alt = (attrs.alt ?? '').trim();
      const src = attrs.src ?? '';
      if (!alt || !src || /^\s*data:/i.test(src)) return alt ? escapeText(alt) : '';
      return `![${escapeText(alt)}](${linkTarget(absoluteUrl(src, base))})`;
    }
    case 'ul':
    case 'ol': {
      let n = 0;
      const items = node.children
        .filter((c): c is Element => typeof c !== 'string' && c.tag === 'li')
        .map((li) => {
          const body = tidy(li.children.map((c) => render(c, base)).join('')).replace(
            /\n\n/g,
            '\n',
          );
          if (!body) return '';
          const bullet = tag === 'ol' ? `${++n}.` : '-';
          return `${bullet} ${body.replace(/\n/g, '\n' + ' '.repeat(bullet.length + 1))}`;
        })
        .filter(Boolean);
      return block(items.join('\n'));
    }
    case 'blockquote':
      return block(tidy(inner()).replace(/^/gm, '> '));
    case 'table': {
      const rows = findAll(node, (e) => e.tag === 'tr').map((tr) =>
        tr.children
          .filter((c): c is Element => typeof c !== 'string' && (c.tag === 'td' || c.tag === 'th'))
          .map((c) =>
            oneLine(c.children.map((x) => render(x, base)).join('')).replace(/\|/g, '\\|'),
          ),
      );
      const width = Math.max(0, ...rows.map((r) => r.length));
      if (width === 0) return block(inner());
      const line = (r: string[]) =>
        `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`;
      const [head, ...rest] = rows;
      return block(
        [line(head!), line(Array<string>(width).fill('---')), ...rest.map(line)].join('\n'),
      );
    }
    default:
      return BLOCK.has(tag) ? block(inner()) : inner();
  }
}

function rawText(n: Node): string {
  return typeof n === 'string' ? n : n.children.map(rawText).join('');
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Collapse the blank lines and stray spaces that block wrappers leave behind. */
function tidy(s: string): string {
  let fence = false;
  const out: string[] = [];
  for (const line of s.split('\n')) {
    if (line.trimStart().startsWith('```')) {
      fence = !fence;
      out.push(line.trim());
      continue;
    }
    if (fence) {
      out.push(line);
      continue;
    }
    // Keep list indentation, drop the single spaces left over from source formatting.
    const t = line.replace(/[ \t]+$/, '').replace(/^ (?! )/, '');
    const clean = /^\s*$/.test(t) ? '' : t.replace(/(\S) {2,}/g, '$1 ');
    if (clean === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
    out.push(clean);
  }
  return out.join('\n').trim();
}

const yaml = (v: string) => JSON.stringify(v.replace(/\s+/g, ' ').trim());

/** The page as Markdown with a short front matter block. `url` makes links absolute. */
export function toMarkdown(root: Element, url?: string): string {
  const meta = pageMeta(root);
  const front = [
    meta.title ? `title: ${yaml(meta.title)}` : '',
    meta.description ? `description: ${yaml(meta.description)}` : '',
    url ? `url: ${yaml(url)}` : '',
  ].filter(Boolean);
  const body = tidy(render(root, url));
  return `${front.length ? `---\n${front.join('\n')}\n---\n\n` : ''}${body}\n`;
}
