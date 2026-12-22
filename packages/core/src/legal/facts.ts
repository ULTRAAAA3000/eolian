import { readSiteInfo, str } from '../geo/info';

/**
 * Facts about the company behind a site, as the legal pages print them. They live in site.json
 * under "legal" (name, address and contact fall back to "business"), so they are versioned with
 * the site and any agent can read them. They are public by nature: an imprint publishes them.
 */
export const LEGAL_FIELDS = [
  { key: 'name', label: 'Company or your full name', required: true },
  { key: 'address', label: 'Registered address', required: true },
  { key: 'email', label: 'Contact email', required: true },
  { key: 'phone', label: 'Phone', required: false },
  { key: 'companyId', label: 'Company number (IČO)', required: false },
  { key: 'vatId', label: 'VAT number (DIČ)', required: false },
  { key: 'register', label: 'Commercial or trade register entry', required: false },
  { key: 'representative', label: 'Represented by', required: false },
  { key: 'country', label: 'Country (two letters, e.g. CZ)', required: false },
] as const;

export type LegalKey = (typeof LEGAL_FIELDS)[number]['key'];
export type LegalFacts = Record<LegalKey, string>;

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** A postal address given as one line, or as schema.org PostalAddress parts. */
function addressOf(v: unknown): string {
  if (typeof v === 'string') return str(v, 300);
  const a = rec(v);
  return [a.streetAddress, a.postalCode, a.addressLocality, a.addressCountry]
    .map((x) => str(x, 100))
    .filter(Boolean)
    .join(', ');
}

export function readLegalFacts(siteJson: string | null): LegalFacts {
  let o: Record<string, unknown> = {};
  try {
    o = rec(JSON.parse(siteJson ?? '{}'));
  } catch {
    // An invalid site.json already blocks publishing (C-009).
  }
  const legal = rec(o.legal);
  const business = readSiteInfo(siteJson, '').business ?? {};
  const out = {} as LegalFacts;
  for (const { key } of LEGAL_FIELDS) out[key] = str(legal[key], 300);
  out.address ||= addressOf(business.address);
  out.email ||= str(business.email, 200);
  out.phone ||= str(business.telephone, 100);
  out.country = out.country.toUpperCase().slice(0, 2);
  return out;
}

export const missingFacts = (f: LegalFacts) =>
  LEGAL_FIELDS.filter((x) => x.required && !f[x.key]).map((x) => ({ key: x.key, label: x.label }));
