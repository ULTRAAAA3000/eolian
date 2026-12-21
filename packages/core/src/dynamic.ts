import {
  collectionPath,
  isCollectionPath,
  parseCollection,
  publicItems,
  COLLECTION_NAME,
} from './collections';
import type { CollectionDoc, Item } from './collections';
import { shortHash } from './hash';
import { collectionGraph, injectJsonLd, jsonLdScript, kindOf } from './geo/jsonld';
import { readSiteInfo, str, titleOf, type SiteInfo } from './geo/info';
import { markdownToHtml } from './markdown-html';
import { TEMPLATE_DIR, type PagesConfig } from './pages-config';
import { escapeHtml, renderTemplate, TemplateError } from './template';
import { transliterate } from './translit';

/**
 * Pages built from collections. Nothing is generated ahead of time: a page is rendered from its
 * template and items when it is asked for, so drafts, preview, publish and rollback need no
 * build step. Export renders them all into plain files. A real file at the same address wins.
 */

export interface DynamicSource {
  siteName: string;
  /** Files of the version being rendered. */
  paths: string[];
  read(path: string): Promise<string>;
  /** Public address of the site root, ending with "/". Without it addresses are root-relative. */
  baseUrl?: string;
}

export interface DynamicPage {
  /** Virtual file path, e.g. "blog/my-post.html". */
  path: string;
  collection: string;
  template: string | null;
  render(): Promise<string>;
}

export interface DynamicSite {
  pages: Map<string, DynamicPage>;
  problems: string[];
}

const MAX_COLLECTIONS = 10;
const DEFAULT_PER_PAGE = 20;
const FEED_ITEMS = 30;
const DATE_KEYS = ['date', 'published', 'publishedAt'];
const IMAGE_KEYS = ['image', 'photo', 'cover'];

/** Stylesheets, templates, collections and site.json: what a built page depends on. */
export const dynamicInput = (path: string) =>
  path === 'site.json' || path.startsWith(TEMPLATE_DIR) || isCollectionPath(path);

async function loadCollections(src: DynamicSource): Promise<Map<string, CollectionDoc>> {
  const out = new Map<string, CollectionDoc>();
  for (const path of src.paths.filter(isCollectionPath).slice(0, MAX_COLLECTIONS * 2)) {
    const name = path.slice('collections/'.length, -'.json'.length);
    if (!COLLECTION_NAME.test(name)) continue;
    const doc = parseCollection(await src.read(collectionPath(name)));
    if (doc) out.set(name, doc);
  }
  return out;
}

const compare = (sort: string) => {
  const desc = sort.startsWith('-');
  const key = desc ? sort.slice(1) : sort;
  return (a: Item, b: Item) => {
    const [x, y] = [a[key], b[key]];
    const n =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x ?? '').localeCompare(String(y ?? ''));
    return desc ? -n : n;
  };
};

const dateOf = (item: Item): string => {
  for (const k of DATE_KEYS) {
    const v = item[k];
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v;
  }
  return '';
};

function dateLabel(date: string, lang: string): string {
  if (!date) return '';
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  const format = (l: string) =>
    new Intl.DateTimeFormat(l, { dateStyle: 'long', timeZone: 'UTC' }).format(d);
  try {
    return format(lang || 'en-GB');
  } catch {
    return date.slice(0, 10);
  }
}

/** A short plain-text summary of an item, for meta descriptions, lists and feeds. */
export function summaryOf(item: Item): string {
  const given = str(item.summary ?? item.excerpt ?? item.description, 300);
  if (given) return given;
  const body = typeof item.body === 'string' ? item.body : '';
  const html = markdownToHtml(body.slice(0, 2000));
  // The opening paragraph reads better than headings and list entries run together.
  const plain = (/<p>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? html)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > 160 ? `${plain.slice(0, 157).replace(/\s+\S*$/, '')}...` : plain;
}

const tagSlug = (tag: string) => transliterate(tag).slice(0, 40) || `t-${shortHash(tag)}`;

const tagsOf = (item: Item): string[] =>
  Array.isArray(item.tags)
    ? item.tags.filter((t): t is string => typeof t === 'string' && !!t.trim()).slice(0, 20)
    : [];

interface Ctx {
  root: string;
  abs: (path: string) => string;
  info: SiteInfo;
  docs: Map<string, CollectionDoc>;
}

