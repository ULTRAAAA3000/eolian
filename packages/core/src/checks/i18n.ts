import { startTags } from '../html';
import { languagesOf, strayLinks, translationStatus } from '../i18n';
import type { CheckFile, Finding } from './index';

const decoder = new TextDecoder();
const list = (items: string[]) =>
  items.slice(0, 5).join(', ') + (items.length > 5 ? ` and ${items.length - 5} more` : '');

/** C-017: the language versions of a site. Warnings only: a half-translated site still works. */
export async function translationFindings(
  files: CheckFile[],
  resolve: (from: string, ref: string) => string | null,
): Promise<Finding[]> {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const read = async (path: string) => decoder.decode(await byPath.get(path)!.bytes());
  if (!byPath.has('site.json')) return [];
  const languages = languagesOf(await read('site.json'));
  const out: Finding[] = [];
  const warn = (message: string, fix: string, path = 'site.json') =>
    out.push({ code: 'C-017', level: 'warn', path, message, fix });
  if (languages.invalid.length) {
    warn(
      `Not usable in "languages": ${list(languages.invalid)}.`,
      'List up to 10 language tags like "de" or "pt-BR".',
    );
  }
  if (!languages.others.length) return out;

  const paths = new Set(byPath.keys());
  const status = await translationStatus([...paths], read);
  for (const l of status.languages) {
    if (l.missing.length) {
      warn(
        `${l.name}: ${l.missing.length} page(s) not translated yet: ${list(l.missing.map((p) => p.source))}.`,
        'Call translation_status and write the missing pages.',
      );
    }
    for (const p of l.outdated.slice(0, 20)) {
      warn(
        `The ${l.name} translation is behind ${p.source}.`,
        'Call translation_status and update the translation.',
        p.path,
      );
    }
    for (const p of [...l.current, ...l.outdated].slice(0, 50)) {
      const html = await read(p.path);
      const root = startTags(html, 'html')[0]?.tag ?? '';
      const declared = /\slang\s*=\s*["']?([\w-]+)/i.exec(root)?.[1];
      if (declared && declared.split('-')[0] !== l.lang.split('-')[0]) {
        warn(
          `<html lang="${declared}"> on a ${l.name} page.`,
          `Set <html lang="${l.lang}">.`,
          p.path,
        );
      }
      const stray = strayLinks(html, p.path, paths, languages, resolve);
      if (stray.length) {
        warn(
          `Links leave the ${l.name} version although a translation exists: ${list(stray)}.`,
          `Point them to the pages in ${l.lang}/.`,
          p.path,
        );
      }
    }
  }
  return out;
}
