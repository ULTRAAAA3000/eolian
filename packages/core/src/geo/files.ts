import { languageName, variantsOf, type Languages } from '../i18n';
import { isTemplatePath } from '../pages-config';
import type { SiteInfo } from './info';

/** Crawlers that build AI search results or fetch a page because a person asked an assistant. */
export const AI_SEARCH_AGENTS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'MistralAI-User',
  'DuckAssistBot',
];

/** Crawlers and robots.txt tokens that control use for model training. */
export const AI_TRAINING_AGENTS = [
  'GPTBot',
  'ClaudeBot',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'Meta-ExternalAgent',
  'Bytespider',
];

const yesNo = (v: boolean) => (v ? 'yes' : 'no');

/** The owner's stated preferences, or '' when there are none (contentsignals.org). */
export function contentSignal(ai: SiteInfo['ai']): string {
  const parts = [];
  if (ai.search !== undefined) parts.push(`search=yes, ai-input=${yesNo(ai.search)}`);
  if (ai.training !== undefined) parts.push(`ai-train=${yesNo(ai.training)}`);
  return parts.join(', ');
}

export function robotsTxt(info: SiteInfo, baseUrl: string): string {
  const signal = contentSignal(info.ai);
  const group = (agents: string[], allow: boolean) =>
    [...agents.map((a) => `User-agent: ${a}`), allow ? 'Allow: /' : 'Disallow: /'].join('\n');
  return [
    ['User-agent: *', signal ? `Content-Signal: ${signal}` : '', 'Allow: /']
      .filter(Boolean)
      .join('\n'),
    group(AI_SEARCH_AGENTS, info.ai.search !== false),
    group(AI_TRAINING_AGENTS, info.ai.training !== false),
    `Sitemap: ${new URL('sitemap.xml', baseUrl)}`,
    '',
  ].join('\n\n');
}

/** HTML files in reading order: home first, then shallow pages before deep ones. */
export function pagePaths(paths: string[]): string[] {
  const depth = (p: string) => p.split('/').length;
  return paths
    .filter((p) => /\.html?$/i.test(p) && !/(^|\/)404\.html?$/i.test(p) && !isTemplatePath(p))
    .sort(
      (a, b) =>
        Number(b === 'index.html') - Number(a === 'index.html') ||
        depth(a) - depth(b) ||
        a.localeCompare(b),
    );
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

/** The address visitors use for a page file. */
export function pageUrl(path: string, baseUrl: string): string {
  return new URL(encodePath(path.replace(/(^|\/)index\.html?$/i, '$1')), baseUrl).toString();
}

/** The Markdown address of a page file (served by core.serve). */
export function markdownUrl(path: string, baseUrl: string): string {
  return new URL(encodePath(path.replace(/\.html?$/i, '.md')), baseUrl).toString();
}

export interface PageSummary {
  path: string;
  title: string;
  description: string;
  noindex: boolean;
}

export function sitemapXml(paths: string[], baseUrl: string, languages?: Languages): string {
  const xml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const all = new Set(paths);
  let multilingual = false;
  const urls = paths.map((p) => {
    const variants = languages?.others.length ? variantsOf(p, all, languages) : [];
    if (variants.length < 2) return `  <url><loc>${xml(pageUrl(p, baseUrl))}</loc></url>`;
    multilingual = true;
    const links = variants.map(
      (v) =>
        `<xhtml:link rel="alternate" hreflang="${v.lang}" href="${xml(pageUrl(v.path, baseUrl))}"/>`,
    );
    return `  <url><loc>${xml(pageUrl(p, baseUrl))}</loc>${links.join('')}</url>`;
  });
  const xhtml = multilingual ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${xhtml}>\n${urls.join('\n')}\n</urlset>\n`;
}

/** https://llmstxt.org: H1 name, quoted summary, then lists of links. */
export function llmsTxt(
  info: SiteInfo,
  description: string,
  pages: PageSummary[],
  collections: { name: string; items: number }[],
  baseUrl: string,
  confirmed: string[] = [],
): string {
  const label = (s: string) => s.replace(/[[\]\n]/g, ' ').trim();
  const out = [`# ${label(info.name)}`, ''];
  if (description) out.push(`> ${description}`, '');
  const business = info.business ?? {};
  const facts = (['telephone', 'phone', 'email', 'address', 'openingHours'] as const)
    .filter((k) => (typeof business[k] === 'string' || Array.isArray(business[k])) && business[k])
    .map((k) => {
      const v = business[k];
      const text = Array.isArray(v) ? v.join(', ') : String(v);
      return `- ${k}: ${text.replace(/\s+/g, ' ').slice(0, 300)}`;
    });
  if (facts.length) out.push(...facts, '');
  if (confirmed.length) out.push('## Facts', '', ...confirmed, '');
  const { main, others } = info.languages;
  for (const lang of [main, ...others]) {
    const of = pages.filter((p) => {
      const folder = p.path.slice(0, p.path.indexOf('/'));
      return (others.includes(folder) ? folder : main) === lang;
    });
    if (lang !== main && !of.length) continue;
    out.push(lang === main ? '## Pages' : `\n## Pages in ${languageName(lang, 'en')}`, '');
    for (const p of of) {
      out.push(
        `- [${label(p.title) || p.path}](${markdownUrl(p.path, baseUrl)})${p.description ? `: ${p.description}` : ''}`,
      );
    }
  }
  if (collections.length) {
    out.push('', '## Data', '');
    for (const c of collections) {
      out.push(
        `- [${c.name}](${new URL(`collections/${c.name}.json`, baseUrl)}): ${c.items} item(s), JSON`,
      );
    }
  }
  return out.join('\n') + '\n';
}
