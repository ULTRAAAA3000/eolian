import type { ExtensionDef } from '../types';

export const vane: ExtensionDef = {
  id: 'vane',
  name: 'Vane',
  tagline: 'Plan, write and schedule social posts for your site.',
  description:
    'Vane runs your social media from one place. Connect it to write posts, schedule them across your channels, see what works and answer messages without leaving Eolian.',
  features: ['Post composer and calendar', 'Simple analytics', 'Inbox'],
  provider: { name: 'Vane', url: 'https://vaneapp.dev' },
  status: 'soon',
};
