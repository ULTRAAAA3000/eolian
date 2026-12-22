import type { ExtensionDef } from '../types';

export const slot: ExtensionDef = {
  id: 'slot',
  name: 'Eolian Slot',
  category: 'Bookings',
  accent: '#e8633f',
  tagline: 'Let people book a visit right on your site.',
  description:
    'Say who works when and what can be booked. Visitors pick a time on your page without an account, confirm by email, and can move or cancel from that email. You see the days ahead, close time off and get told about every booking.',
  features: ['Booking block on your site', 'No double bookings', 'Email confirmation', 'Reminders'],
  provider: { name: 'Eolian', url: 'https://eolian.app' },
  status: 'builtin',
  home: '/dashboard/extensions/slot',
};
