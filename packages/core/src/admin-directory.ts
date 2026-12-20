import { CoreError } from './errors';
import type { Runtime, SqlDatabase } from './ports';

/**
 * Read models and moderation switches for the owner admin panel (docs/admin.md, stage 2).
 * Reads never expose secrets: token and session hashes stay in the database. Writes are limited
 * to blocking and suspending; everything else goes through the regular core operations.
 */

export interface AdminAccountRow {
  id: string;
  email: string;
  name: string;
  plan: string;
  createdAt: number;
  lastLoginAt: number;
  blockedAt: number | null;
  blockedReason: string | null;
  sites: number;
  hasPassword: boolean;
  hasGoogle: boolean;
}

export interface AdminSiteRow {
  id: string;
  slug: string;
  name: string;
  status: 'anonymous' | 'claimed' | 'suspended';
  accountId: string | null;
  ownerEmail: string | null;
  createdAt: number;
  expiresAt: number | null;
  commitSeq: number;
  liveSeq: number | null;
  bytes: number;
}

export interface AdminSubmissionRow {
  id: string;
  siteId: string;
  siteName: string;
  siteSlug: string;
  form: string;
  /** Visitor-supplied: untrusted, must be escaped on output. */
  fields: Record<string, string>;
  createdAt: number;
  notifiedAt: number | null;
}

export interface AdminDomainRow {
  hostname: string;
  siteId: string;
  siteSlug: string;
  status: string;
  error: string | null;
  createdAt: number;
}

export interface FailedCheckRow {
  siteId: string;
  siteSlug: string;
  commitId: string;
  seq: number;
  error: string | null;
  at: number;
}

const likeArg = (q: string) =>
  `%${q
    .trim()
    .slice(0, 80)
    .replace(/[%_\\]/g, (c) => '\\' + c)}%`;
const clampLimit = (n: number | undefined, def = 50) => Math.min(Math.max(n ?? def, 1), 200);

