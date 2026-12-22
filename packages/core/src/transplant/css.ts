/**
 * Stylesheets of a moved site: every address they load is replaced, so that the copy asks the old
 * site and its hosts for nothing. Read token by token, the way a browser does, because a search
 * for "url(" misses what a browser accepts: `\75rl(...)`, `@import"x"`, addresses in plain strings.
 * One pass, so a hostile stylesheet cannot make it slow.
 */

/** `map` gets an absolute address and returns what to write instead; null removes the load. */
export type MapRef = (url: URL, kind: 'css' | 'file') => string | null;

const quoted = (s: string) =>
  `"${s.replace(/[\\"\n\r\f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;

const NAME = /(?:[-\w\u0080-\uffff]|\\[0-9a-f]{1,6}[ \t\n]?|\\[^\n0-9a-f])+/iy;
const ESCAPE = /\\(?:([0-9a-f]{1,6})[ \t\n]?|(\n)|([\s\S]))/gi;

const unescape = (s: string) =>
  s.includes('\\')
    ? s.replace(ESCAPE, (_, hex?: string, newline?: string, char?: string) => {
        if (newline) return '';
        if (!hex) return char!;
        const code = parseInt(hex, 16);
        return code && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
      })
    : s;

const DATA = /^data:(image\/(png|jpe?g|gif|webp|avif|svg\+xml)|font\/|application\/(x-)?font)/i;

const web = (url: URL) => url.protocol === 'http:' || url.protocol === 'https:';

/** True for text that a browser would load from another host if it were used as an address. */
function leavesSite(text: string): boolean {
  if (!/[:/\\]/.test(text)) return false;
  return ['http://here.invalid/', 'https://here.invalid/'].some((base) => {
    try {
      const url = new URL(text, base);
      return web(url) && url.hostname !== 'here.invalid';
    } catch {
      return false;
    }
  });
}

export function rewriteCss(source: string, base: URL, map: MapRef): string {
  const css = source.replace(/\r\n?|\f/g, '\n').replace(/\0/g, '\ufffd');

  const address = (ref: string, kind: 'css' | 'file'): string | null => {
    const clean = ref.trim();
    if (!clean || clean.startsWith('#')) return clean;
    if (DATA.test(clean)) return clean;
    let url: URL;
    try {
      url = new URL(clean, base);
    } catch {
      return null;
    }
    return web(url) ? map(url, kind) : null;
  };

  let out = '';
  let copied = 0;
  const replace = (from: number, to: number, text: string) => {
    out += css.slice(copied, from) + text;
    copied = to;
  };
  const isSpace = (c: string | undefined) => c === ' ' || c === '\n' || c === '\t';
  const skipSpace = (at: number) => {
    while (isSpace(css[at])) at++;
    return at;
  };
  /** The string that starts at `at`, and where it ends. */
  const string = (at: number): { value: string; end: number } => {
    const quote = css[at];
    let i = at + 1;
    while (i < css.length && css[i] !== quote && css[i] !== '\n') i += css[i] === '\\' ? 2 : 1;
    const value = unescape(css.slice(at + 1, i));
    return { value, end: Math.min(css.length, css[i] === quote ? i + 1 : i) };
  };
  /** What stands in `url(...)`, from after the bracket. Null: the browser ignores it. */
  const inBrackets = (at: number): { value: string | null; end: number } => {
    let i = skipSpace(at);
    let value: string | null;
    if (css[i] === '"' || css[i] === "'") {
      ({ value, end: i } = string(i));
    } else {
      const from = i;
      while (i < css.length && css[i] !== ')' && !isSpace(css[i])) i += css[i] === '\\' ? 2 : 1;
      const raw = css.slice(from, i);
      value = /["'(]/.test(raw.replace(/\\[\s\S]/g, '')) ? null : unescape(raw);
    }
    i = skipSpace(i);
    if (i < css.length && css[i] !== ')') {
      value = null;
      while (i < css.length && css[i] !== ')') i += css[i] === '\\' ? 2 : 1;
    }
    return { value, end: Math.min(css.length, i + 1) };
  };

  /** The at-rule whose address is still to come. */
  let rule: 'import' | 'namespace' | null = null;
  /** Depth inside `[...]`: strings of attribute selectors are compared, never loaded. */
  let square = 0;
  const load = (from: number, to: number, value: string | null) => {
    if (rule === 'namespace') {
      // A name that looks like an address. Nothing is loaded from it.
    } else if (rule === 'import') {
      const target = value === null ? null : address(value, 'css');
      replace(
        from,
        to,
        `${target ? quoted(target) : '"data:text/css,"'}${/[-\w\\]/.test(css[to] ?? '') ? ' ' : ''}`,
      );
    } else {
      const target = value === null ? null : address(value, 'file');
      replace(from, to, `url(${quoted(target ?? 'data:,')})`);
    }
    rule = null;
  };

  for (let i = 0; i < css.length;) {
    const c = css[i]!;
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 2;
      continue;
    }
    if (isSpace(c)) {
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      const { value, end } = string(i);
      if (rule) load(i, end, value);
      else if (!square && leavesSite(value)) {
        // image-set("...") takes a plain string, also by way of a variable.
        replace(i, end, quoted(address(value, 'file') ?? ''));
      }
      i = end;
      continue;
    }
    NAME.lastIndex = c === '@' ? i + 1 : i;
    const raw = NAME.exec(css)?.[0];
    if (!raw) {
      if (c === '[') square++;
      else if (c === ']') square = Math.max(0, square - 1);
      else if (c === '{' || c === '}' || c === ';') square = 0;
      rule = null;
      i++;
      continue;
    }
    const end = NAME.lastIndex;
    const name = unescape(raw).toLowerCase();
    if (c === '@') {
      rule = name === 'import' || name === 'namespace' ? name : null;
      // Written plainly, with the space that a replaced address may need.
      const next = rule ? skipSpace(end) : end;
      if (rule) replace(i, next, `@${rule} `);
      i = next;
      continue;
    }
    if (css[end] === '(' && (name === 'url' || name === 'src')) {
      const inside = inBrackets(end + 1);
      load(i, inside.end, inside.value);
      i = inside.end;
      continue;
    }
    // "@namespace svg url(...)": the prefix comes first.
    if (rule === 'import') rule = null;
    // Old browsers ran code from stylesheets; nothing needs it.
    if (name === 'expression' && css[skipSpace(end)] === '(') replace(i, end, 'none');
    else if (/^(-moz-binding|behavior)$/.test(name) && css[skipSpace(end)] === ':')
      replace(i, end, 'x-removed');
    i = end;
  }
  out += css.slice(copied);
  // Keeps a stylesheet from ever closing its <style> element or opening a tag.
  return out.replace(/<(?=[A-Za-z/!?])/g, '\\3C ');
}
