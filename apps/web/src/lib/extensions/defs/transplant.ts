import type { ExtensionDef } from '../types';

export const transplant: ExtensionDef = {
  id: 'transplant',
  name: 'Transplant',
  category: 'Moving in',
  accent: '#0fb48f',
  tagline: 'Move your live site here by its address.',
  description:
    'Paste the address of your site and see what can move. Prove the site is yours, and Eolian copies its pages, pictures and styles into a new draft you can compare, edit and publish. Scripts, shops and sign-in areas do not move.',
  features: [
    'Free look first',
    'Page addresses stay',
    'Forms reconnected',
    'Compare before and after',
  ],
  provider: { name: 'Eolian', url: 'https://eolian.app' },
  status: 'builtin',
  home: '/dashboard/extensions/transplant',
};
