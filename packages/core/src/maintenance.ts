import { resolveRef } from './checks';
import type { Core } from './core';
import type { BlobStore, Runtime, SqlDatabase } from './ports';
import { blobKey } from './hash';
import { dropStage } from './transplant/store';
import { readCursor, writeCursor } from './cursors';
import { buildSourceKey } from './builds';
import { REPORT_RETENTION_MS } from './moderation';
import { systemRuntime } from './ports';

/**
 * Background jobs run from a Cron Trigger (apps/serve):
 *  - verifyLive: the post-publish live check (spec 8.1), with automatic rollback;
 *  - purgeExpiredSites: removal of unclaimed sites after their 48-hour window (spec 7.4).
 */

export interface LiveResponse {
  status: number;
  contentType?: string | null;
  body?: string;
}

export interface VerifyDeps {
  db: SqlDatabase;
  core: Core;
  /** Fetch a path of the live site the way a visitor would. */
  fetchLive(site: { id: string; slug: string }, path: string): Promise<LiveResponse>;
  runtime?: Runtime;
  /** A commit is checked only after this age, so caches and replication have settled. */
  minAgeMs?: number;
  /** Attempts before the site is rolled back. One attempt per cron run. */
  maxAttempts?: number;
  limit?: number;
  /** Versions older than this are left alone (default a week). */
  maxAgeMs?: number;
}

export interface VerifyResult {
  checked: number;
  ok: number;
  retrying: number;
  rolledBack: number;
  failedWithoutFallback: number;
}

const MAX_LINKS = 20;

