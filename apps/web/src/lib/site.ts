/** Single source of truth for navigation and the sitemap. */
export interface PageEntry {
  path: string;
  label: string;
  /** Shown in the sitemap. */
  priority: number;
  /** Date of the last real change, for pages that show one (the guides). */
  lastmod?: string;
}

export const NAV = [
  { href: '/start', label: 'Publish' },
  { href: '/how-it-works', label: 'How it works' },
  { href: '/doctor', label: 'Site Doctor' },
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
      { href: '/doctor', label: 'Site Doctor' },
      { href: '/warden', label: 'Check with Warden' },
      { href: '/pricing', label: 'Pricing' },
      { href: '/changelog', label: 'Changelog' },
    ],
  },
  {
    title: 'Learn',
    links: [
      { href: '/docs', label: 'Docs' },
      { href: '/guides', label: 'Guides' },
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
  { path: '/doctor', label: 'Site Doctor', priority: 0.9 },
  { path: '/warden', label: 'Check with Warden', priority: 0.7 },
  { path: '/docs', label: 'Docs', priority: 0.7 },
  { path: '/pricing', label: 'Pricing', priority: 0.7 },
  { path: '/about', label: 'About', priority: 0.6 },
  { path: '/faq', label: 'FAQ', priority: 0.6 },
  { path: '/guides', label: 'Guides', priority: 0.6 },
  {
    path: '/guides/publish-chatgpt-website',
    label: 'Publish from ChatGPT',
    priority: 0.8,
    lastmod: '2026-12-22',
  },
  {
    path: '/guides/publish-website-from-claude',
    label: 'Publish from Claude',
    priority: 0.8,
    lastmod: '2026-12-22',
  },
  {
    path: '/guides/add-contact-form-static-website',
    label: 'Contact form on a static site',
    priority: 0.8,
    lastmod: '2026-12-29',
  },
  {
    path: '/guides/website-not-working',
    label: 'Website not working',
    priority: 0.8,
    lastmod: '2026-12-24',
  },
  {
    path: '/guides/make-website-readable-by-ai',
    label: 'Readable by AI',
    priority: 0.7,
    lastmod: '2026-12-22',
  },
  {
    path: '/guides/dns-probe-finished-nxdomain',
    label: 'DNS NXDOMAIN error',
    priority: 0.7,
    lastmod: '2026-12-24',
  },
  { path: '/guides/ssl-protocol-error', label: 'SSL errors', priority: 0.7, lastmod: '2026-12-24' },
  {
    path: '/guides/domain-not-connecting',
    label: 'Domain not connecting',
    priority: 0.7,
    lastmod: '2026-12-24',
  },
  {
    path: '/guides/www-not-working',
    label: 'www not working',
    priority: 0.7,
    lastmod: '2026-12-24',
  },
  {
    path: '/guides/emails-going-to-spam',
    label: 'Email going to spam',
    priority: 0.7,
    lastmod: '2026-12-24',
  },
  {
    path: '/guides/website-not-showing-on-google',
    label: 'Not on Google',
    priority: 0.7,
    lastmod: '2026-12-24',
  },
  {
    path: '/guides/error-522-connection-timed-out',
    label: 'Error 522',
    priority: 0.7,
    lastmod: '2026-12-24',
  },
  { path: '/guides/domain-expired', label: 'Domain expired', priority: 0.7, lastmod: '2026-12-24' },
  { path: '/changelog', label: 'Changelog', priority: 0.4 },
  { path: '/privacy', label: 'Privacy', priority: 0.2 },
  { path: '/terms', label: 'Terms', priority: 0.2 },
  { path: '/cookies', label: 'Cookies', priority: 0.2 },
  { path: '/dpa', label: 'Data processing', priority: 0.2 },
  { path: '/imprint', label: 'Imprint', priority: 0.2 },
];
