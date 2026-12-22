import type { ExtensionDef } from '../types';

export const slot: ExtensionDef = {
  id: 'slot',
  name: 'Eolian Slot',
  category: 'Bookings',
  accent: '#e8633f',
  tagline: 'Bookings, pre-orders and reservations on your site.',
  description:
    'Appointments, pre-orders to pick up, tables and places: tell your agent what you do and it sets this up. Visitors need no account, confirm by email, and can move or cancel from that email. They pay you on the spot. In English, Czech and Russian.',
  features: [
    'Appointments and tables',
    'Pre-orders with prices',
    'Email confirmation',
    'Reminders',
  ],
  provider: { name: 'Eolian', url: 'https://eolian.app' },
  status: 'builtin',
  home: '/dashboard/extensions/slot',
};
