import { sha256Hex } from './hash';
import { randomSecret } from './accounts';
import type { Runtime, SqlDatabase } from './ports';

/**
 * Storage for the owner admin panel (docs/admin.md): sessions, the audit log, throttle
 * counters and the read-only statistics for the overview. Credentials are NOT here: they are
 * Worker secrets checked in apps/web, so no database row can ever grant admin access.
 */

export const ADMIN_ABSOLUTE_MS = 8 * 60 * 60 * 1000;
export const ADMIN_IDLE_MS = 60 * 60 * 1000;

export interface AdminSession {
  /** SHA-256 of the cookie value. Safe to show and to use as a CSRF seed. */
  id: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  userAgent: string;
}

export interface AuditEntry {
  id: number;
  at: number;
  action: string;
  target: string;
  detail: string;
  ipHash: string;
}

export interface DayCount {
  day: string;
  count: number;
}

export interface OverviewStats {
  accounts: { total: number; last7d: number; blocked: number };
  sites: { total: number; anonymous: number; claimed: number; suspended: number; last7d: number };
  commits: { total: number; last24h: number; verifyFailed: number };
  storage: { bytes: number; blobs: number };
  forms: { total: number; last7d: number };
  domains: Record<string, number>;
  grants: { active: number };
  tokens: { active: number };
  sitesPerDay: DayCount[];
  commitsPerDay: DayCount[];
}

const hashOf = (v: string) => sha256Hex(new TextEncoder().encode(v));
const DAY = 24 * 60 * 60 * 1000;

