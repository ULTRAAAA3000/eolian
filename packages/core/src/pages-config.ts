/** The "pages" key of a collection file: which addresses its items get. */
export interface PagesConfig {
  /** Address of the list, without slashes at the ends: "blog" serves /blog and /blog/<id>. */
  path: string;
  /** Template of one item, a file under _templates/. */
  item: string;
  /** Template of the list (also used for tag pages). Optional: without it there is no list. */
  index?: string;
  /** Field to order by, "-date" for newest first. */
  sort?: string;
  perPage?: number;
  /** Publish an RSS feed at /<path>/feed.xml. */
  feed?: boolean;
  /** Title of the list page and of the feed. */
  title?: string;
  description?: string;
}

export const TEMPLATE_DIR = '_templates/';
export const isTemplatePath = (path: string) => path.startsWith(TEMPLATE_DIR);
/** Ids that would collide with the list's own addresses. */
export const RESERVED_IDS = new Set(['index', 'page', 'tags', 'feed']);

const PAGE_PATH = /^[a-z0-9][a-z0-9-]{0,39}(\/[a-z0-9][a-z0-9-]{0,39})?$/;
const TEMPLATE = /^_templates\/[A-Za-z0-9_-]{1,60}\.html$/;
const KEYS = ['path', 'item', 'index', 'sort', 'perPage', 'feed', 'title', 'description'];

export function pagesError(v: unknown): string | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return '"pages" must be an object.';
  const o = v as Record<string, unknown>;
  const extra = Object.keys(o).find((k) => !KEYS.includes(k));
  if (extra) return `"pages.${extra}" is not a setting. Settings: ${KEYS.join(', ')}.`;
  if (typeof o.path !== 'string' || !PAGE_PATH.test(o.path) || o.path === 'collections')
    return '"pages.path" must be a short lowercase address such as "blog".';
  for (const k of ['item', 'index'] as const) {
    if (k === 'index' && o[k] === undefined) continue;
    if (typeof o[k] !== 'string' || !TEMPLATE.test(o[k] as string))
      return `"pages.${k}" must be a template file such as "_templates/post.html".`;
  }
  if (o.sort !== undefined && !/^-?[A-Za-z][A-Za-z0-9_]{0,39}$/.test(String(o.sort)))
    return '"pages.sort" must be a field name, with "-" in front for newest first.';
  if (
    o.perPage !== undefined &&
    !(Number.isInteger(o.perPage) && (o.perPage as number) >= 1 && (o.perPage as number) <= 100)
  )
    return '"pages.perPage" must be a number from 1 to 100.';
  if (o.feed !== undefined && typeof o.feed !== 'boolean')
    return '"pages.feed" must be true or false.';
  for (const k of ['title', 'description'] as const) {
    if (o[k] !== undefined && (typeof o[k] !== 'string' || (o[k] as string).length > 300))
      return `"pages.${k}" must be text up to 300 characters.`;
  }
  return null;
}
