/** What a page of the live site points to. */
import { attrOf, decodeEntities, parseHtml, splice, walk, type Splice } from '../html';

export interface Page {
  path: string;
  html: string;
}

const HTTP = /^https?:\/\//i;

export function linksOf(html: string): { links: string[]; forms: string[] } {
  const links: string[] = [];
  const forms: string[] = [];
  walk(parseHtml(html), (el) => {
    const into = el.name === 'a' ? links : el.name === 'form' ? forms : null;
    if (!into) return true;
    const raw = attrOf(el, el.name === 'a' ? 'href' : 'action');
    const url = raw === undefined ? '' : decodeEntities(raw).trim();
    // An address too long to be a real one is not worth a row in the database.
    if (HTTP.test(url) && url.length <= 2000) into.push(url);
    return true;
  });
  return { links, forms };
}

/** Takes the link away from every `<a href="url">` and keeps what was inside it. */
export function unlink(html: string, url: string): string | null {
  const changes: Splice[] = [];
  walk(parseHtml(html), (el) => {
    if (el.name !== 'a' || !el.closed) return true;
    const href = attrOf(el, 'href');
    if (href === undefined || decodeEntities(href).trim() !== url) return true;
    changes.push({ start: el.start, end: el.openEnd, text: '' });
    changes.push({ start: el.closeStart, end: el.end, text: '' });
    return false;
  });
  return changes.length ? splice(html, changes) : null;
}
