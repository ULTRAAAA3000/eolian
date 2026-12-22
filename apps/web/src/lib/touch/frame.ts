import script from './frame-script.js?raw';

/** Adds the Design mode script at the start of <head>, ahead of the text editor's listeners. */
export function touchDocument(page: string): string {
  const tag = `<script>${script}</script>`;
  const head = /<head(\s[^>]*)?>/i.exec(page) ?? /<!doctype[^>]*>/i.exec(page);
  const at = head ? head.index + head[0].length : 0;
  return page.slice(0, at) + tag + page.slice(at);
}
