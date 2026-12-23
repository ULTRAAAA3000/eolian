import { connectorConfig } from '../../connectors/config';
import type { ExtensionDef } from '../types';

export const telegram: ExtensionDef = {
  id: 'telegram',
  name: 'Telegram alerts',
  category: 'Connector',
  area: 'connectors',
  accent: '#229ed9',
  tagline: 'New bookings, requests and messages on your phone.',
  description:
    'Eolian writes to you in Telegram when someone books, asks for a price, accepts a quote or sends a message, and when your agent waits for your OK to publish.',
  features: ['Bookings and quotes', 'Form messages', 'Publish approvals'],
  provider: { name: 'Eolian', url: 'https://eolian.app' },
  get status() {
    return connectorConfig().telegram ? ('builtin' as const) : ('soon' as const);
  },
  worksWith: ['Booking', 'Quotes', 'Messages', 'Publishing'],
  home: '/dashboard/connectors/telegram',
};
