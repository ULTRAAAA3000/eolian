import { analyzeAbuse, REVIEW_SCORE, type AbuseSignal } from './checks/abuse';
import { CoreError } from './errors';
import type { CanonDoc } from './canon/doc';
import { withFilledPages } from './canon/render';
import { blobKey } from './hash';
import type { BlobStore, Runtime, SqlDatabase } from './ports';
import type { Site } from './types';

/**
 * Moderation of published sites (docs/moderation.md): abuse reports from the public, automatic
 * review flags, and takedown. Publish-time blocking lives in checks/abuse.ts.
 */

export const REPORT_CATEGORIES = {
  phishing: 'Phishing or scam',
  malware: 'Malware or harmful downloads',
  impersonation: 'Impersonation of a person or company',
  copyright: 'Copyright or trademark',
  illegal: 'Other illegal content',
  other: 'Something else',
} as const;
export type ReportCategory = keyof typeof REPORT_CATEGORIES;

export interface AbuseReportRow {
  id: string;
  siteId: string;
  siteSlug: string;
  siteName: string | null;
  siteStatus: Site['status'] | null;
  category: ReportCategory;
  /** Reporter-supplied: untrusted, must be escaped on output. */
  details: string;
  reporterEmail: string | null;
  pageUrl: string | null;
  createdAt: number;
  status: 'open' | 'actioned' | 'dismissed';
}

export interface AbuseFlagRow {
  siteId: string;
  siteSlug: string;
  siteName: string;
  siteStatus: Site['status'];
  ownerEmail: string | null;
  score: number;
  signals: AbuseSignal[];
  createdAt: number;
}

const MAX_DETAILS = 2000;
const DAY = 24 * 60 * 60 * 1000;
/** Closed reports carry a reporter's address: do not keep them for ever. */
export const REPORT_RETENTION_MS = 180 * DAY;

/**
 * Finds the site a reporter means: a slug, "<slug>.<sites domain>", a /s/<slug>/ link, or a
 * customer's own domain.
 */
