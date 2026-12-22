/** Single source of truth for navigation and the sitemap. */
export interface PageEntry {
  path: string;
  label: string;
  /** Shown in the sitemap. */
  priority: number;
}

export const NAV = [
  { href: '/start', label: 'Start' },
  { href: '/how-it-works', label: 'How it works' },
  { href: '/site-doctor', label: 'Site Doctor' },
  { href: '/docs', label: 'Docs' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/about', label: 'About' },
] as const;

export const FOOTER_GROUPS = [
  {
    title: 'Product',
    links: [
      { href: '/start', label: 'Put a site online' },
      { href: '/how-it-works', label: 'How it works' },
      { href: '/site-doctor', label: 'Site Doctor' },
      { href: '/doctor', label: 'Check a domain' },
      { href: '/pricing', label: 'Pricing' },
      { href: '/changelog', label: 'Changelog' },
    ],
  },
  {
    title: 'Learn',
    links: [
      { href: '/docs', label: 'Docs' },
      { href: '/faq', label: 'FAQ' },
      { href: '/about', label: 'About' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { href: '/privacy', label: 'Privacy' },
      { href: '/terms', label: 'Terms' },
      { href: '/cookies', label: 'Cookies' },
      { href: '/dpa', label: 'Data processing' },
      { href: '/imprint', label: 'Imprint' },
      { href: '/report', label: 'Report abuse' },
    ],
  },
] as const;

export const SITEMAP: PageEntry[] = [
  { path: '/', label: 'Home', priority: 1 },
  { path: '/start', label: 'Put a site online', priority: 0.9 },
  { path: '/how-it-works', label: 'How it works', priority: 0.8 },
  { path: '/site-doctor', label: 'Site Doctor', priority: 0.8 },
  { path: '/doctor', label: 'Check a domain', priority: 0.8 },
  { path: '/docs', label: 'Docs', priority: 0.7 },
  { path: '/pricing', label: 'Pricing', priority: 0.7 },
  { path: '/about', label: 'About', priority: 0.6 },
  { path: '/faq', label: 'FAQ', priority: 0.6 },
  { path: '/changelog', label: 'Changelog', priority: 0.4 },
  { path: '/privacy', label: 'Privacy', priority: 0.2 },
  { path: '/terms', label: 'Terms', priority: 0.2 },
  { path: '/cookies', label: 'Cookies', priority: 0.2 },
  { path: '/dpa', label: 'Data processing', priority: 0.2 },
  { path: '/imprint', label: 'Imprint', priority: 0.2 },
];
