import { startTags } from './html';
import { defineCollection, readCollection, type FileApi } from './collections';
import { CoreError } from './errors';
import type { Schema } from './fields';
import { isTemplatePath, type PagesConfig } from './pages-config';
import { escapeHtml } from './template';

/** A blog (or news) in one step: typed posts, list, post pages and RSS, styled like the site. */

export const BLOG_SCHEMA: Schema = {
  fields: {
    title: { type: 'text', required: true },
    date: { type: 'date', required: true },
    summary: { type: 'longtext' },
    body: { type: 'markdown', required: true },
    image: { type: 'image' },
    tags: { type: 'list' },
    author: { type: 'text' },
  },
};

const FALLBACK_STYLE =
  'body{font-family:system-ui,sans-serif;line-height:1.65;margin:0;color:#1d1d1f}a{color:inherit}';
const LAYOUT_STYLE =
  '.blog{box-sizing:border-box;max-width:42rem;margin:0 auto;padding:2rem 1.25rem 4rem}.blog img{max-width:100%;height:auto}.blog pre{overflow-x:auto}.blog h1{line-height:1.2;overflow-wrap:anywhere}.blog ul.posts{list-style:none;padding:0}.blog ul.posts li{margin:0 0 1.5rem}.blog blockquote{margin:1rem 0;padding-left:1rem;border-left:3px solid}';

function page(styles: string, main: string): string {
  return `<!doctype html>
<html lang="{{site.lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{page_title}}</title>
<meta name="description" content="{{page_description}}">
<link rel="canonical" href="{{canonical}}">
<style>${styles ? '' : FALLBACK_STYLE}${LAYOUT_STYLE}</style>
${styles}
</head>
<body>
<main class="blog">
<p><a href="{{root}}">{{site.name}}</a></p>
${main}
</main>
</body>
</html>
`;
}

const ITEM = `<article>
<h1>{{title}}</h1>
<p>{{#date}}<time datetime="{{date}}">{{date_label}}</time>{{/date}}{{#author}} · {{author}}{{/author}}</p>
{{#image}}<p><img src="{{image}}" alt=""></p>{{/image}}
{{{body}}}
{{#tags}}<a href="{{url}}">#{{name}}</a> {{/tags}}
</article>
<p><a href="{{list_url}}">All posts</a></p>`;

const LIST = `<h1>{{heading}}</h1>
{{^items}}<p>Nothing here yet.</p>{{/items}}
<ul class="posts">
{{#items}}<li>
<h2><a href="{{url}}">{{title}}</a></h2>
{{#date}}<time datetime="{{date}}">{{date_label}}</time>{{/date}}
<p>{{summary}}</p>
</li>{{/items}}
</ul>
<p>{{#prev_url}}<a href="{{prev_url}}">Newer</a>{{/prev_url}} {{#next_url}}<a href="{{next_url}}">Older</a>{{/next_url}}</p>`;

/** The home page's own stylesheets, rewritten so they load from /blog/<post> too. */
function stylesOf(home: string): string {
  const links = startTags(home, 'link')
    .map((t) => t.tag)
    .filter((tag) => /\brel\s*=\s*["']?stylesheet/i.test(tag))
    .map((tag) => /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1])
    .filter((h): h is string => !!h)
    .slice(0, 5);
  return links
    .map((h) => {
      const href = /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(h) ? h : `{{root}}${h.replace(/^\.?\//, '')}`;
      return `<link rel="stylesheet" href="${href.startsWith('{{') ? href : escapeHtml(href)}">`;
    })
    .join('\n');
}

export async function setupBlog(
  api: FileApi,
  siteId: string,
  input: { collection?: string; path?: string; title?: string } = {},
): Promise<{ collection: string; address: string; templates: string[] }> {
  const collection = input.collection ?? 'posts';
  const existing = await readCollection(api, siteId, collection);
  if (existing?.pages)
    throw new CoreError(
      'conflict',
      `"${collection}" already has pages at /${existing.pages.path}. Change its templates or use collection_define.`,
    );
  const path = input.path ?? (collection === 'posts' ? 'blog' : collection);
  const pages: PagesConfig = {
    path,
    item: `_templates/${collection}-item.html`,
    index: `_templates/${collection}-list.html`,
    sort: '-date',
    feed: true,
    title: input.title ?? path.charAt(0).toUpperCase() + path.slice(1),
  };

  const files = await api.listFiles(siteId, 'draft');
  const have = new Set(files.map((f) => f.path));
  const home = have.has('index.html')
    ? new TextDecoder().decode(await api.readFile(siteId, 'index.html', 'draft'))
    : '';
  const styles = stylesOf(home);
  // The owner's or agent's own templates are never overwritten.
  const ops = [
    { path: pages.item, html: page(styles, ITEM) },
    { path: pages.index!, html: page(styles, LIST) },
  ].filter((t) => !have.has(t.path));

  await defineCollection(api, siteId, collection, {
    // Posts that exist already keep whatever fields they have.
    schema: existing?.items.length ? undefined : BLOG_SCHEMA,
    pages,
  });
  if (ops.length) {
    await api.writeDraft(
      siteId,
      ops.map((t) => ({ path: t.path, content: new TextEncoder().encode(t.html) })),
    );
  }
  return {
    collection,
    address: `/${path}`,
    templates: [pages.item, pages.index!].filter(isTemplatePath),
  };
}
