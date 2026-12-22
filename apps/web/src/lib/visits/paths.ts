import { SITEMAP } from '../site';

/** Pages of eolian.app whose visits are counted: the public ones and the way in. */
const COUNTED = new Set([...SITEMAP.map((p) => p.path), '/signup']);

/** "/pricing/" and "/pricing" are one page. Null for anything that is not counted. */
export function countedPath(pathname: string): string | null {
  const p = pathname.replace(/(.)\/+$/, '$1');
  return COUNTED.has(p) ? p : null;
}
