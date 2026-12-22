import { CoreError } from './errors';

/**
 * What protects a form beyond the honeypot and rate limits: a few plain rules that need no
 * third-party script, no cookie and no puzzle for the visitor. A match only sets the message
 * aside; nothing is thrown away, so a wrong guess costs the owner a look at the spam list.
 */

export interface FormSettings {
  notifyEmail: boolean;
  /** https address that receives every new message as JSON; '' when unset. */
  webhookUrl: string;
  blockedWords: string[];
}

const LINK = /https?:\/\/|\bwww\./gi;
const MARKUP = /<a\s[^>]*href|\[url[=\]]|\[link[=\]]/i;
const MAX_LINKS = 2;

export function spamReason(
  fields: Record<string, string>,
  blockedWords: string[] = [],
): string | null {
  const all = Object.values(fields).join('\n');
  if (MARKUP.test(all)) return 'link markup';
  if ((all.match(LINK) ?? []).length > MAX_LINKS) return 'too many links';
  if (Object.entries(fields).some(([k, v]) => /name|subject/i.test(k) && new RegExp(LINK).test(v)))
    return 'link in name';
  const lower = all.toLowerCase();
  if (blockedWords.some((w) => lower.includes(w.toLowerCase()))) return 'blocked word';
  return null;
}

export const blockedWordsOf = (input: string | string[]): string[] =>
  (Array.isArray(input) ? input : input.split(/[\n,]/))
    .map((w) => w.trim().slice(0, 60))
    .filter((w) => w.length >= 2)
    .slice(0, 100);

/** A public https address, or ''. Throws for anything that could reach a private service. */
export function checkWebhookUrl(input: string): string {
  const raw = (input ?? '').trim();
  if (!raw) return '';
  const bad = (why: string) => new CoreError('invalid', `Webhook address ${why}.`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw bad('is not a web address');
  }
  if (raw.length > 500) throw bad('is too long');
  if (url.protocol !== 'https:') throw bad('must start with https://');
  if (url.username || url.password || url.port) throw bad('must not contain a password or a port');
  const host = url.hostname.replace(/\.$/, '').toLowerCase();
  if (
    !host.includes('.') ||
    host.startsWith('[') ||
    /^[0-9.]+$/.test(host) ||
    /\.(localhost|local|internal|home\.arpa)$/.test(host)
  )
    throw bad('must be a public domain name');
  return url.toString();
}

/** Spreadsheets run cells that start like a formula, so those get a leading quote. */
const cell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function submissionsCsv(
  submissions: { form: string; fields: Record<string, string>; createdAt: number }[],
): string {
  const keys = [...new Set(submissions.flatMap((s) => Object.keys(s.fields)))];
  const rows = submissions.map((s) => [
    new Date(s.createdAt).toISOString(),
    s.form,
    ...keys.map((k) => (Object.hasOwn(s.fields, k) ? s.fields[k]! : '')),
  ]);
  return (
    [['received', 'form', ...keys], ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
  );
}
