import { ensureSchema, type D1Like } from './db';
import { renderConfirmationEmail } from './email/confirmation';
import { renderWelcomeEmail } from './email/welcome';
import type { Mailer, SendResult } from './mailer';
import { looksLikeToken, randomToken, sha256Hex } from './tokens';
import { normalizeEmail, normalizeSource } from './validate';

export const CONFIRM_TTL_MS = 7 * 24 * 3600 * 1000;
/** A pending address gets at most one confirmation email per this window. */
export const RESEND_COOLDOWN_MS = 10 * 60 * 1000;

export interface WaitlistDeps {
  db: D1Like;
  mailer: Mailer;
  /** Canonical origin used in email links, e.g. https://eolian.app (no trailing slash). */
  siteUrl: string;
  now?: () => number;
  log?: Pick<Console, 'info' | 'warn' | 'error'>;
  /** Log confirmation links when no email can be sent. Local development only. */
  logLinks?: boolean;
}

interface Row {
  id: number;
  email: string;
  status: 'pending' | 'confirmed' | 'unsubscribed';
  unsubscribe_token: string;
  confirm_token_hash: string | null;
  confirm_sent_at: number | null;
  created_at: number;
}

const now = (d: WaitlistDeps) => (d.now ?? Date.now)();
const logger = (d: WaitlistDeps) => d.log ?? console;

export function confirmUrl(siteUrl: string, token: string): string {
  return `${siteUrl}/api/waitlist/confirm?t=${token}`;
}
export function unsubscribeUrl(siteUrl: string, token: string): string {
  return `${siteUrl}/api/waitlist/unsubscribe?t=${token}`;
}
/** Human page (asks for a click); the API URL above is for one-click clients. */
export function unsubscribePageUrl(siteUrl: string, token: string): string {
  return `${siteUrl}/unsubscribe?t=${token}`;
}

async function sendConfirmation(d: WaitlistDeps, row: Row): Promise<SendResult> {
  const token = randomToken();
  const hash = await sha256Hex(token);
  const url = confirmUrl(d.siteUrl, token);
  const mail = renderConfirmationEmail({
    confirmUrl: url,
    unsubscribeUrl: unsubscribePageUrl(d.siteUrl, row.unsubscribe_token),
    siteUrl: d.siteUrl,
  });
  const result = await d.mailer.send({
    ...mail,
    to: row.email,
    unsubscribeUrl: unsubscribeUrl(d.siteUrl, row.unsubscribe_token),
    idempotencyKey: `wl-confirm-${row.id}-${hash.slice(0, 16)}`,
  });
  const t = now(d);
  if (result.status === 'sent') {
    await d.db
      .prepare('UPDATE subscribers SET confirm_token_hash = ?, confirm_sent_at = ? WHERE id = ?')
      .bind(hash, t, row.id)
      .run();
  } else if (result.status === 'skipped') {
    // Keep the token valid so a later flush is not needed for this one in dev, but leave
    // confirm_sent_at empty so the flush endpoint picks the row up once a key exists.
    await d.db
      .prepare('UPDATE subscribers SET confirm_token_hash = ?, confirm_sent_at = NULL WHERE id = ?')
      .bind(hash, row.id)
      .run();
    logger(d).warn(
      '[waitlist] RESEND_API_KEY is not set: confirmation email skipped, signup stored.',
    );
    if (d.logLinks) logger(d).info(`[waitlist] dev confirmation link: ${url}`);
  } else {
    logger(d).error(`[waitlist] confirmation email failed: ${result.reason}`);
  }
  return result;
}

/**
 * Sign up. The caller must respond identically whatever happens in here, so that the
 * response never reveals whether an address was already known.
 */
export async function subscribe(
  d: WaitlistDeps,
  input: { email: unknown; source?: unknown },
): Promise<'invalid' | 'ok'> {
  const email = normalizeEmail(input.email);
  if (!email) return 'invalid';
  await ensureSchema(d.db);
  const t = now(d);

  const existing = await d.db
    .prepare('SELECT * FROM subscribers WHERE email = ?')
    .bind(email)
    .first<Row>();

  if (!existing) {
    const source = normalizeSource(input.source);
    const unsub = randomToken();
    // OR IGNORE: a concurrent identical signup loses the race quietly.
    await d.db
      .prepare(
        `INSERT OR IGNORE INTO subscribers (email, status, source, unsubscribe_token, created_at)
         VALUES (?, 'pending', ?, ?, ?)`,
      )
      .bind(email, source, unsub, t)
      .run();
    const row = await d.db
      .prepare('SELECT * FROM subscribers WHERE email = ?')
      .bind(email)
      .first<Row>();
    if (row && row.confirm_sent_at === null && row.confirm_token_hash === null) {
      await sendConfirmation(d, row);
    }
    return 'ok';
  }

  if (existing.status === 'confirmed') return 'ok'; // stay quiet, nothing to leak or spam

  if (existing.status === 'unsubscribed') {
    // A fresh signup is a fresh consent request: start the double opt-in again.
    await d.db
      .prepare(
        `UPDATE subscribers SET status = 'pending', confirm_token_hash = NULL,
         confirm_sent_at = NULL, confirmed_at = NULL, unsubscribed_at = NULL WHERE id = ?`,
      )
      .bind(existing.id)
      .run();
    await sendConfirmation(d, { ...existing, status: 'pending' });
    return 'ok';
  }

  // pending: resend, but never faster than the cooldown (this endpoint must not become
  // a way to mail-bomb someone).
  const last = existing.confirm_sent_at;
  if (last === null || t - last >= RESEND_COOLDOWN_MS) await sendConfirmation(d, existing);
  return 'ok';
}

