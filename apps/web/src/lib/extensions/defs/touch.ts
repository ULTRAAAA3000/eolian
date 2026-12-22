import type { ExtensionDef } from '../types';

export const touch: ExtensionDef = {
  id: 'touch',
  name: 'Eolian Touch',
  category: 'Design',
  accent: '#0ea5e9',
  tagline: 'Change how your site looks with the mouse or a finger.',
  description:
    'Click anything on the page, then drag its size and spacing, pick a colour or move the block. When dragging is not enough, say what you want in a few words. Changes go to your draft and visitors see them only after you publish.',
  features: ['Drag to resize', 'Colours of your site', 'Move blocks', 'Ask in words'],
  provider: { name: 'Eolian', url: 'https://eolian.app' },
  status: 'builtin',
  home: '/dashboard/extensions/touch',
};