export function createAdminStore(db: SqlDatabase, rt: Runtime) {
  async function createSession(meta: { ipHash?: string; userAgent?: string } = {}) {
    const token = randomSecret('adm_');
    const now = rt.now();
    await db
      .prepare(
        `INSERT INTO admin_sessions (id, created_at, last_seen_at, expires_at, ip_hash, user_agent)
         VALUES (?,?,?,?,?,?)`,
      )
      .bind(
        await hashOf(token),
        now,
        now,
        now + ADMIN_ABSOLUTE_MS,
        meta.ipHash ?? '',
        (meta.userAgent ?? '').slice(0, 200),
      )
      .run();
    return { token, expiresAt: now + ADMIN_ABSOLUTE_MS };
  }

  /** A live session (absolute and idle timeouts enforced) and refreshes its idle clock. */
  async function sessionFor(token: string | undefined | null): Promise<AdminSession | null> {
    if (typeof token !== 'string' || !token.startsWith('adm_') || token.length > 100) return null;
    const id = await hashOf(token);
    const now = rt.now();
    const row = await db.prepare(`SELECT * FROM admin_sessions WHERE id = ?`).bind(id).first<{
      id: string;
      created_at: number;
      last_seen_at: number;
      expires_at: number;
      user_agent: string;
    }>();
    if (!row) return null;
    if (row.expires_at <= now || row.last_seen_at + ADMIN_IDLE_MS <= now) {
      await db.prepare(`DELETE FROM admin_sessions WHERE id = ?`).bind(id).run();
      return null;
    }
    // Writing on every request would be wasteful; once a minute keeps the idle clock honest.
    if (now - row.last_seen_at > 60_000) {
      await db
        .prepare(`UPDATE admin_sessions SET last_seen_at = ? WHERE id = ?`)
        .bind(now, id)
        .run();
    }
    return {
      id,
      createdAt: row.created_at,
      lastSeenAt: now,
      expiresAt: row.expires_at,
      userAgent: row.user_agent,
    };
  }

  async function deleteSession(token: string): Promise<void> {
    await db
      .prepare(`DELETE FROM admin_sessions WHERE id = ?`)
      .bind(await hashOf(token))
      .run();
  }

  /** Sign out everywhere. Returns how many sessions were removed. */
  async function deleteAllSessions(): Promise<number> {
    const r = await db.prepare(`DELETE FROM admin_sessions`).run();
    return r.meta?.changes ?? 0;
  }

  async function listSessions(): Promise<AdminSession[]> {
    const rows = await db
      .prepare(
        `SELECT * FROM admin_sessions WHERE expires_at > ? ORDER BY created_at DESC LIMIT 50`,
      )
      .bind(rt.now())
      .all<{
        id: string;
        created_at: number;
        last_seen_at: number;
        expires_at: number;
        user_agent: string;
      }>();
    return rows.results.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      expiresAt: r.expires_at,
      userAgent: r.user_agent,
    }));
  }

  async function audit(
    action: string,
    target = '',
    detail: unknown = '',
    ipHash = '',
  ): Promise<void> {
    const d = typeof detail === 'string' ? detail : JSON.stringify(detail);
    await db
      .prepare(`INSERT INTO admin_audit (at, action, target, detail, ip_hash) VALUES (?,?,?,?,?)`)
      .bind(rt.now(), action.slice(0, 80), target.slice(0, 200), d.slice(0, 2000), ipHash)
      .run();
  }

  async function listAudit(opts: { limit?: number; before?: number; action?: string } = {}) {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts.before) {
      where.push('id < ?');
      args.push(opts.before);
    }
    if (opts.action) {
      where.push("action LIKE ? ESCAPE '\\'");
      args.push(`${opts.action.replace(/[%_\\]/g, (c) => '\\' + c)}%`);
    }
    const rows = await db
      .prepare(
        `SELECT * FROM admin_audit ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY id DESC LIMIT ?`,
      )
      .bind(...args, limit)
      .all<{
        id: number;
        at: number;
        action: string;
        target: string;
        detail: string;
        ip_hash: string;
      }>();
    return rows.results.map((r): AuditEntry => ({
      id: r.id,
      at: r.at,
      action: r.action,
      target: r.target,
      detail: r.detail,
      ipHash: r.ip_hash,
    }));
  }

  /** Adds one to the counter of `key` in the current window and returns the new value. */
  async function hit(key: string, windowMs: number): Promise<number> {
    const window = Math.floor(rt.now() / windowMs);
    await db
      .prepare(
        `INSERT INTO admin_attempts (key, window, count, expires_at) VALUES (?,?,1,?)
         ON CONFLICT (key, window) DO UPDATE SET count = count + 1`,
      )
      .bind(key, window, (window + 1) * windowMs)
      .run();
    return count(key, windowMs);
  }

  async function count(key: string, windowMs: number): Promise<number> {
    const window = Math.floor(rt.now() / windowMs);
    const row = await db
      .prepare(`SELECT count FROM admin_attempts WHERE key = ? AND window = ?`)
      .bind(key, window)
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  /** True only the first time `key` is claimed (TOTP replay protection). */
  async function claimOnce(key: string): Promise<boolean> {
    const r = await db
      .prepare(
        `INSERT INTO admin_attempts (key, window, count, expires_at) VALUES (?,0,1,?) ON CONFLICT DO NOTHING`,
      )
      .bind(key, rt.now() + 2 * DAY)
      .run();
    return (r.meta?.changes ?? 0) > 0;
  }

  /** Housekeeping, safe to call often: expired sessions, old counters, audit past a year. */
  async function cleanup(): Promise<void> {
    const now = rt.now();
    await db.batch([
      db.prepare(`DELETE FROM admin_sessions WHERE expires_at <= ?`).bind(now),
      db.prepare(`DELETE FROM admin_attempts WHERE expires_at <= ?`).bind(now),
      db.prepare(`DELETE FROM admin_audit WHERE at < ?`).bind(now - 400 * DAY),
    ]);
  }

  async function num(sql: string, ...args: unknown[]): Promise<number> {
    const r = await db
      .prepare(sql)
      .bind(...args)
      .first<{ n: number | null }>();
    return Number(r?.n ?? 0);
  }

  async function perDay(table: string, col: string, days: number): Promise<DayCount[]> {
    const since = rt.now() - days * DAY;
    // Table and column names are constants of this module, never user input.
    const rows = await db
      .prepare(
        `SELECT strftime('%Y-%m-%d', ${col} / 1000, 'unixepoch') AS day, COUNT(*) AS n
         FROM ${table} WHERE ${col} >= ? GROUP BY day ORDER BY day`,
      )
      .bind(since)
      .all<{ day: string; n: number }>();
    const byDay = new Map(rows.results.map((r) => [r.day, Number(r.n)]));
    const out: DayCount[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(rt.now() - i * DAY).toISOString().slice(0, 10);
      out.push({ day: d, count: byDay.get(d) ?? 0 });
    }
    return out;
  }

  async function overview(): Promise<OverviewStats> {
    const now = rt.now();
    const week = now - 7 * DAY;
    const domains: Record<string, number> = {};
    const dom = await db
      .prepare(`SELECT status, COUNT(*) AS n FROM custom_domains GROUP BY status`)
      .all<{ status: string; n: number }>();
    for (const r of dom.results) domains[r.status] = Number(r.n);
    const [
      accTotal,
      acc7,
      accBlocked,
      sitesTotal,
      anon,
      claimed,
      susp,
      sites7,
      commitsTotal,
      commits24,
      verifyFailed,
      bytes,
      blobs,
      formsTotal,
      forms7,
      grants,
      tokens,
    ] = await Promise.all([
      num(`SELECT COUNT(*) AS n FROM accounts`),
      num(`SELECT COUNT(*) AS n FROM accounts WHERE created_at >= ?`, week),
      num(`SELECT COUNT(*) AS n FROM accounts WHERE blocked_at IS NOT NULL`),
      num(`SELECT COUNT(*) AS n FROM sites`),
      num(`SELECT COUNT(*) AS n FROM sites WHERE status = 'anonymous'`),
      num(`SELECT COUNT(*) AS n FROM sites WHERE status = 'claimed'`),
      num(`SELECT COUNT(*) AS n FROM sites WHERE status = 'suspended'`),
      num(`SELECT COUNT(*) AS n FROM sites WHERE created_at >= ?`, week),
      num(`SELECT COUNT(*) AS n FROM commits`),
      num(`SELECT COUNT(*) AS n FROM commits WHERE created_at >= ?`, now - DAY),
      num(`SELECT COUNT(*) AS n FROM commits WHERE verify_state = 'failed'`),
      num(`SELECT SUM(size) AS n FROM blobs`),
      num(`SELECT COUNT(*) AS n FROM blobs`),
      num(`SELECT COUNT(*) AS n FROM form_submissions`),
      num(`SELECT COUNT(*) AS n FROM form_submissions WHERE created_at >= ?`, week),
      num(
        `SELECT COUNT(*) AS n FROM oauth_grants WHERE revoked_at IS NULL AND refresh_expires_at > ?`,
        now,
      ),
      num(`SELECT COUNT(*) AS n FROM site_tokens WHERE revoked_at IS NULL`),
    ]);
    return {
      accounts: { total: accTotal, last7d: acc7, blocked: accBlocked },
      sites: { total: sitesTotal, anonymous: anon, claimed, suspended: susp, last7d: sites7 },
      commits: { total: commitsTotal, last24h: commits24, verifyFailed },
      storage: { bytes, blobs },
      forms: { total: formsTotal, last7d: forms7 },
      domains,
      grants: { active: grants },
      tokens: { active: tokens },
      sitesPerDay: await perDay('sites', 'created_at', 14),
      commitsPerDay: await perDay('commits', 'created_at', 14),
    };
  }

  /** Daily counts of what people create, for the metrics page. Oldest first, gaps filled with 0. */
  async function series(days: number) {
    const d = Math.min(Math.max(Math.floor(days), 1), 365);
    const [accounts, sites, commits, forms] = await Promise.all([
      perDay('accounts', 'created_at', d),
      perDay('sites', 'created_at', d),
      perDay('commits', 'created_at', d),
      perDay('form_submissions', 'created_at', d),
    ]);
    return { accounts, sites, commits, forms };
  }

  return {
    series,
    createSession,
    sessionFor,
    deleteSession,
    deleteAllSessions,
    listSessions,
    audit,
    listAudit,
    hit,
    count,
    claimOnce,
    cleanup,
    overview,
  };
}

export type AdminStore = ReturnType<typeof createAdminStore>;
