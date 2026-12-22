/** What serving a page needs from Circle. Kept here so core.ts stays readable. */
import { parseCollection } from '../collections';
import { candidates } from '../paths';
import { allowed, areaFor, type CircleArea, type Viewer } from './config';

/** A collection as this viewer may see it: items with a closed page are not listed anywhere. */
export function visibleCollection(
  json: string,
  areas: readonly CircleArea[],
  viewer: Viewer,
): string {
  if (!areas.length) return json;
  const doc = parseCollection(json);
  const base = doc?.pages?.path;
  if (!doc || !base) return json;
  const items = doc.items.filter((i) => allowed(areas, `${base}/${i.id}.html`, viewer));
  return items.length === doc.items.length ? json : JSON.stringify({ ...doc, items }, null, 2);
}

/** Addresses a request could be answered from, before anything is looked up. */
export function askedPaths(candidates: string[]): string[] {
  const out = [...candidates];
  const first = candidates[0];
  if (first?.toLowerCase().endsWith('.md')) {
    const stem = first.slice(0, -3);
    out.push(`${stem}.html`, `${stem}/index.html`);
  }
  return out;
}

/**
 * Whether an address may lead into a closed place, from the areas alone. The serving Worker asks
 * this before it looks into its shared cache.
 */
export const asksForClosed = (areas: readonly CircleArea[], requestPath: string): boolean =>
  areas.length > 0 && closedAmong(areas, askedPaths(candidates(requestPath))).length > 0;

export const closedAmong = (areas: readonly CircleArea[], paths: string[]) =>
  paths.filter((p) => areaFor(areas, p));

/** A closed answer is for one person: no cache keeps it and no other site can load it. */
export function privateHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {
    ...headers,
    'cache-control': 'private, no-store',
    'x-robots-tag': 'noindex, nofollow',
    'cross-origin-resource-policy': 'same-origin',
    'x-frame-options': 'SAMEORIGIN',
    // A stricter policy the answer already has (private files are sandboxed) stays.
    'content-security-policy': [headers['content-security-policy'], "frame-ancestors 'self'"]
      .filter(Boolean)
      .join('; '),
    'referrer-policy': 'same-origin',
    vary: 'Cookie, Accept',
  };
  delete out['access-control-allow-origin'];
  delete out.etag;
  return out;
}
