/**
 * Stylesheets of a moved site: every address they load is replaced, so that the copy asks the old
 * site and its hosts for nothing.
 */

// Comments and strings are matched first, so that "url(" written inside them stays text.
const TOKEN =
  /\/\*[\s\S]*?(?:\*\/|$)|@import\s+(?:url\(\s*)?(?:"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)'|([^\s;)"']+))\s*\)?|url\(\s*(?:"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)'|([^)"'\s]*))\s*\)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/gi;

/** `map` gets an absolute address and returns what to write instead; null removes the load. */
export type MapRef = (url: URL, kind: 'css' | 'file') => string | null;

const quoted = (s: string) =>
  `"${s.replace(/[\\"\n\r]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;

export function rewriteCss(css: string, base: URL, map: MapRef): string {
  const address = (ref: string, kind: 'css' | 'file'): string | null => {
    const clean = ref.replace(/\\(["'() ])/g, '$1').trim();
    if (!clean || clean.startsWith('#')) return clean;
    if (
      /^data:(image\/(png|jpe?g|gif|webp|avif|svg\+xml)|font\/|application\/(x-)?font)/i.test(clean)
    )
      return clean;
    let url: URL;
    try {
      url = new URL(clean, base);
    } catch {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return map(url, kind);
  };
  return (
    css
      .replace(TOKEN, (all, i1, i2, i3, u1, u2, u3) => {
        const imported = i1 ?? i2 ?? i3;
        if (imported !== undefined) {
          const to = address(imported, 'css');
          return to ? `@import ${quoted(to)}` : '@import "data:text/css,"';
        }
        const used = u1 ?? u2 ?? u3;
        if (used !== undefined) return `url(${quoted(address(used, 'file') ?? 'data:,')})`;
        return all;
      })
      // Old browsers ran code from stylesheets; nothing needs it.
      .replace(/expression\s*\(/gi, 'none(')
      .replace(/-moz-binding|behavior(?=\s*:)/gi, 'x-removed')
      // Keeps a stylesheet from ever closing its <style> element or opening a tag.
      .replace(/<(?=[A-Za-z/!?])/g, '\\3C ')
  );
}
