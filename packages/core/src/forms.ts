import { leadStatement } from './analytics';
import { CoreError } from './errors';
import type { createPlans } from './plans';
import type { Runtime, SqlDatabase } from './ports';
import {
  blockedWordsOf,
  checkWebhookUrl,
  spamReason,
  submissionsCsv,
  type FormSettings,
} from './forms-spam';

/**
 * Visitor form submissions. Stored per site, never versioned: the newest 500 messages, and apart
 * from them the newest 100 marked as spam, so that a flood of spam can never push out real ones.
 */

export const FORM_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_FIELDS = 30;
const MAX_KEY = 60;
const MAX_VALUE = 5000;
const MAX_TOTAL = 20_000;
const KEEP = 500;
const KEEP_SPAM = 100;
const REPEAT_WINDOW_MS = 24 * 3600_000;

export interface Submission {
  id: string;
  form: string;
  fields: Record<string, string>;
  createdAt: number;
  spam: boolean;
  /** Why it was set aside, e.g. "too many links". */
  spamReason?: string;
}

interface Row {
  id: string;
  form: string;
  payload: string;
  created_at: number;
  spam: number;
  spam_reason: string | null;
}
const toSubmission = (r: Row): Submission => ({
  id: r.id,
  form: r.form,
  fields: JSON.parse(r.payload) as Record<string, string>,
  createdAt: r.created_at,
  spam: r.spam === 1,
  ...(r.spam_reason ? { spamReason: r.spam_reason } : {}),
});

/** Keep only plain text fields; keys starting with "_" are control fields (honeypot etc.). */
export function cleanFields(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  let total = 0;
  for (const [k, v] of Object.entries(input)) {
    if (k.startsWith('_') || k.length === 0 || k.length > MAX_KEY) continue;
    if (typeof v !== 'string') continue;
    const value = v.slice(0, MAX_VALUE);
    total += k.length + value.length;
    if (Object.keys(out).length >= MAX_FIELDS || total > MAX_TOTAL) break;
    out[k] = value;
  }
  return out;
}

