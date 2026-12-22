import { COLLECTION_NAME, isCollectionPath, type Item } from '../collections';
import { decodeEntities, findAll, pageMeta, parseHtml, textOf, type Element } from './html';
import { itemsOf, readSiteInfo, titleOf, type SiteInfo } from './info';
import { collectionGraph, jsonLdScript, kindOf, siteGraph } from './jsonld';
import { llmsTxt, pagePaths, pageUrl, robotsTxt, sitemapXml, type PageSummary } from './files';
import { toMarkdown } from './markdown';

export * from './files';
export * from './info';
export { injectJsonLd, jsonLdScript, kindOf } from './jsonld';
export { toMarkdown } from './markdown';
export { parseHtml, pageMeta, textOf, decodeEntities } from './html';

/** Bump when generated output changes, so cached copies are not reused. */
export const GEO_VERSION = 1;

/** Pages opened per request for titles and noindex: each one is a storage read. */
const MAX_PAGES_READ = 30;
const MAX_COLLECTIONS = 10;
/** Larger pages are served as HTML only. */
export const MAX_CONVERT_BYTES = 1_000_000;

export interface SiteSource {
  siteName: string;
  /** Paths of all files in the version being served. */
  paths: string[];
  read(path: string): Promise<string>;
  /** Public address of the site root, ending with "/". */
  baseUrl: string;
  /** Confirmed facts of the business, listed in llms.txt. */
  facts?: string[];
}

async function infoOf(src: SiteSource): Promise<SiteInfo> {
  const json = src.paths.includes('site.json') ? await src.read('site.json') : null;
  return readSiteInfo(json, src.siteName);
}

const collectionNames = (paths: string[]) =>
  paths
    .filter(isCollectionPath)
    .map((p) => p.slice('collections/'.length, -'.json'.length))
    .filter((n) => COLLECTION_NAME.test(n))
    .slice(0, MAX_COLLECTIONS);

async function summaries(src: SiteSource): Promise<PageSummary[]> {
  const out: PageSummary[] = [];
  for (const [i, path] of pagePaths(src.paths).entries()) {
    if (i >= MAX_PAGES_READ) {
      out.push({ path, title: '', description: '', noindex: false });
      continue;
    }
    const meta = pageMeta(parseHtml((await src.read(path)).slice(0, MAX_CONVERT_BYTES)));
    out.push({ path, title: meta.title, description: meta.description, noindex: meta.noindex });
  }
  return out;
}

export const GENERATED_FILES = ['llms.txt', 'sitemap.xml', 'robots.txt'] as const;
export type GeneratedFile = (typeof GENERATED_FILES)[number];

/** Content of a file the platform provides when the site has no file of its own at that path. */
export async function generatedFile(src: SiteSource, name: GeneratedFile): Promise<string> {
  const info = await infoOf(src);
  if (name === 'robots.txt') return robotsTxt(info, src.baseUrl);
  const pages = (await summaries(src)).filter((p) => !p.noindex);
  if (name === 'sitemap.xml') {
    return sitemapXml(
      pages.map((p) => p.path),
      src.baseUrl,
      info.languages,
    );
  }
  const collections = [];
  for (const n of collectionNames(src.paths)) {
    collections.push({ name: n, items: itemsOf(await src.read(`collections/${n}.json`)).length });
  }
  const home = pages.find((p) => p.path === 'index.html');
  return llmsTxt(
    info,
    info.description || home?.description || '',
    pages,
    collections,
    src.baseUrl,
    src.facts,
  );
}

const normal = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Collections that belong to a page: the page is named after the collection (menu.html,
 * faq/index.html), or its text shows at least half of the items. Markup must describe what the
 * page is about, so a collection is never attached to unrelated pages.
 */
async function collectionsOfPage(
  src: SiteSource,
  path: string,
  text: string,
): Promise<{ name: string; items: Item[]; shown: boolean }[]> {
  const page = path.replace(/(\/index)?\.html?$/i, '');
  const haystack = normal(text);
  const out = [];
  for (const name of collectionNames(src.paths)) {
    const items = itemsOf(await src.read(`collections/${name}.json`));
    const titles = items.map((i) => normal(titleOf(i))).filter(Boolean);
    const seen = titles.filter((t) => haystack.includes(t)).length;
    const shown = titles.length > 0 && seen * 2 >= titles.length;
    if (items.length && (page === name || shown)) out.push({ name, items, shown });
  }
  return out;
}

/** JSON-LD for a page that has none of its own, or '' when there is nothing true to say. */
export async function pageJsonLd(src: SiteSource, path: string, html: string): Promise<string> {
  if (html.length > MAX_CONVERT_BYTES || /application\/ld\+json/i.test(html)) return '';
  const root = parseHtml(html);
  const meta = pageMeta(root);
  if (meta.noindex || /(^|\/)404\.html?$/i.test(path)) return '';
  const info = await infoOf(src);
  const url = pageUrl(path, src.baseUrl);
  const graph = [];
  if (path === 'index.html') {
    graph.push(...siteGraph(info, info.description || meta.description, src.baseUrl));
  }
  for (const c of await collectionsOfPage(src, path, textOf(root))) {
    const kind = kindOf(c.name);
    const node = kind && collectionGraph(kind, c.items, info, url);
    if (node) graph.push(node);
  }
  return graph.length ? jsonLdScript(graph) : '';
}

/**
 * The page as Markdown. Data that scripts would render from a collection is missing from the
 * HTML, so a page named after a collection gets the items appended.
 */
export async function pageMarkdown(src: SiteSource, path: string, html: string): Promise<string> {
  const root: Element = parseHtml(html);
  let md = toMarkdown(root, pageUrl(path, src.baseUrl));
  const body = findAll(root, (e) => e.tag === 'body')[0] ?? root;
  for (const c of await collectionsOfPage(src, path, textOf(body))) {
    if (c.shown) continue;
    const lines = c.items.map((i) => {
      const extra = Object.entries(i)
        .filter(([k, v]) => !['id', 'title', 'name'].includes(k) && typeof v !== 'object')
        .map(([k, v]) => `${k}: ${decodeEntities(String(v)).replace(/\s+/g, ' ')}`);
      const title = titleOf(i) || i.id;
      return `- **${title.replace(/[*\n]/g, ' ')}**${extra.length ? ` (${extra.join('; ').replace(/[<>]/g, ' ')})` : ''}`;
    });
    md += `\n## ${c.name}\n\n${lines.join('\n')}\n`;
  }
  return md;
}

/** True when the Accept header asks for Markdown at least as much as for HTML. */
export function prefersMarkdown(accept: string | null | undefined): boolean {
  if (!accept) return false;
  const q = (type: string) => {
    for (const part of accept.split(',')) {
      const [media, ...params] = part.split(';').map((s) => s.trim().toLowerCase());
      if (media !== type) continue;
      const p = params.find((x) => x.startsWith('q='));
      return p ? Number(p.slice(2)) || 0 : 1;
    }
    return 0;
  };
  const md = q('text/markdown');
  return md > 0 && md >= q('text/html');
}
