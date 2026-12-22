import type { ExtensionDef } from '../types';

export const circle: ExtensionDef = {
  id: 'circle',
  name: 'Eolian Circle',
  category: 'Members',
  accent: '#3f8f7a',
  tagline: 'A closed part of your site, for your people only.',
  description:
    'Lessons for your students, files for your clients, prices for regulars. Your agent closes pages; you add people in two taps. They sign in with a link sent to their email, no password. Access can end on a date. Visitors pay you directly, Eolian takes no money. In English, Czech and Russian.',
  features: [
    'Pages for groups',
    'Sign-in by email link',
    'Private files',
    'Access with an end date',
  ],
  provider: { name: 'Eolian', url: 'https://eolian.app' },
  status: 'builtin',
  home: '/dashboard/extensions/circle',
};
