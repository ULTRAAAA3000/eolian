import type { ExtensionDef } from '../types';

export const quote: ExtensionDef = {
  id: 'quote',
  name: 'Eolian Quote',
  category: 'Estimates',
  accent: '#0f8a5f',
  tagline: 'From “how much is it?” to “yes”, on your site.',
  description:
    'For work without fixed time slots: painting, cleaning, photography, catering, moving. Visitors see an estimate from your prices, send photos, and get a quote by email that they can accept. They pay you directly, with a payment QR for koruna and euro. In English, Czech and Russian.',
  features: ['Price estimate form', 'Photos with requests', 'Quotes to accept', 'Payment QR'],
  provider: { name: 'Eolian', url: 'https://eolian.app' },
  status: 'builtin',
  home: '/dashboard/extensions/quote',
};
