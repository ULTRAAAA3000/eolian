/** Domain input normalisation and validation. */

export class InvalidDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDomainError';
  }
}

const BLOCKED_SUFFIXES = [
  'localhost',
  'local',
  'localdomain',
  'internal',
  'intranet',
  'lan',
  'home',
  'corp',
  'private',
  'test',
  'invalid',
  'example',
  'arpa',
  'onion',
];

const LABEL_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * Turns user input ("https://Example.com/path", "example.com.", "bücher.de") into a
 * lowercase ASCII (punycode) hostname. Rejects IP literals, single-label names and
 * reserved/internal suffixes. A leading "www." is stripped so the engine always works
 * from the apex; the Doctor expects a registrable domain (no public-suffix list is
 * bundled, so subdomains such as app.example.com are treated as given).
 */
export function normalizeDomain(input: string): string {
  let raw = String(input ?? '').trim();
  if (!raw) throw new InvalidDomainError('Domain is empty.');
  if (raw.length > 2048) throw new InvalidDomainError('Input is too long.');

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `http://${raw}`;

  let host: string;
  try {
    host = new URL(raw).hostname;
  } catch {
    throw new InvalidDomainError('Could not parse the domain.');
  }
  host = host.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('www.')) host = host.slice(4);

  if (!host) throw new InvalidDomainError('Domain is empty.');
  if (host.startsWith('[') || /^[0-9.]+$/.test(host)) {
    throw new InvalidDomainError('IP addresses are not supported; enter a domain name.');
  }
  if (host.length > 253) throw new InvalidDomainError('Domain is too long.');

  const labels = host.split('.');
  if (labels.length < 2) throw new InvalidDomainError('Enter a full domain such as example.com.');
  for (const l of labels) {
    if (!LABEL_RE.test(l)) throw new InvalidDomainError('Domain contains invalid characters.');
  }
  const tld = labels[labels.length - 1]!;
  if (!TLD_RE.test(tld)) throw new InvalidDomainError('Unsupported top-level domain.');
  if (BLOCKED_SUFFIXES.includes(tld))
    throw new InvalidDomainError('This domain suffix is reserved.');
  return host;
}