export function createAdminDirectory(db: SqlDatabase, rt: Runtime) {
  async function listAccounts(
    opts: { q?: string; blockedOnly?: boolean; limit?: number; offset?: number } = {},
  ): Promise<{ rows: AdminAccountRow[]; hasMore: boolean }> {
    const limit = clampLimit(opts.limit);
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts.q?.trim()) {
      where.push(`(a.email LIKE ? ESCAPE '\\' OR a.name LIKE ? ESCAPE '\\' OR a.id = ?)`);
      args.push(likeArg(opts.q), likeArg(opts.q), opts.q.trim());
    }
    if (opts.blockedOnly) where.push('a.blocked_at IS NOT NULL');
    const rows = (
      await db
        .prepare(
          `SELECT a.*, (SELECT COUNT(*) FROM sites s WHERE s.account_id = a.id) AS sites,
                  EXISTS (SELECT 1 FROM password_credentials p WHERE p.account_id = a.id) AS has_password
           FROM accounts a ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           ORDER BY a.created_at DESC, a.id LIMIT ? OFFSET ?`,
        )
        .bind(...args, limit + 1, Math.max(opts.offset ?? 0, 0))
        .all<{
          id: string;
          email: string;
          name: string;
          plan: string;
          google_sub: string;
          created_at: number;
          last_login_at: number;
          blocked_at: number | null;
          blocked_reason: string | null;
          sites: number;
          has_password: number;
        }>()
    ).results;
    return {
      rows: rows.slice(0, limit).map((r) => ({
        id: r.id,
        email: r.email,
        name: r.name,
        plan: r.plan,
        createdAt: r.created_at,
        lastLoginAt: r.last_login_at,
        blockedAt: r.blocked_at,
        blockedReason: r.blocked_reason,
        sites: Number(r.sites),
        hasPassword: Boolean(r.has_password),
        hasGoogle: !String(r.google_sub).startsWith('pw:') && r.google_sub !== '',
      })),
      hasMore: rows.length > limit,
    };
  }

  async function accountDetail(id: string) {
    const { rows } = await listAccounts({ q: id, limit: 1 });
    const account = rows.find((r) => r.id === id);
    if (!account) return null;
    const sites = (await listSites({ accountId: id, limit: 200 })).rows;
    const grants = (
      await db
        .prepare(
          `SELECT g.id, g.site_id, g.created_at, c.name FROM oauth_grants g
           JOIN oauth_clients c ON c.id = g.client_id
           WHERE g.account_id = ? AND g.revoked_at IS NULL ORDER BY g.created_at DESC LIMIT 100`,
        )
        .bind(id)
        .all<{ id: string; site_id: string | null; created_at: number; name: string }>()
    ).results.map((g) => ({
      id: g.id,
      siteId: g.site_id,
      createdAt: g.created_at,
      clientName: g.name,
    }));
    const sessions =
      (
        await db
          .prepare(`SELECT COUNT(*) AS n FROM sessions WHERE account_id = ? AND expires_at > ?`)
          .bind(id, rt.now())
          .first<{ n: number }>()
      )?.n ?? 0;
    return { account, sites, grants, sessions: Number(sessions) };
  }

  /** Blocks an account: no dashboard access, no agent connections. Its sites stay as they are. */
  async function blockAccount(id: string, reason: string): Promise<void> {
    const r = await db
      .prepare(`UPDATE accounts SET blocked_at = ?, blocked_reason = ? WHERE id = ?`)
      .bind(rt.now(), reason.trim().slice(0, 300), id)
      .run();
    if ((r.meta?.changes ?? 0) !== 1) throw new CoreError('not_found', 'No such account.');
    await db.batch([
      db.prepare(`DELETE FROM sessions WHERE account_id = ?`).bind(id),
      db
        .prepare(
          `UPDATE oauth_grants SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL`,
        )
        .bind(rt.now(), id),
    ]);
  }

  async function unblockAccount(id: string): Promise<void> {
    const r = await db
      .prepare(`UPDATE accounts SET blocked_at = NULL, blocked_reason = NULL WHERE id = ?`)
      .bind(id)
      .run();
    if ((r.meta?.changes ?? 0) !== 1) throw new CoreError('not_found', 'No such account.');
  }

  async function revokeAccountGrant(grantId: string): Promise<boolean> {
    const r = await db
      .prepare(`UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`)
      .bind(rt.now(), grantId)
      .run();
    return (r.meta?.changes ?? 0) === 1;
  }

  async function listSites(
    opts: {
      q?: string;
      status?: string;
      accountId?: string;
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<{ rows: AdminSiteRow[]; hasMore: boolean }> {
    const limit = clampLimit(opts.limit);
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts.q?.trim()) {
      where.push(
        `(s.slug LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\' OR a.email LIKE ? ESCAPE '\\' OR s.id = ?)`,
      );
      args.push(likeArg(opts.q), likeArg(opts.q), likeArg(opts.q), opts.q.trim());
    }
    if (opts.status && ['anonymous', 'claimed', 'suspended'].includes(opts.status)) {
      where.push('s.status = ?');
      args.push(opts.status);
    }
    if (opts.accountId) {
      where.push('s.account_id = ?');
      args.push(opts.accountId);
    }
    const rows = (
      await db
        .prepare(
          `SELECT s.id, s.slug, s.name, s.status, s.account_id, a.email AS owner_email,
                  s.created_at, s.expires_at, s.commit_seq,
                  (SELECT seq FROM commits c WHERE c.id = s.live_commit_id) AS live_seq,
                  COALESCE((SELECT SUM(size) FROM blobs b WHERE b.site_id = s.id), 0) AS bytes
           FROM sites s LEFT JOIN accounts a ON a.id = s.account_id
           ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           ORDER BY s.created_at DESC, s.id LIMIT ? OFFSET ?`,
        )
        .bind(...args, limit + 1, Math.max(opts.offset ?? 0, 0))
        .all<{
          id: string;
          slug: string;
          name: string;
          status: AdminSiteRow['status'];
          account_id: string | null;
          owner_email: string | null;
          created_at: number;
          expires_at: number | null;
          commit_seq: number;
          live_seq: number | null;
          bytes: number;
        }>()
    ).results;
    return {
      rows: rows.slice(0, limit).map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        status: r.status,
        accountId: r.account_id,
        ownerEmail: r.owner_email,
        createdAt: r.created_at,
        expiresAt: r.expires_at,
        commitSeq: r.commit_seq,
        liveSeq: r.live_seq,
        bytes: Number(r.bytes),
      })),
      hasMore: rows.length > limit,
    };
  }

  /** Everything the site page needs apart from history (core.history) and rollback (core.rollback). */
  async function siteDetail(id: string) {
    const site = (await listSites({ q: id, limit: 1 })).rows.find((s) => s.id === id);
    if (!site) return null;
    const tokens = (
      await db
        .prepare(
          `SELECT id, label, created_at, last_used_at, revoked_at FROM site_tokens
           WHERE site_id = ? ORDER BY created_at DESC LIMIT 50`,
        )
        .bind(id)
        .all<{
          id: string;
          label: string;
          created_at: number;
          last_used_at: number | null;
          revoked_at: number | null;
        }>()
    ).results.map((t) => ({
      id: t.id,
      label: t.label,
      createdAt: t.created_at,
      lastUsedAt: t.last_used_at,
      revokedAt: t.revoked_at,
    }));
    const domains = (
      await db
        .prepare(`SELECT hostname, status, error FROM custom_domains WHERE site_id = ?`)
        .bind(id)
        .all<{ hostname: string; status: string; error: string | null }>()
    ).results;
    const files = await db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM commit_files cf
         JOIN sites s ON s.live_commit_id = cf.commit_id WHERE s.id = ?`,
      )
      .bind(id)
      .first<{ n: number; bytes: number }>();
    const submissions =
      (
        await db
          .prepare(`SELECT COUNT(*) AS n FROM form_submissions WHERE site_id = ?`)
          .bind(id)
          .first<{ n: number }>()
      )?.n ?? 0;
    return {
      site,
      tokens,
      domains,
      liveFiles: Number(files?.n ?? 0),
      liveBytes: Number(files?.bytes ?? 0),
      submissions: Number(submissions),
    };
  }

  /** Suspended sites are not served, cannot be edited and their tokens stop working. */
  async function setSiteSuspended(id: string, suspended: boolean): Promise<void> {
    const r = await db
      .prepare(
        suspended
          ? `UPDATE sites SET status = 'suspended' WHERE id = ? AND status != 'suspended'`
          : `UPDATE sites SET status = CASE WHEN account_id IS NULL THEN 'anonymous' ELSE 'claimed' END
             WHERE id = ? AND status = 'suspended'`,
      )
      .bind(id)
      .run();
    if ((r.meta?.changes ?? 0) !== 1) {
      throw new CoreError(
        'invalid',
        suspended ? 'Site not found or already suspended.' : 'Site not found or not suspended.',
      );
    }
  }

  async function listSubmissions(
    opts: { siteId?: string; limit?: number; before?: number } = {},
  ): Promise<{ rows: AdminSubmissionRow[]; hasMore: boolean }> {
    const limit = clampLimit(opts.limit, 30);
    const where = ['f.created_at < ?'];
    const args: unknown[] = [opts.before ?? Number.MAX_SAFE_INTEGER];
    if (opts.siteId) {
      where.push('f.site_id = ?');
      args.push(opts.siteId);
    }
    const rows = (
      await db
        .prepare(
          `SELECT f.id, f.site_id, s.name, s.slug, f.form, f.payload, f.created_at, f.notified_at
           FROM form_submissions f JOIN sites s ON s.id = f.site_id
           WHERE ${where.join(' AND ')} ORDER BY f.created_at DESC, f.id DESC LIMIT ?`,
        )
        .bind(...args, limit + 1)
        .all<{
          id: string;
          site_id: string;
          name: string;
          slug: string;
          form: string;
          payload: string;
          created_at: number;
          notified_at: number | null;
        }>()
    ).results;
    return {
      rows: rows.slice(0, limit).map((r) => ({
        id: r.id,
        siteId: r.site_id,
        siteName: r.name,
        siteSlug: r.slug,
        form: r.form,
        fields: JSON.parse(r.payload) as Record<string, string>,
        createdAt: r.created_at,
        notifiedAt: r.notified_at,
      })),
      hasMore: rows.length > limit,
    };
  }

  async function listAllDomains(status?: string): Promise<AdminDomainRow[]> {
    const rows = (
      await db
        .prepare(
          `SELECT d.hostname, d.site_id, s.slug, d.status, d.error, d.created_at
           FROM custom_domains d JOIN sites s ON s.id = d.site_id
           ${status ? 'WHERE d.status = ?' : ''} ORDER BY d.created_at DESC LIMIT 200`,
        )
        .bind(...(status ? [status] : []))
        .all<{
          hostname: string;
          site_id: string;
          slug: string;
          status: string;
          error: string | null;
          created_at: number;
        }>()
    ).results;
    return rows.map((r) => ({
      hostname: r.hostname,
      siteId: r.site_id,
      siteSlug: r.slug,
      status: r.status,
      error: r.error,
      createdAt: r.created_at,
    }));
  }

  /** Publishes whose live check gave up and rolled back (or could not). Newest first. */
  async function listFailedChecks(limit = 30): Promise<FailedCheckRow[]> {
    const rows = (
      await db
        .prepare(
          `SELECT c.site_id, s.slug, c.id, c.seq, c.verify_error, c.created_at
           FROM commits c JOIN sites s ON s.id = c.site_id
           WHERE c.verify_state = 'failed' ORDER BY c.created_at DESC LIMIT ?`,
        )
        .bind(clampLimit(limit))
        .all<{
          site_id: string;
          slug: string;
          id: string;
          seq: number;
          verify_error: string | null;
          created_at: number;
        }>()
    ).results;
    return rows.map((r) => ({
      siteId: r.site_id,
      siteSlug: r.slug,
      commitId: r.id,
      seq: r.seq,
      error: r.verify_error,
      at: r.created_at,
    }));
  }

  return {
    listAccounts,
    accountDetail,
    blockAccount,
    unblockAccount,
    revokeAccountGrant,
    listSites,
    siteDetail,
    setSiteSuspended,
    listSubmissions,
    listAllDomains,
    listFailedChecks,
  };
}