export type ConfirmOutcome = 'confirmed' | 'already' | 'invalid' | 'expired';

export async function confirm(d: WaitlistDeps, token: unknown): Promise<ConfirmOutcome> {
  if (!looksLikeToken(token)) return 'invalid';
  await ensureSchema(d.db);
  const hash = await sha256Hex(token);
  const row = await d.db
    .prepare('SELECT * FROM subscribers WHERE confirm_token_hash = ?')
    .bind(hash)
    .first<Row>();
  if (!row) return 'invalid';
  if (row.status === 'confirmed') return 'already';
  if (row.status !== 'pending') return 'invalid';
  const t = now(d);
  if (row.confirm_sent_at !== null && t - row.confirm_sent_at > CONFIRM_TTL_MS) return 'expired';

  // Clearing the hash makes the link single use.
  const res = await d.db
    .prepare(
      `UPDATE subscribers SET status = 'confirmed', confirmed_at = ?, confirm_token_hash = NULL
       WHERE id = ? AND status = 'pending'`,
    )
    .bind(t, row.id)
    .run();
  if (!res.meta?.changes) return 'already';

  const mail = renderWelcomeEmail({
    unsubscribeUrl: unsubscribePageUrl(d.siteUrl, row.unsubscribe_token),
    siteUrl: d.siteUrl,
  });
  const sent = await d.mailer.send({
    ...mail,
    to: row.email,
    unsubscribeUrl: unsubscribeUrl(d.siteUrl, row.unsubscribe_token),
    idempotencyKey: `wl-welcome-${row.id}`,
  });
  if (sent.status === 'failed') logger(d).error(`[waitlist] welcome email failed: ${sent.reason}`);
  if (sent.status === 'skipped') logger(d).warn('[waitlist] welcome email skipped (no API key).');
  return 'confirmed';
}

/** Idempotent. Returns false only for an unknown token. */
export async function unsubscribe(d: WaitlistDeps, token: unknown): Promise<boolean> {
  if (!looksLikeToken(token)) return false;
  await ensureSchema(d.db);
  const row = await d.db
    .prepare('SELECT id, status FROM subscribers WHERE unsubscribe_token = ?')
    .bind(token)
    .first<Pick<Row, 'id' | 'status'>>();
  if (!row) return false;
  if (row.status !== 'unsubscribed') {
    await d.db
      .prepare(
        `UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = ?,
         confirm_token_hash = NULL WHERE id = ?`,
      )
      .bind(now(d), row.id)
      .run();
  }
  return true;
}

/**
 * Per-client signup throttle, stored in D1 so it holds across isolates. The key is a hash
 * of the client address; rows older than a day are purged opportunistically.
 */
export async function allowSignup(
  d: WaitlistDeps,
  clientKey: string,
  limit = 5,
  windowSeconds = 3600,
): Promise<boolean> {
  await ensureSchema(d.db);
  const t = now(d);
  const window = Math.floor(t / (windowSeconds * 1000));
  const key = await sha256Hex(`wl:${clientKey}`);
  const row = await d.db
    .prepare(
      `INSERT INTO rate_limits (key, window, count) VALUES (?, ?, 1)
       ON CONFLICT (key, window) DO UPDATE SET count = count + 1 RETURNING count`,
    )
    .bind(key, window)
    .first<{ count: number }>();
  if (Math.random() < 0.02) {
    await d.db
      .prepare('DELETE FROM rate_limits WHERE window < ?')
      .bind(window - 24)
      .run();
  }
  return (row?.count ?? 1) <= limit;
}

/**
 * Send confirmation emails that could not go out earlier (for example signups made
 * before the Resend key existed). Pending rows only; bounded per call.
 */
export async function flushPending(
  d: WaitlistDeps,
  limit = 50,
): Promise<{ attempted: number; sent: number; skipped: number; failed: number }> {
  await ensureSchema(d.db);
  const { results } = await d.db
    .prepare(
      `SELECT * FROM subscribers WHERE status = 'pending' AND confirm_sent_at IS NULL
       ORDER BY id LIMIT ?`,
    )
    .bind(limit)
    .all<Row>();
  const out = { attempted: results.length, sent: 0, skipped: 0, failed: 0 };
  for (const row of results) {
    const r = await sendConfirmation(d, row);
    out[r.status === 'sent' ? 'sent' : r.status === 'skipped' ? 'skipped' : 'failed']++;
    if (r.status === 'skipped') break; // no key: the rest would skip too
  }
  return out;
}