/** Values of an item as templates see them. `depth` stops links between items after one step. */
function viewOf(ctx: Ctx, doc: CollectionDoc, item: Item, depth = 0): Record<string, unknown> {
  const local = (v: string) => (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(v) ? v : `${ctx.root}${v}`);
  const base = doc.pages ? `${ctx.root}${doc.pages.path}` : '';
  const view: Record<string, unknown> = { ...item };
  for (const [name, value] of Object.entries(item)) {
    const type = doc.schema?.fields[name]?.type;
    if (typeof value === 'string' && value && (type === 'image' || IMAGE_KEYS.includes(name)))
      view[name] = local(value);
    const to = doc.schema?.fields[name]?.to;
    if (to && (type === 'ref' || type === 'refs') && depth === 0) {
      const target = ctx.docs.get(to);
      const find = (id: unknown) => {
        const hit = target && publicItems(target.items).find((i) => i.id === id);
        return hit ? viewOf(ctx, target, hit, 1) : null;
      };
      view[name] = Array.isArray(value) ? value.map(find).filter(Boolean) : find(value);
    }
  }
  const date = dateOf(item);
  return {
    ...view,
    title: titleOf(item) || item.id,
    summary: summaryOf(item),
    url: base ? `${base}/${item.id}` : '',
    date_label: dateLabel(date, ctx.info.lang),
    tags: tagsOf(item).map((name) => ({
      name,
      url: doc.pages?.index ? `${base}/tags/${tagSlug(name)}` : '',
    })),
  };
}

function articleLd(ctx: Ctx, item: Item, url: string): string {
  const image = str(item.image ?? item.cover, 500);
  const date = dateOf(item);
  return jsonLdScript([
    {
      '@type': 'BlogPosting',
      headline: titleOf(item) || item.id,
      url,
      mainEntityOfPage: url,
      ...(summaryOf(item) ? { description: summaryOf(item) } : {}),
      ...(date ? { datePublished: date } : {}),
      ...(image ? { image: new URL(image, ctx.abs('')).toString() } : {}),
      ...(str(item.author, 120)
        ? { author: { '@type': 'Person', name: str(item.author, 120) } }
        : {}),
      publisher: { '@type': 'Organization', name: ctx.info.name },
    },
  ]);
}

function withHead(html: string, extra: string): string {
  const at = html.search(/<\/head\s*>/i);
  return at === -1 ? html : html.slice(0, at) + extra + html.slice(at);
}