export function parseSiteAddress(
  input: string,
  sitesDomain: string,
): { slug: string } | { hostname: string } | null {
  let text = input.trim().toLowerCase();
  if (!text || text.length > 500) return null;
  if (/^[a-z0-9][a-z0-9-]{0,62}$/.test(text)) return { slug: text };
  if (!/^https?:\/\//.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/\.$/, '');
  // Also the pages that serve a site's booking, estimate and form addresses.
  const preview = /^\/(?:s|book|quote|f)\/([a-z0-9][a-z0-9-]{0,62})(?:\/|$)/.exec(url.pathname);
  if (preview) return { slug: preview[1]! };
  if (host.endsWith(`.${sitesDomain}`)) {
    const label = host.slice(0, -(sitesDomain.length + 1));
    return /^[a-z0-9][a-z0-9-]{0,62}$/.test(label) ? { slug: label } : null;
  }
  return host.includes('.') ? { hostname: host } : null;
}

export function createModeration(db: SqlDatabase, rt: Runtime) {
  async function createReport(input: {
    site: { id: string; slug: string };
    category: string;
    details: string;
    email?: string;
    pageUrl?: string;
    ipHash: string;
  }): Promise<{ id: string; duplicate: boolean }> {
    if (!Object.hasOwn(REPORT_CATEGORIES, input.category)) {
      throw new CoreError('invalid', 'Choose what is wrong with the site.');
    }
    const details = input.details.trim();
    if (details.length < 10 || details.length > MAX_DETAILS) {
      throw new CoreError('invalid', `Describe the problem in 10 to ${MAX_DETAILS} characters.`);
    }
    const now = rt.now();
    // One open report per visitor and site per day: repeats add nothing to the queue.
    const same = await db
      .prepare(
        `SELECT id FROM abuse_reports WHERE site_id = ? AND ip_hash = ? AND status = 'open' AND created_at > ?`,
      )
      .bind(input.site.id, input.ipHash, now - DAY)
      .first<{ id: string }>();
    if (same) return { id: same.id, duplicate: true };
    const id = rt.id('rep');
    await db
      .prepare(
        `INSERT INTO abuse_reports (id, site_id, site_slug, category, details, reporter_email, page_url, ip_hash, created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        id,
        input.site.id,
        input.site.slug,
        input.category,
        details,
        input.email?.trim().slice(0, 254) || null,
        input.pageUrl?.trim().slice(0, 500) || null,
        input.ipHash,
        now,
      )
      .run();
    return { id, duplicate: false };
  }

  async function listReports(
    opts: { openOnly?: boolean; siteId?: string; limit?: number } = {},
  ): Promise<AbuseReportRow[]> {
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts.openOnly) where.push(`r.status = 'open'`);
    if (opts.siteId) {
      where.push('r.site_id = ?');
      args.push(opts.siteId);
    }
    const rows = (
      await db
        .prepare(
          `SELECT r.*, s.name, s.status AS site_status FROM abuse_reports r
           LEFT JOIN sites s ON s.id = r.site_id
           ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           ORDER BY r.created_at DESC, r.id DESC LIMIT ?`,
        )
        .bind(...args, Math.min(Math.max(opts.limit ?? 50, 1), 200))
        .all<{
          id: string;
          site_id: string;
          site_slug: string;
          name: string | null;
          site_status: Site['status'] | null;
          category: ReportCategory;
          details: string;
          reporter_email: string | null;
          page_url: string | null;
          created_at: number;
          status: AbuseReportRow['status'];
        }>()
    ).results;
    return rows.map((r) => ({
      id: r.id,
      siteId: r.site_id,
      siteSlug: r.site_slug,
      siteName: r.name,
      siteStatus: r.site_status,
      category: r.category,
      details: r.details,
      reporterEmail: r.reporter_email,
      pageUrl: r.page_url,
      createdAt: r.created_at,
      status: r.status,
    }));
  }

  async function dismissReport(id: string): Promise<boolean> {
    const r = await db
      .prepare(
        `UPDATE abuse_reports SET status = 'dismissed', resolved_at = ? WHERE id = ? AND status = 'open'`,
      )
      .bind(rt.now(), id)
      .run();
    return (r.meta?.changes ?? 0) === 1;
  }

  async function listFlags(
    opts: { siteId?: string; limit?: number } = {},
  ): Promise<AbuseFlagRow[]> {
    const rows = (
      await db
        .prepare(
          `SELECT f.*, s.slug, s.name, s.status AS site_status, a.email FROM abuse_flags f
           JOIN sites s ON s.id = f.site_id LEFT JOIN accounts a ON a.id = s.account_id
           WHERE f.status = 'open' ${opts.siteId ? 'AND f.site_id = ?' : ''}
           ORDER BY f.score DESC, f.created_at DESC LIMIT ?`,
        )
        .bind(...(opts.siteId ? [opts.siteId] : []), Math.min(Math.max(opts.limit ?? 50, 1), 200))
        .all<{
          site_id: string;
          slug: string;
          name: string;
          site_status: Site['status'];
          email: string | null;
          score: number;
          signals: string;
          created_at: number;
        }>()
    ).results;
    return rows.map((r) => ({
      siteId: r.site_id,
      siteSlug: r.slug,
      siteName: r.name,
      siteStatus: r.site_status,
      ownerEmail: r.email,
      score: r.score,
      signals: JSON.parse(r.signals) as AbuseSignal[],
      createdAt: r.created_at,
    }));
  }

  /** The owner looked and found nothing wrong. Only a new kind of signal raises it again. */
  async function clearFlag(siteId: string): Promise<boolean> {
    const r = await db
      .prepare(
        `UPDATE abuse_flags SET status = 'cleared', reviewed_at = ? WHERE site_id = ? AND status = 'open'`,
      )
      .bind(rt.now(), siteId)
      .run();
    return (r.meta?.changes ?? 0) === 1;
  }

  async function queueCounts(): Promise<{ reports: number; flags: number }> {
    const r = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM abuse_reports WHERE status = 'open') AS reports,
                (SELECT COUNT(*) FROM abuse_flags WHERE status = 'open') AS flags`,
      )
      .first<{ reports: number; flags: number }>();
    return { reports: Number(r?.reports ?? 0), flags: Number(r?.flags ?? 0) };
  }

  /**
   * Stops serving a site, revokes its tokens and closes what was pending about it. The reason
   * is shown to the owner (a statement of reasons), so it is written for them.
   */
  async function takeDown(siteId: string, reason: string): Promise<{ ownerEmail: string | null }> {
    const why = reason.trim().slice(0, 300);
    if (why.length < 3) throw new CoreError('invalid', 'Give a reason (at least 3 characters).');
    const now = rt.now();
    const r = await db
      .prepare(
        `UPDATE sites SET status = 'suspended', suspended_reason = ?, suspended_at = ?
         WHERE id = ? AND status != 'suspended'`,
      )
      .bind(why, now, siteId)
      .run();
    if ((r.meta?.changes ?? 0) !== 1) {
      throw new CoreError('invalid', 'Site not found or already suspended.');
    }
    await db.batch([
      db
        .prepare(`UPDATE site_tokens SET revoked_at = ? WHERE site_id = ? AND revoked_at IS NULL`)
        .bind(now, siteId),
      db
        .prepare(
          `UPDATE abuse_reports SET status = 'actioned', resolved_at = ? WHERE site_id = ? AND status = 'open'`,
        )
        .bind(now, siteId),
      db
        .prepare(
          `UPDATE abuse_flags SET status = 'actioned', reviewed_at = ? WHERE site_id = ? AND status = 'open'`,
        )
        .bind(now, siteId),
    ]);
    const owner = await db
      .prepare(`SELECT a.email FROM sites s JOIN accounts a ON a.id = s.account_id WHERE s.id = ?`)
      .bind(siteId)
      .first<{ email: string }>();
    return { ownerEmail: owner?.email ?? null };
  }

  async function restore(siteId: string): Promise<void> {
    const r = await db
      .prepare(
        `UPDATE sites SET status = CASE WHEN account_id IS NULL THEN 'anonymous' ELSE 'claimed' END,
           suspended_reason = NULL, suspended_at = NULL
         WHERE id = ? AND status = 'suspended'`,
      )
      .bind(siteId)
      .run();
    if ((r.meta?.changes ?? 0) !== 1) {
      throw new CoreError('invalid', 'Site not found or not suspended.');
    }
  }

  return {
    createReport,
    listReports,
    dismissReport,
    listFlags,
    clearFlag,
    queueCounts,
    takeDown,
    restore,
  };
}

/**
 * Background scan of live versions that were not looked at yet: new publishes, rollbacks and
 * everything published before moderation existed. Never blocks or removes anything.
 */
export async function scanLive(deps: {
  db: SqlDatabase;
  blobs: BlobStore;
  runtime?: Pick<Runtime, 'now'>;
  /** Sites per run. Each file is one storage read, so keep it small. */
  limit?: number;
}): Promise<{ scanned: number; flagged: number }> {
  const now = deps.runtime?.now ?? Date.now;
  const rows = (
    await deps.db
      .prepare(
        `SELECT c.id AS commit_id, s.id AS site_id, s.slug, s.account_id, k.doc AS canon FROM commits c
         CROSS JOIN sites s ON s.id = c.site_id AND s.live_commit_id = c.id
         LEFT JOIN canon_sites k ON k.site_id = s.id
         WHERE (c.abuse_scanned_at IS NULL OR c.abuse_scanned_at BETWEEN -4 AND -1)
           AND s.status != 'suspended'
         ORDER BY c.abuse_scanned_at IS NOT NULL, c.created_at LIMIT ?`,
      )
      .bind(deps.limit ?? 3)
      .all<{
        commit_id: string;
        site_id: string;
        slug: string;
        account_id: string | null;
        canon: string | null;
      }>()
  ).results;

  let scanned = 0;
  let flagged = 0;
  for (const r of rows) {
    const entries = (
      await deps.db
        .prepare(`SELECT path, blob_hash, size FROM commit_files WHERE commit_id = ? ORDER BY path`)
        .bind(r.commit_id)
        .all<{ path: string; blob_hash: string; size: number }>()
    ).results;
    try {
      const files = entries.map((e) => ({
        path: e.path,
        size: e.size,
        bytes: async () => {
          const data = await deps.blobs.get(blobKey(r.site_id, e.blob_hash));
          if (!data) throw new Error(`Missing file ${e.path}`);
          return data;
        },
      }));
      const result = await analyzeAbuse(
        r.canon ? withFilledPages(files, JSON.parse(r.canon) as CanonDoc, now()) : files,
        { anonymous: !r.account_id, slug: r.slug },
      );
      if (result.score >= REVIEW_SCORE || result.blockers.length > 0) {
        await saveFlag(deps.db, r.site_id, r.commit_id, result.score, result.signals, now());
        flagged++;
      } else {
        // The problem is gone from the live version.
        await deps.db
          .prepare(`DELETE FROM abuse_flags WHERE site_id = ? AND status = 'open'`)
          .bind(r.site_id)
          .run();
      }
      await deps.db
        .prepare(`UPDATE commits SET abuse_scanned_at = ? WHERE id = ?`)
        .bind(now(), r.commit_id)
        .run();
      scanned++;
    } catch {
      // Negative values count failed tries: retried after new versions, given up after five.
      await deps.db
        .prepare(
          `UPDATE commits SET abuse_scanned_at = COALESCE(abuse_scanned_at, 0) - 1 WHERE id = ?`,
        )
        .bind(r.commit_id)
        .run();
    }
  }
  // A version replaced before its turn never goes live again (a restore makes a new one), so it
  // is not waiting any more. Otherwise every run would read all of them.
  await deps.db
    .prepare(
      `UPDATE commits SET abuse_scanned_at = ?1 WHERE id IN (
         SELECT c.id FROM commits c
         WHERE (c.abuse_scanned_at IS NULL OR c.abuse_scanned_at BETWEEN -4 AND -1)
           AND NOT EXISTS (SELECT 1 FROM sites s WHERE s.id = c.site_id AND s.live_commit_id = c.id)
         ORDER BY c.created_at LIMIT 500)`,
    )
    .bind(now())
    .run();
  return { scanned, flagged };
}

export async function saveFlag(
  db: SqlDatabase,
  siteId: string,
  commitId: string,
  score: number,
  signals: AbuseSignal[],
  now: number,
): Promise<void> {
  const old = await db
    .prepare(`SELECT status, signals FROM abuse_flags WHERE site_id = ?`)
    .bind(siteId)
    .first<{ status: string; signals: string }>();
  const known = new Set(
    old?.status === 'cleared' ? (JSON.parse(old.signals) as AbuseSignal[]).map((s) => s.code) : [],
  );
  if (old?.status === 'cleared' && signals.every((s) => known.has(s.code))) return;
  await db
    .prepare(
      `INSERT INTO abuse_flags (site_id, commit_id, score, signals, created_at, status)
       VALUES (?1, ?2, ?3, ?4, ?5, 'open')
       ON CONFLICT (site_id) DO UPDATE SET commit_id = ?2, score = ?3, signals = ?4,
         created_at = CASE WHEN status = 'open' THEN created_at ELSE ?5 END,
         status = 'open', reviewed_at = NULL`,
    )
    .bind(siteId, commitId, score, JSON.stringify(signals.slice(0, 40)), now)
    .run();
}
