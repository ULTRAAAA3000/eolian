const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Trim and lowercase. Returns null when the value is not a plausible email address. */
export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const email = input.trim().toLowerCase();
  if (email.length < 6 || email.length > 254) return null;
  const at = email.lastIndexOf('@');
  if (at < 1 || at > 64) return null;
  if (email.includes('..') || email.startsWith('.') || email.slice(0, at).endsWith('.')) {
    return null;
  }
  const tld = email.slice(email.lastIndexOf('.') + 1);
  if (tld.length < 2 || /^\d+$/.test(tld)) return null;
  return EMAIL_RE.test(email) ? email : null;
}

/** Signup origin label. Free text from the form, so it is constrained hard. */
export function normalizeSource(input: unknown): string {
  if (typeof input !== 'string') return 'web';
  const s = input.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(s) ? s : 'web';
}

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}
