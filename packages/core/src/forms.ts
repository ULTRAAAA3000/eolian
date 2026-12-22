import { leadStatement } from './analytics';
import { CoreError } from './errors';
import type { createPlans } from './plans';
import type { Runtime, SqlDatabase } from './ports';

/** Visitor form submissions. Stored per site, newest 500 kept, never versioned. */

export const FORM_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_FIELDS = 30;
const MAX_KEY = 60;
const MAX_VALUE = 5000;
const MAX_TOTAL = 20_000;
const KEEP = 500;

export interface Submission {
  id: string;
  form: string;
  fields: Record<string, string>;
  createdAt: number;
}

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
    const usage = await plans.countFormMessage(siteId);
    const id = rt.id('sub');
    const now = rt.now();
    await db.batch([
      db
        .prepare(
          `INSERT INTO form_submissions (id, site_id, form, payload, created_at) VALUES (?,?,?,?,?)`,
        )
        .bind(id, siteId, form, JSON.stringify(fields), now),
      db
        .prepare(
          `DELETE FROM form_submissions WHERE site_id = ?1 AND id NOT IN (
             SELECT id FROM form_submissions WHERE site_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ${KEEP})`,
        )
        .bind(siteId),
      leadStatement(db, siteId, form, now),
    ]);
    return { id, form, fields, createdAt: now, usage };
  }

  async function markNotified(submissionId: string): Promise<void> {
    await db
      .prepare(`UPDATE form_submissions SET notified_at = ? WHERE id = ?`)
      .bind(rt.now(), submissionId)
      .run();
  }

  async function listSubmissions(
    siteId: string,
    opts: { limit?: number; before?: number } = {},
  ): Promise<{ submissions: Submission[]; hasMore: boolean }> {
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
    const rows = (
      await db
        .prepare(
          `SELECT id, form, payload, created_at FROM form_submissions
           WHERE site_id = ? AND created_at < ? ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .bind(siteId, opts.before ?? Number.MAX_SAFE_INTEGER, limit + 1)
        .all<{ id: string; form: string; payload: string; created_at: number }>()
    ).results;
    return {
      submissions: rows.slice(0, limit).map((r) => ({
        id: r.id,
        form: r.form,
        fields: JSON.parse(r.payload) as Record<string, string>,
        createdAt: r.created_at,
      })),
      hasMore: rows.length > limit,
    };
  }

  /** Where notifications go: the verified Google email of the site's owner. Null for anonymous sites. */
  async function ownerEmail(siteId: string): Promise<string | null> {
    const r = await db
      .prepare(`SELECT a.email FROM sites s JOIN accounts a ON a.id = s.account_id WHERE s.id = ?`)
      .bind(siteId)
      .first<{ email: string }>();
    return r?.email ?? null;
  }

  return { recordSubmission, markNotified, listSubmissions, ownerEmail };
}
