/**
 * Touch styles live in one block inside the page itself, `<style data-eolian-touch>`: they
 * belong to that page only, travel with export and rollback, and any agent can read them.
 * Only this module writes the block, so it only has to read its own format back.
 */
import { anchor } from './anchor';
import { isTarget, isValue, PHONE_QUERY, WIDE_ONLY, WIDE_QUERY, type StyleRule } from './rules';

const BLOCK = /[ \t]*<style data-eolian-touch>([\s\S]*?)<\/style>\n?/i;
const LINE = /^(.+?) \{ (.*) \}$/;

type Sheet = Map<string, { target: string; phone: boolean; set: Map<string, string> }>;

function read(html: string): Sheet {
  const sheet: Sheet = new Map();
  let phone = false;
  for (const line of (BLOCK.exec(html)?.[1] ?? '').split('\n')) {
    const l = line.trim();
    if (l.startsWith('@media')) phone = l.includes(PHONE_QUERY);
    else if (l === '}') phone = false;
    else {
      const m = LINE.exec(l);
      if (!m || !isTarget(m[1])) continue;
      const key = `${phone} ${m[1]}`;
      const entry = sheet.get(key) ?? { target: m[1]!, phone, set: new Map<string, string>() };
      for (const declaration of m[2]!.split(';')) {
        const d = /^\s*([a-z-]+): (.+?) !important\s*$/.exec(declaration);
        if (d && isValue(d[2])) entry.set.set(d[1]!, d[2]!);
      }
      sheet.set(key, entry);
    }
  }
  return sheet;
}

function write(sheet: Sheet): string {
  const lines = (phone: boolean, wants: (prop: string) => boolean) =>
    [...sheet.values()]
      .filter((r) => r.phone === phone)
      .flatMap((r) => {
        const set = [...r.set].filter(([p]) => wants(p));
        if (set.length === 0) return [];
        return [`${r.target} { ${set.map(([p, v]) => `${p}: ${v} !important;`).join(' ')} }`];
      });
  const media = (query: string, rules: string[]) =>
    rules.length > 0 ? [`@media ${query} {`, ...rules.map((l) => `  ${l}`), '}'] : [];
  const all = [
    ...lines(false, (p) => !WIDE_ONLY.test(p)),
    // Sizes chosen on a big screen would break a phone, so they stay off it.
    ...media(
      WIDE_QUERY,
      lines(false, (p) => WIDE_ONLY.test(p)),
    ),
    ...media(
      PHONE_QUERY,
      lines(true, () => true),
    ),
  ];
  return all.length > 0 ? `<style data-eolian-touch>\n${all.join('\n')}\n</style>\n` : '';
}

export interface Styled {
  html: string;
  /** Old target to lasting target, for everything that was named by this save. */
  anchors: Record<string, string>;
}

/** Merge rules into the page. Rules must come from `cleanRules`. */
export function applyStyles(source: string, rules: StyleRule[]): Styled {
  const old = read(source);
  const { html, anchors } = anchor(source, [
    ...[...old.values()].map((r) => r.target),
    ...rules.map((r) => r.target),
  ]);
  const sheet: Sheet = new Map();
  const entryOf = (from: string, phone: boolean) => {
    const target = anchors[from] ?? from;
    const key = `${phone} ${target}`;
    const entry = sheet.get(key) ?? { target, phone, set: new Map<string, string>() };
    sheet.set(key, entry);
    return entry;
  };
  for (const r of old.values()) {
    const entry = entryOf(r.target, r.phone);
    for (const [prop, value] of r.set) entry.set.set(prop, value);
  }
  for (const rule of rules) {
    const entry = entryOf(rule.target, rule.phone === true);
    for (const [prop, value] of Object.entries(rule.set)) {
      if (value === null) entry.set.delete(prop);
      else entry.set.set(prop, value);
    }
  }
  const block = write(sheet);
  if (BLOCK.test(html)) return { html: html.replace(BLOCK, () => block), anchors };
  if (!block) return { html, anchors };
  // Last in <head>, so it follows the site's own style sheets.
  const at = /<\/head\s*>/i.exec(html) ?? /<\/body\s*>/i.exec(html);
  return {
    html: at ? html.slice(0, at.index) + block + html.slice(at.index) : html + block,
    anchors,
  };
}