export function createForms(db: SqlDatabase, rt: Runtime, plans: ReturnType<typeof createPlans>) {
  async function recordSubmission(
    siteId: string,
    form: string,
    fields: Record<string, string>,
  ): Promise<Submission & { usage: Awaited<ReturnType<typeof plans.countFormMessage>> }> {
    if (!FORM_NAME.test(form))
      throw new CoreError('invalid', 'Form name must be lowercase letters, digits and "-".');
    if (Object.keys(fields).length === 0) throw new CoreError('invalid', 'The form was empty.');
    const id = rt.id('sub');
    const now = rt.now();
    const payload = JSON.stringify(fields);
    const { blockedWords } = await getFormSettings(siteId);
    let reason = spamReason(fields, blockedWords);
    // Short answers ("yes", "hi") can honestly come from two visitors; longer ones do not.
    if (!reason && payload.length >= 40) {
      const seen = await db
        .prepare(
          `SELECT 1 AS n FROM form_submissions
           WHERE site_id = ? AND form = ? AND payload = ? AND created_at > ? LIMIT 1`,
        )
        .bind(siteId, form, payload, now - REPEAT_WINDOW_MS)
        .first();
      if (seen) reason = 'sent twice';
    }
    // Spam costs the owner nothing: a flood of it must not use up the monthly allowance.
    const usage = reason ? null : await plans.countFormMessage(siteId);
    await db.batch([
      db
        .prepare(
          `INSERT INTO form_submissions (id, site_id, form, payload, created_at, spam, spam_reason)
           VALUES (?,?,?,?,?,?,?)`,
        )
        .bind(id, siteId, form, payload, now, reason ? 1 : 0, reason),
      db
        .prepare(
          `DELETE FROM form_submissions WHERE site_id = ?1 AND spam = ?2 AND id NOT IN (
             SELECT id FROM form_submissions WHERE site_id = ?1 AND spam = ?2
             ORDER BY created_at DESC, id DESC LIMIT ${reason ? KEEP_SPAM : KEEP})`,
        )
        .bind(siteId, reason ? 1 : 0),
      // Spam is not a lead.
      ...(reason ? [] : [leadStatement(db, siteId, form, now)]),
    ]);
    return {
      id,
      form,
      fields,
      createdAt: now,
      spam: !!reason,
      ...(reason ? { spamReason: reason } : {}),
      usage,
    };
  }

  async function markNotified(submissionId: string): Promise<void> {
    await db
      .prepare(`UPDATE form_submissions SET notified_at = ? WHERE id = ?`)
      .bind(rt.now(), submissionId)
      .run();
  }

  /** Newest first. Spam is listed only when asked for. */
  async function listSubmissions(
    siteId: string,
    opts: { limit?: number; before?: number; spam?: boolean } = {},
  ): Promise<{ submissions: Submission[]; hasMore: boolean }> {
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
    const rows = (
      await db
        .prepare(
          `SELECT id, form, payload, created_at, spam, spam_reason FROM form_submissions
           WHERE site_id = ? AND spam = ? AND created_at < ? ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .bind(siteId, opts.spam ? 1 : 0, opts.before ?? Number.MAX_SAFE_INTEGER, limit + 1)
        .all<Row>()
    ).results;
    return { submissions: rows.slice(0, limit).map(toSubmission), hasMore: rows.length > limit };
  }

  /** The owner's correction of the filter. */
  async function setSubmissionSpam(siteId: string, id: string, spam: boolean): Promise<void> {
    await db
      .prepare(
        // The owner has it in front of them, so Watch must not report it as undelivered.
        `UPDATE form_submissions SET spam = ?1, spam_reason = ?2, notified_at = COALESCE(notified_at, ?3)
         WHERE site_id = ?4 AND id = ?5`,
      )
      .bind(spam ? 1 : 0, spam ? 'marked by you' : null, rt.now(), siteId, id)
      .run();
  }

  async function deleteSubmission(siteId: string, id: string): Promise<void> {
    await db
      .prepare(`DELETE FROM form_submissions WHERE site_id = ? AND id = ?`)
      .bind(siteId, id)
      .run();
  }

  /** All real messages as a spreadsheet file. */
  async function exportSubmissionsCsv(siteId: string): Promise<string> {
    const rows = (
      await db
        .prepare(
          `SELECT id, form, payload, created_at, spam, spam_reason FROM form_submissions
           WHERE site_id = ? AND spam = 0 ORDER BY created_at DESC, id DESC LIMIT ${KEEP}`,
        )
        .bind(siteId)
        .all<Row>()
    ).results;
    return submissionsCsv(rows.map(toSubmission));
  }

  /** Notification settings. Change them only from the owner's own session, never for an agent. */
  async function getFormSettings(siteId: string): Promise<FormSettings> {
    const r = await db
      .prepare(
        `SELECT notify_email, webhook_url, blocked_words FROM form_settings WHERE site_id = ?`,
      )
      .bind(siteId)
      .first<{ notify_email: number; webhook_url: string | null; blocked_words: string }>();
    return {
      notifyEmail: r ? r.notify_email === 1 : true,
      webhookUrl: r?.webhook_url ?? '',
      blockedWords: r ? blockedWordsOf(r.blocked_words) : [],
    };
  }

  async function saveFormSettings(
    siteId: string,
    input: { notifyEmail: boolean; webhookUrl: string; blockedWords: string | string[] },
  ): Promise<FormSettings> {
    const webhook = checkWebhookUrl(input.webhookUrl);
    const words = blockedWordsOf(input.blockedWords);
    // Messages that came while the mail was off were not lost on the way (watch/).
    if (input.notifyEmail && !(await getFormSettings(siteId)).notifyEmail)
      await db
        .prepare(
          `UPDATE form_submissions SET notified_at = ? WHERE site_id = ? AND notified_at IS NULL`,
        )
        .bind(rt.now(), siteId)
        .run();
    await db
      .prepare(
        `INSERT OR REPLACE INTO form_settings (site_id, notify_email, webhook_url, blocked_words)
         VALUES (?,?,?,?)`,
      )
      .bind(siteId, input.notifyEmail ? 1 : 0, webhook || null, words.join('\n'))
      .run();
    return { notifyEmail: input.notifyEmail, webhookUrl: webhook, blockedWords: words };
  }

  /** Where notifications go: the verified Google email of the site's owner. Null for anonymous sites. */
  async function ownerEmail(siteId: string): Promise<string | null> {
    const r = await db
      .prepare(`SELECT a.email FROM sites s JOIN accounts a ON a.id = s.account_id WHERE s.id = ?`)
      .bind(siteId)
      .first<{ email: string }>();
    return r?.email ?? null;
  }

  return {
    recordSubmission,
    markNotified,
    listSubmissions,
    setSubmissionSpam,
    deleteSubmission,
    exportSubmissionsCsv,
    getFormSettings,
    saveFormSettings,
    ownerEmail,
  };
}
