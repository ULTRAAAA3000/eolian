import { CoreError } from './errors';
import type { Runtime, SqlDatabase } from './ports';
import type { PublishMode, PublishRequest, Site } from './types';

/**
 * Publish approval and draft previews.
 *
 * A claimed site has an owner who can be asked, so by default an agent's publish only files a
 * request; the owner answers it in the dashboard, behind their own session, which no agent holds.
 * An unclaimed site has nobody to ask and is deleted in 48 hours, so it publishes directly.
 */
export const needsApproval = (site: Pick<Site, 'accountId' | 'publishMode'>): boolean =>
  site.accountId !== null && site.publishMode === 'ask';

/** One email per site per this long, however often an agent asks again. */
const NOTIFY_EVERY_MS = 60 * 60 * 1000;
const MAX_NOTE = 1000;
const PREVIEW_PREFIX = 'preview--';
const PREVIEW_LABEL = /^preview--[0-9a-f]{32}$/;

/** True for the host or path label of a preview address. Site slugs never contain "--". */
export const isPreviewLabel = (label: string): boolean => PREVIEW_LABEL.test(label);

interface Row {
  site_id: string;
  message: string;
  status: PublishRequest['status'];
  note: string;
  commit_seq: number | null;
  created_at: number;
  decided_at: number | null;
}

export function createApprovals(db: SqlDatabase, rt: Runtime) {
  async function publishRequest(siteId: string): Promise<PublishRequest | null> {
    const r = await db
      .prepare(`SELECT * FROM publish_requests WHERE site_id = ?`)
      .bind(siteId)
      .first<Row>();
    return r
      ? {
          siteId: r.site_id,
          message: r.message,
          status: r.status,
          note: r.note,
          commitSeq: r.commit_seq,
          createdAt: r.created_at,
          decidedAt: r.decided_at,
        }
      : null;
  }

  /** Ids of the account's sites where an agent is waiting for an answer. */
  async function sitesAwaitingApproval(accountId: string): Promise<Set<string>> {
    const { results } = await db
      .prepare(
        `SELECT r.site_id AS id FROM publish_requests r JOIN sites s ON s.id = r.site_id
         WHERE s.account_id = ? AND r.status = 'pending'`,
      )
      .bind(accountId)
      .all<{ id: string }>();
    return new Set(results.map((r) => r.id));
  }

  /** Record a pending request. `notify` is true when the owner should be told about it. */
  async function savePublishRequest(siteId: string, message: string): Promise<{ notify: boolean }> {
    const now = rt.now();
    await db
      .prepare(
        `INSERT INTO publish_requests (site_id, message, status, created_at) VALUES (?1, ?2, 'pending', ?3)
         ON CONFLICT (site_id) DO UPDATE SET message = ?2, status = 'pending', note = '',
           commit_seq = NULL, created_at = ?3, decided_at = NULL`,
      )
      .bind(siteId, message, now)
      .run();
    const r = await db
      .prepare(
        `UPDATE publish_requests SET notified_at = ?2
         WHERE site_id = ?1 AND (notified_at IS NULL OR notified_at <= ?3)`,
      )
      .bind(siteId, now, now - NOTIFY_EVERY_MS)
      .run();
    return { notify: (r.meta?.changes ?? 0) === 1 };
  }

  async function markPublished(siteId: string, commitSeq: number): Promise<void> {
    await db
      .prepare(
        `UPDATE publish_requests SET status = 'published', commit_seq = ?2, decided_at = ?3
         WHERE site_id = ?1 AND status = 'pending'`,
      )
      .bind(siteId, commitSeq, rt.now())
      .run();
  }

  /** The owner sends the changes back. The draft stays, so the agent can fix it. */
  async function rejectPublish(siteId: string, note = ''): Promise<void> {
    const r = await db
      .prepare(
        `UPDATE publish_requests SET status = 'rejected', note = ?2, decided_at = ?3
         WHERE site_id = ?1 AND status = 'pending'`,
      )
      .bind(siteId, note.trim().slice(0, MAX_NOTE), rt.now())
      .run();
    if ((r.meta?.changes ?? 0) !== 1)
      throw new CoreError('conflict', 'There is nothing waiting for your answer.');
  }

  async function setPublishMode(siteId: string, mode: PublishMode): Promise<void> {
    if (mode !== 'ask' && mode !== 'auto') throw new CoreError('invalid', 'Unknown setting.');
    await db.prepare(`UPDATE sites SET publish_mode = ? WHERE id = ?`).bind(mode, siteId).run();
  }

  /**
   * The preview label of the open draft, created on first use. Null without a draft, and for
   * unclaimed sites: a draft has not been through the publish checks, so it gets a public address
   * only when somebody answers for it (docs/moderation.md).
   */
  async function previewLabel(siteId: string): Promise<string | null> {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const fresh = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    await db
      .prepare(
        `UPDATE drafts SET preview_token = ? WHERE site_id = ? AND preview_token IS NULL
           AND EXISTS (SELECT 1 FROM sites WHERE id = drafts.site_id AND account_id IS NOT NULL)`,
      )
      .bind(fresh, siteId)
      .run();
    const r = await db
      .prepare(`SELECT preview_token AS t FROM drafts WHERE site_id = ?`)
      .bind(siteId)
      .first<{ t: string }>();
    return r?.t ? PREVIEW_PREFIX + r.t : null;
  }

  /** The site whose draft a preview label opens, or null once published, discarded or expired. */
  async function siteIdForPreview(label: string): Promise<string | null> {
    if (!isPreviewLabel(label)) return null;
    const r = await db
      .prepare(
        `SELECT s.id FROM drafts d JOIN sites s ON s.id = d.site_id
         WHERE d.preview_token = ? AND s.status != 'suspended' AND s.account_id IS NOT NULL`,
      )
      .bind(label.slice(PREVIEW_PREFIX.length))
      .first<{ id: string }>();
    return r?.id ?? null;
  }

  /** Where to tell the owner that an agent is waiting. Null for unclaimed or blocked owners. */
  async function ownerEmail(siteId: string): Promise<string | null> {
    const r = await db
      .prepare(
        `SELECT a.email FROM sites s JOIN accounts a ON a.id = s.account_id
         WHERE s.id = ? AND a.blocked_at IS NULL`,
      )
      .bind(siteId)
      .first<{ email: string }>();
    return r?.email ?? null;
  }

  return {
    ownerEmail,
    publishRequest,
    sitesAwaitingApproval,
    savePublishRequest,
    markPublished,
    rejectPublish,
    setPublishMode,
    previewLabel,
    siteIdForPreview,
  };
}
