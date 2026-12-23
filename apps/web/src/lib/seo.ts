/**
 * The one address of a page: no trailing slash (the assets layer serves pages that way, see
 * cloudflare.config.ts), so canonical links, the sitemap and internal links all agree.
 */
export function canonicalUrl(pathname: string, site: URL | undefined): URL {
  return new URL(pathname.replace(/(?<=.)\/+$/, ''), site ?? 'https://eolian.app');
}

/** Where a page sits under the home page, e.g. Home > Guides > this guide. */
export function breadcrumbLd(pathname: string, name: string, site: URL | undefined) {
  const url = canonicalUrl(pathname, site);
  const trail = [{ name: 'Home', item: canonicalUrl('/', site).href }];
  if (url.pathname.startsWith('/guides/')) {
    trail.push({ name: 'Guides', item: canonicalUrl('/guides', site).href });
  }
  trail.push({ name, item: url.href });
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((t, i) => ({ '@type': 'ListItem', position: i + 1, ...t })),
  };
}

/** JSON for a <script type="application/ld+json">: "<" is escaped so it cannot close the tag. */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export const ORG_ID = 'https://eolian.app/#organization';

/** Public profiles of the project, used to tie the name "Eolian" to this product. */
export const PROFILES = [
  'https://mastodon.social/@eolianoff',
  'https://bsky.app/profile/did:plc:wbn5tqhbqbgh4jn5vjpbz6rq',
];

/** What the home page says about the company and the product. Only facts that are true today. */
export const HOME_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': ORG_ID,
      name: 'Eolian',
      legalName: 'AKERR-SHY s.r.o.',
      url: 'https://eolian.app/',
      logo: 'https://eolian.app/logo-mark.svg',
      sameAs: PROFILES,
    },
    {
      '@type': 'WebSite',
      '@id': 'https://eolian.app/#website',
      name: 'Eolian',
      alternateName: 'Eolian CMS',
      url: 'https://eolian.app/',
      inLanguage: 'en',
      publisher: { '@id': ORG_ID },
    },
    {
      '@type': 'SoftwareApplication',
      name: 'Eolian',
      url: 'https://eolian.app/',
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Web',
      description:
        'A cloud CMS and website hosting with no admin panel. An AI agent such as Claude, Codex or Cursor builds, publishes and edits the site over MCP.',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
      publisher: { '@id': ORG_ID },
    },
  ],
};