/** Home page must load, and what it links to inside the site must not be broken. */
export async function liveProblem(
  site: { id: string; slug: string },
  fetchLive: VerifyDeps['fetchLive'],
): Promise<string | null> {
  const home = await fetchLive(site, '/');
  if (home.status !== 200) return `Home page answered ${home.status}.`;
  if (!/html/i.test(home.contentType ?? '')) return 'Home page is not HTML.';
  const html = home.body ?? '';
  const targets = new Set<string>();
  for (const m of html.matchAll(/\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const t = resolveRef('index.html', m[1] ?? m[2] ?? '');
    if (t && t !== '' && !(t === 'index.html')) targets.add(t);
    if (targets.size >= MAX_LINKS) break;
  }
  for (const t of targets) {
    // Sign-in pages of a closed part are made by the platform, not stored with the site.
    if (t === '_circle' || t.startsWith('_circle/')) continue;
    const r = await fetchLive(site, `/${t}`);
    // 401 and 403 are a closed page doing its job, not a broken link.
    if (r.status >= 400 && r.status !== 401 && r.status !== 403)
      return `/${t} answered ${r.status}.`;
  }
  return null;
}

export async function verifyLive(deps: VerifyDeps): Promise<VerifyResult> {
  const rt = deps.runtime ?? systemRuntime;
  const maxAttempts = deps.maxAttempts ?? 3;
  const rows = (
    await deps.db
      .prepare(
        `SELECT c.id, c.site_id, c.seq, c.verify_attempts, s.slug FROM commits c
         CROSS JOIN sites s ON s.id = c.site_id AND s.live_commit_id = c.id
         WHERE c.verify_state IS NULL AND c.kind = 'publish' AND c.created_at <= ? AND c.created_at > ? AND s.status != 'suspended'
         ORDER BY c.created_at LIMIT ?`,
      )
      // A version replaced before its check is never checked. The lower bound keeps those from
      // being read again every minute for ever.
      .bind(
        rt.now() - (deps.minAgeMs ?? 60_000),
        rt.now() - (deps.maxAgeMs ?? 7 * 24 * 3600_000),
        deps.limit ?? 25,
      )
      .all<{ id: string; site_id: string; seq: number; verify_attempts: number; slug: string }>()
  ).results;

  const out: VerifyResult = {
    checked: 0,
    ok: 0,
    retrying: 0,
    rolledBack: 0,
    failedWithoutFallback: 0,
  };
  for (const r of rows) {
    out.checked++;
    let problem: string | null;
    try {
      problem = await liveProblem({ id: r.site_id, slug: r.slug }, deps.fetchLive);
    } catch (e) {
      problem = `Check could not run: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (!problem) {
      await deps.db
        .prepare(`UPDATE commits SET verify_state = 'ok', verify_error = NULL WHERE id = ?`)
        .bind(r.id)
        .run();
      out.ok++;
      continue;
    }
    const attempts = r.verify_attempts + 1;
    if (attempts < maxAttempts) {
      await deps.db
        .prepare(`UPDATE commits SET verify_attempts = ?, verify_error = ? WHERE id = ?`)
        .bind(attempts, problem, r.id)
        .run();
      out.retrying++;
      continue;
    }
    await deps.db
      .prepare(
        `UPDATE commits SET verify_state = 'failed', verify_attempts = ?, verify_error = ? WHERE id = ?`,
      )
      .bind(attempts, problem, r.id)
      .run();
    // Roll back to the newest earlier version that did not fail its own check.
    const prev = await deps.db
      .prepare(
        `SELECT id, seq FROM commits WHERE site_id = ? AND seq < ? AND (verify_state IS NULL OR verify_state != 'failed')
         ORDER BY seq DESC LIMIT 1`,
      )
      .bind(r.site_id, r.seq)
      .first<{ id: string; seq: number }>();
    if (!prev) {
      out.failedWithoutFallback++;
      continue;
    }
    try {
      await deps.core.rollback(r.site_id, {
        toCommitId: prev.id,
        author: 'system',
        message:
          `Automatic rollback to version ${prev.seq}: version ${r.seq} failed the live check (${problem})`.slice(
            0,
            200,
          ),
      });
      out.rolledBack++;
    } catch {
      out.failedWithoutFallback++; // live moved meanwhile; nothing to undo
    }
  }
  return out;
}

export async function purgeExpiredSites(deps: {
  db: SqlDatabase;
  blobs: BlobStore;
  runtime?: Runtime;
  limit?: number;
}): Promise<{ purged: number }> {
  const rt = deps.runtime ?? systemRuntime;
  const sites = (
    await deps.db
      .prepare(
        `SELECT id FROM sites WHERE status = 'anonymous' AND expires_at IS NOT NULL AND expires_at <= ? LIMIT ?`,
      )
      .bind(rt.now(), deps.limit ?? 20)
      .all<{ id: string }>()
  ).results;
  let purged = 0;
  for (const { id } of sites) {
    try {
      await deleteSiteData(deps, id);
      purged++;
    } catch {
      // Leave it for the next run (R2 or D1 hiccup); never half-delete metadata before contents.
    }
  }
  return { purged };
}

/** Owner's "Delete site". Returns its custom hostnames so the caller can release them at the edge. */
export async function deleteOwnedSite(
  deps: { db: SqlDatabase; blobs: BlobStore },
  accountId: string,
  siteId: string,
): Promise<{ domains: { hostname: string; providerId: string | null }[] } | null> {
  const own = await deps.db
    .prepare(`SELECT id FROM sites WHERE id = ? AND account_id = ? AND status = 'claimed'`)
    .bind(siteId, accountId)
    .first<{ id: string }>();
  if (!own) return null;
  const { results } = await deps.db
    .prepare(`SELECT hostname, provider_id FROM custom_domains WHERE site_id = ?`)
    .bind(siteId)
    .all<{ hostname: string; provider_id: string | null }>();
  await deleteSiteData(deps, siteId);
  return { domains: results.map((r) => ({ hostname: r.hostname, providerId: r.provider_id })) };
}

/** Removes a site and everything that belongs to it: files in R2 first, then all rows. */
export async function deleteSiteData(
  deps: { db: SqlDatabase; blobs: BlobStore },
  id: string,
): Promise<void> {
  const hashes = (
    await deps.db
      .prepare(`SELECT hash FROM blobs WHERE site_id = ?`)
      .bind(id)
      .all<{ hash: string }>()
  ).results;
  for (const h of hashes) await deps.blobs.delete(blobKey(id, h.hash));
  // Uploaded sources of builds that have not run yet.
  const queued = (
    await deps.db
      .prepare(`SELECT id FROM build_jobs WHERE site_id = ? AND status IN ('queued','running')`)
      .bind(id)
      .all<{ id: string }>()
  ).results;
  for (const q of queued) await deps.blobs.delete(buildSourceKey(q.id));
  // Staged pages of a copy that was still running.
  const copies = (
    await deps.db
      .prepare(`SELECT id, data FROM transplant_jobs WHERE site_id = ?`)
      .bind(id)
      .all<{ id: string; data: string }>()
  ).results;
  for (const c of copies) await dropStage(deps.blobs, { id: c.id, data: JSON.parse(c.data) });
  // Photos clients attached to quote requests.
  const photos = (
    await deps.db
      .prepare(`SELECT id, request_id FROM quote_photos WHERE site_id = ?`)
      .bind(id)
      .all<{ id: string; request_id: string }>()
  ).results;
  for (const p of photos) await deps.blobs.delete(`quote/${id}/${p.request_id}/${p.id}`);
  // Circle: private files live outside the site's own blobs.
  const personal = (
    await deps.db
      .prepare(`SELECT id FROM circle_files WHERE site_id = ?`)
      .bind(id)
      .all<{ id: string }>()
  ).results;
  for (const f of personal) await deps.blobs.delete(`circle/${id}/${f.id}`);
  await deps.db.batch([
    deps.db.prepare(`DELETE FROM circle_files WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM circle_members WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM circle_sessions WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM circle_tokens WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM circle_requests WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM circle_sites WHERE site_id = ?1`).bind(id),
    deps.db
      .prepare(
        `UPDATE transplant_jobs SET data = '{"pages":[],"assets":[],"bytes":0,"warnings":[],"lost":[],"forms":[],"problems":[]}',
           start_url = '',
           status = CASE WHEN status IN ('done','cancelled') THEN status ELSE 'cancelled' END
         WHERE site_id = ?1`,
      )
      .bind(id),
    // The rows stay: they are what the monthly build limits count.
    deps.db
      .prepare(
        `UPDATE build_jobs SET log = '', error = NULL, message = '',
           status = CASE WHEN status IN ('queued','running') THEN 'failed' ELSE status END
         WHERE site_id = ?1`,
      )
      .bind(id),
    deps.db.prepare(`DELETE FROM draft_files WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM slot_bookings WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM slot_timeoff WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM slot_sites WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM quote_photos WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM quote_links WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM quote_requests WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM quote_sites WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM drafts WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM publish_requests WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM watch_issues WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM watch_sites WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM warden_journal WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM warden_sites WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM canon_history WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM canon_sites WHERE site_id = ?1`).bind(id),
    deps.db
      .prepare(
        `DELETE FROM commit_files WHERE commit_id IN (SELECT id FROM commits WHERE site_id = ?1)`,
      )
      .bind(id),
    deps.db.prepare(`UPDATE sites SET live_commit_id = NULL WHERE id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM commits WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM blobs WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM picture_copies WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM site_tokens WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM claim_codes WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM form_submissions WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM form_settings WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM social_settings WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM social_announcements WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM analytics_daily WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM analytics_seen WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM site_head_scripts WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM custom_domains WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM abuse_flags WHERE site_id = ?1`).bind(id),
    // Nothing left to act on; the report itself ages out with the other closed ones.
    deps.db
      .prepare(
        `UPDATE abuse_reports SET status = 'actioned', resolved_at = ?2 WHERE site_id = ?1 AND status = 'open'`,
      )
      .bind(id, Date.now()),
    // A grant or pending code limited to this site must go with it. Clearing site_id instead would
    // turn it into access to every site of the account (NULL means "all sites").
    deps.db.prepare(`DELETE FROM oauth_codes WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM oauth_grants WHERE site_id = ?1`).bind(id),
    deps.db.prepare(`DELETE FROM sites WHERE id = ?1`).bind(id),
  ]);
}

/**
 * Deletes an account for good (GDPR erasure): all its sites with their files, form messages and
 * domains, agent grants, sessions and the account row. Returns the hostnames of removed custom
 * domains so that the caller can release them at the edge provider.
 */
export async function deleteAccountData(
  deps: { db: SqlDatabase; blobs: BlobStore },
  accountId: string,
): Promise<{ sites: number; domains: { hostname: string; providerId: string | null }[] }> {
  const sites = (
    await deps.db
      .prepare(`SELECT id FROM sites WHERE account_id = ?`)
      .bind(accountId)
      .all<{ id: string }>()
  ).results;
  const domains: { hostname: string; providerId: string | null }[] = [];
  for (const { id } of sites) {
    const d = await deps.db
      .prepare(`SELECT hostname, provider_id FROM custom_domains WHERE site_id = ?`)
      .bind(id)
      .all<{ hostname: string; provider_id: string | null }>();
    for (const r of d.results) domains.push({ hostname: r.hostname, providerId: r.provider_id });
    await deleteSiteData(deps, id);
  }
  await deps.db.batch([
    deps.db.prepare(`DELETE FROM oauth_codes WHERE account_id = ?1`).bind(accountId),
    deps.db.prepare(`DELETE FROM oauth_grants WHERE account_id = ?1`).bind(accountId),
    deps.db.prepare(`DELETE FROM sessions WHERE account_id = ?1`).bind(accountId),
    deps.db.prepare(`DELETE FROM extension_connections WHERE account_id = ?1`).bind(accountId),
    deps.db
      .prepare(
        `DELETE FROM auth_tokens WHERE account_id = ?1 OR email = (SELECT email FROM accounts WHERE id = ?1)`,
      )
      .bind(accountId),
    deps.db.prepare(`DELETE FROM password_credentials WHERE account_id = ?1`).bind(accountId),
    deps.db.prepare(`DELETE FROM usage_monthly WHERE account_id = ?1`).bind(accountId),
    deps.db.prepare(`DELETE FROM pro_interest WHERE account_id = ?1`).bind(accountId),
    deps.db.prepare(`DELETE FROM build_jobs WHERE account_id = ?1`).bind(accountId),
    deps.db.prepare(`DELETE FROM transplant_jobs WHERE account_id = ?1`).bind(accountId),
    deps.db.prepare(`DELETE FROM transplant_proofs WHERE account_id = ?1`).bind(accountId),
    deps.db.prepare(`DELETE FROM accounts WHERE id = ?1`).bind(accountId),
  ]);
  return { sites: sites.length, domains };
}

/**
 * Removes file contents that no version and no draft refers to (e.g. from discarded drafts).
 * Only blobs older than `minAgeMs` are touched, so an upload in flight is never lost.
 *
 * Each run looks at the next `scan` blobs and remembers where it stopped, so the cost of a run
 * does not grow with the number of stored files.
 */
export async function collectOrphanBlobs(deps: {
  db: SqlDatabase;
  blobs: BlobStore;
  runtime?: Runtime;
  minAgeMs?: number;
  /** Most files removed in one run. */
  limit?: number;
  /** Most files looked at in one run. */
  scan?: number;
}): Promise<{ removed: number }> {
  const rt = deps.runtime ?? systemRuntime;
  const cutoff = rt.now() - (deps.minAgeMs ?? 60 * 60 * 1000);
  const limit = deps.limit ?? 100;
  const scan = deps.scan ?? 1000;
  const [afterSite = '', afterHash = ''] = (
    (await readCursor(deps.db, 'orphan_blobs')) ?? ''
  ).split(' ');
  const rows = (
    await deps.db
      .prepare(
        `SELECT b.site_id, b.hash, (b.created_at < ?1
           AND NOT EXISTS (SELECT 1 FROM commit_files f CROSS JOIN commits c ON c.id = f.commit_id
                           WHERE f.blob_hash = b.hash AND c.site_id = b.site_id)
           AND NOT EXISTS (SELECT 1 FROM draft_files d WHERE d.site_id = b.site_id AND d.blob_hash = b.hash)
         ) AS orphan
         FROM blobs b WHERE (b.site_id, b.hash) > (?2, ?3) ORDER BY b.site_id, b.hash LIMIT ?4`,
      )
      .bind(cutoff, afterSite, afterHash, scan)
      .all<{ site_id: string; hash: string; orphan: number }>()
  ).results;
  let removed = 0;
  let last: { site_id: string; hash: string } | undefined;
  for (const r of rows) {
    if (removed >= limit) break;
    last = r;
    if (!r.orphan) continue;
    try {
      // Removing takes a while, and somebody may have added the same file again meanwhile.
      const used = await deps.db
        .prepare(
          `SELECT EXISTS (SELECT 1 FROM draft_files WHERE site_id = ?1 AND blob_hash = ?2)
             OR EXISTS (SELECT 1 FROM commit_files f CROSS JOIN commits c ON c.id = f.commit_id
                        WHERE f.blob_hash = ?2 AND c.site_id = ?1) AS used`,
        )
        .bind(r.site_id, r.hash)
        .first<{ used: number }>();
      if (used?.used) continue;
      await deps.blobs.delete(blobKey(r.site_id, r.hash));
      await deps.db
        .prepare(
          `DELETE FROM blobs WHERE site_id = ?1 AND hash = ?2
             AND NOT EXISTS (SELECT 1 FROM draft_files d WHERE d.site_id = ?1 AND d.blob_hash = ?2)`,
        )
        .bind(r.site_id, r.hash)
        .run();
      removed++;
    } catch {
      // retried on the next pass
    }
  }
  // At the end of the table the next run starts over.
  const done = rows.length < scan && last === rows.at(-1);
  await writeCursor(deps.db, 'orphan_blobs', done || !last ? '' : `${last.site_id} ${last.hash}`);
  return { removed };
}

/** Drops expired sign-in links, old rate-limit counters and expired sessions. */
export async function purgeAuthData(deps: { db: SqlDatabase; runtime?: Runtime }): Promise<void> {
  const now = (deps.runtime ?? systemRuntime).now();
  await deps.db.batch([
    deps.db
      .prepare(`DELETE FROM auth_tokens WHERE expires_at < ?1 OR used_at IS NOT NULL`)
      .bind(now - 24 * 3600_000),
    deps.db.prepare(`DELETE FROM auth_attempts WHERE at < ?1`).bind(now - 24 * 3600_000),
    deps.db
      .prepare(`DELETE FROM usage_daily WHERE day < ?1`)
      .bind(new Date(now - 48 * 3600_000).toISOString().slice(0, 10)),
    deps.db.prepare(`DELETE FROM sessions WHERE expires_at < ?1`).bind(now),
    deps.db
      .prepare(`DELETE FROM abuse_reports WHERE status != 'open' AND resolved_at < ?1`)
      .bind(now - REPORT_RETENTION_MS),
  ]);
}
