/**
 * Touch styles live in one block inside the page itself, `<style data-eolian-touch>`: they
 * belong to that page only, travel with export and rollback, and any agent can read them.
 * Only this module writes the block, so it only has to read its own format back.
 */
import { isTarget, isValue, PHONE_QUERY, type StyleRule } from './rules';

const BLOCK = /[ \t]*<style data-eolian-touch>([\s\S]*?)<\/style>\n?/i;
const LINE = /^(phone )?(.+?) \{ (.*) \}$/;

type Sheet = Map<string, { target: string; phone: boolean; set: Map<string, string> }>;

function read(html: string): Sheet {
  const sheet: Sheet = new Map();
  let phone = false;
  for (const line of (BLOCK.exec(html)?.[1] ?? '').split('\n')) {
    const l = line.trim();
    if (l.startsWith('@media')) phone = true;
    else if (l === '}') phone = false;
    else {
      const m = LINE.exec(l);
      if (!m || !isTarget(m[2])) continue;
      const set = new Map<string, string>();
      for (const declaration of m[3]!.split(';')) {
        const d = /^\s*([a-z-]+): (.+?) !important\s*$/.exec(declaration);
        if (d && isValue(d[2])) set.set(d[1]!, d[2]!);
      }
      sheet.set(`${phone} ${m[2]}`, { target: m[2]!, phone, set });
    }
  }
  return sheet;
}

function write(sheet: Sheet): string {
  const lines = (phone: boolean) =>
    [...sheet.values()]
      .filter((r) => r.phone === phone && r.set.size > 0)
      .map(
        (r) => `${r.target} { ${[...r.set].map(([p, v]) => `${p}: ${v} !important;`).join(' ')} }`,
      );
  const all = lines(false);
  const narrow = lines(true);
  if (narrow.length > 0) all.push(`@media ${PHONE_QUERY} {`, ...narrow.map((l) => `  ${l}`), '}');
  return all.length > 0 ? `<style data-eolian-touch>\n${all.join('\n')}\n</style>\n` : '';
}

/** Merge rules into the page. Rules must come from `cleanRules`. */
export function applyStyles(html: string, rules: StyleRule[]): string {
  const sheet = read(html);
  for (const rule of rules) {
    const phone = rule.phone === true;
    const key = `${phone} ${rule.target}`;
    const entry = sheet.get(key) ?? { target: rule.target, phone, set: new Map<string, string>() };
    for (const [prop, value] of Object.entries(rule.set)) {
      if (value === null) entry.set.delete(prop);
      else entry.set.set(prop, value);
    }
    sheet.set(key, entry);
  }
  const block = write(sheet);
  if (BLOCK.test(html)) return html.replace(BLOCK, () => block);
  if (!block) return html;
  // Last in <head>, so it follows the site's own style sheets.
  const at = /<\/head\s*>/i.exec(html) ?? /<\/body\s*>/i.exec(html);
  return at ? html.slice(0, at.index) + block + html.slice(at.index) : html + block;
}