function feedXml(ctx: Ctx, pages: PagesConfig, title: string, items: Item[]): string {
  const link = (p: string) => escapeHtml(ctx.abs(p));
  const entries = items.slice(0, FEED_ITEMS).map((i) => {
    const date = dateOf(i);
    const url = link(`${pages.path}/${i.id}`);
    return [
      '    <item>',
      `      <title>${escapeHtml(titleOf(i) || i.id)}</title>`,
      `      <link>${url}</link>`,
      `      <guid>${url}</guid>`,
      date ? `      <pubDate>${new Date(date.replace(' ', 'T')).toUTCString()}</pubDate>` : '',
      `      <description>${escapeHtml(summaryOf(i))}</description>`,
      '    </item>',
    ]
      .filter(Boolean)
      .join('\n');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '  <channel>',
    `    <title>${escapeHtml(title)}</title>`,
    `    <link>${link(pages.path)}</link>`,
    `    <description>${escapeHtml(pages.description || ctx.info.description || title)}</description>`,
    ...(ctx.info.lang ? [`    <language>${escapeHtml(ctx.info.lang)}</language>`] : []),
    ...entries,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

/** Every address the collections of a site create, each with a way to render it. */
export async function dynamicSite(src: DynamicSource): Promise<DynamicSite> {
  const pages = new Map<string, DynamicPage>();
  const problems: string[] = [];
  const docs = await loadCollections(src);
  const withPages = [...docs].filter(([, d]) => d.pages).slice(0, MAX_COLLECTIONS);
  if (!withPages.length) return { pages, problems };

  const info = readSiteInfo(
    src.paths.includes('site.json') ? await src.read('site.json') : null,
    src.siteName,
  );
  const root = src.baseUrl ? new URL(src.baseUrl).pathname : '/';
  const ctx: Ctx = {
    root,
    abs: (p) => (src.baseUrl ? new URL(p, src.baseUrl).toString() : `${root}${p}`),
    info,
    docs,
  };
  const files = new Set(src.paths);
  const taken = new Map<string, string>();

  for (const [name, doc] of withPages) {
    const cfg = doc.pages!;
    const other = taken.get(cfg.path);
    if (other) {
      problems.push(`Collections "${other}" and "${name}" both use the address /${cfg.path}.`);
      continue;
    }
    taken.set(cfg.path, name);
    for (const t of [cfg.item, cfg.index]) {
      if (t && !files.has(t))
        problems.push(`Collection "${name}" needs the template ${t}, which is missing.`);
    }

    const items = publicItems(doc.items);
    if (cfg.sort) items.sort(compare(cfg.sort));
    const listTitle = cfg.title || name.charAt(0).toUpperCase() + name.slice(1);
    const feed = cfg.feed ? `${cfg.path}/feed.xml` : '';
    const globals = (canonical: string, pageTitle: string, description: string) => ({
      site: { name: info.name, description: info.description, lang: info.lang || 'en' },
      root,
      canonical: ctx.abs(canonical),
      page_title: pageTitle,
      page_description: description,
      list_url: cfg.index ? `${root}${cfg.path}` : root,
      list_title: cfg.index ? listTitle : info.name,
      feed_url: feed ? `${root}${feed}` : '',
    });
    const alternate = feed
      ? `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(listTitle)}" href="${escapeHtml(`${root}${feed}`)}">`
      : '';
    const finish = (html: string) =>
      alternate && !/application\/rss\+xml/i.test(html) ? withHead(html, alternate) : html;

    const add = (path: string, template: string | null, render: () => Promise<string>) => {
      if (!files.has(path)) pages.set(path, { path, collection: name, template, render });
    };
    const fill = async (template: string, data: Record<string, unknown>) => {
      if (!files.has(template)) throw new TemplateError(`Missing template ${template}.`);
      return renderTemplate(await src.read(template), data, root);
    };

    for (const item of items) {
      const address = `${cfg.path}/${item.id}`;
      add(`${address}.html`, cfg.item, async () => {
        const view = viewOf(ctx, doc, item);
        let html = await fill(cfg.item, {
          ...view,
          ...globals(address, `${view.title as string} | ${info.name}`, view.summary as string),
        });
        if (!/application\/ld\+json/i.test(html)) {
          const kind = kindOf(name);
          const graph =
            kind && kind !== 'article' && collectionGraph(kind, [item], info, ctx.abs(address));
          const ld =
            kind === 'article'
              ? articleLd(ctx, item, ctx.abs(address))
              : graph
                ? jsonLdScript([graph])
                : '';
          if (ld) html = injectJsonLd(html, ld);
        }
        return finish(html);
      });
    }

    if (cfg.index) {
      const list = (
        base: string,
        subset: Item[],
        heading: string,
        tag: string,
        paginate: boolean,
      ) => {
        const per = paginate ? (cfg.perPage ?? DEFAULT_PER_PAGE) : subset.length || 1;
        const count = paginate ? Math.max(1, Math.ceil(subset.length / per)) : 1;
        for (let n = 1; n <= count; n++) {
          const address = n === 1 ? base : `${base}/page/${n}`;
          const path = n === 1 ? `${base}/index.html` : `${address}.html`;
          add(path, cfg.index!, async () =>
            finish(
              await fill(cfg.index!, {
                ...globals(
                  address,
                  `${heading}${n > 1 ? `, page ${n}` : ''} | ${info.name}`,
                  cfg.description || `${heading} from ${info.name}`,
                ),
                heading,
                tag,
                items: subset.slice((n - 1) * per, n * per).map((i) => viewOf(ctx, doc, i)),
                prev_url:
                  n === 1 ? '' : n === 2 ? `${root}${base}` : `${root}${base}/page/${n - 1}`,
                next_url: n < count ? `${root}${base}/page/${n + 1}` : '',
              }),
            ),
          );
        }
      };
      list(cfg.path, items, listTitle, '', true);
      const tags = new Map<string, { name: string; items: Item[] }>();
      for (const item of items) {
        for (const tag of new Set(tagsOf(item))) {
          const slug = tagSlug(tag);
          const entry = tags.get(slug) ?? { name: tag, items: [] };
          if (!entry.items.includes(item)) entry.items.push(item);
          tags.set(slug, entry);
        }
      }
      for (const [slug, t] of tags)
        list(`${cfg.path}/tags/${slug}`, t.items, `${listTitle}: ${t.name}`, t.name, false);
    }
    if (feed) add(feed, null, async () => feedXml(ctx, cfg, `${info.name}: ${listTitle}`, items));
  }
  return { pages, problems };
}
