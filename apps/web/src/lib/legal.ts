/**
 * Who runs Eolian, and the facts the legal pages and emails repeat. Change them here only.
 * Checked against the public ARES register (ares.gov.cz) on 22 December 2026.
 */
export const OPERATOR = {
  name: 'AKERR-SHY s.r.o.',
  id: '04346360',
  address: 'Solec 10, 294 02 Kněžmost, Czech Republic',
  register: 'Commercial Register kept by the Municipal Court in Prague, section C, file 246236',
  email: 'hello@eolian.app',
} as const;

/** Date the current legal texts apply from. */
export const LEGAL_DATE = '22 December 2026';

export const LEGAL_PAGES = [
  { path: '/terms', label: 'Terms' },
  { path: '/privacy', label: 'Privacy' },
  { path: '/cookies', label: 'Cookies' },
  { path: '/dpa', label: 'Data processing' },
  { path: '/imprint', label: 'Imprint' },
] as const;
