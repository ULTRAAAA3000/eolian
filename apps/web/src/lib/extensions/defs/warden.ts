import type { ExtensionDef } from '../types';

export const warden: ExtensionDef = {
  id: 'warden',
  name: 'Warden',
  category: 'Monitoring',
  accent: '#1d4e9e',
  tagline: 'Watches your site for what the rules where you sell ask to see.',
  description:
    'Say where your business and customers are. Warden reads your pages for seller details, prices, withdrawal, privacy, cookies and accessibility, asks you what a program cannot see, and can warn or block at publish. Country rules for the EU, UK and US; a universal layer elsewhere. It only monitors: it is not legal advice and does not guarantee compliance.',
  features: ['Three clear lists', 'Sources on every point', 'Warns before publishing', 'Journal'],
  provider: { name: 'Eolian', url: 'https://eolian.app' },
  status: 'builtin',
  home: '/dashboard/extensions/warden',
};
