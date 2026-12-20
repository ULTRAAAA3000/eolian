import { resolveRef } from './checks';
import type { Core } from './core';
import type { BlobStore, Runtime, SqlDatabase } from './ports';
import { blobKey } from './hash';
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
    const r = await fetchLive(site, `/${t}`);
    if (r.status >= 400) return `/${t} answered ${r.status}.`;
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
         JOIN sites s ON s.live_commit_id = c.id
         WHERE c.verify_state IS NULL AND c.kind = 'publish' AND c.created_at <= ? AND s.status != 'suspended'
         ORDER BY c.created_at LIMIT ?`,
      )
      .bind(rt.now() - (deps.minAgeMs ?? 60_000), deps.limit ?? 25)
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
      const hashes = (
        await deps.db
          .prepare(`SELECT hash FROM blobs WHERE site_id = ?`)
          .bind(id)
          .all<{ hash: string }>()
      ).results;
      for (const h of hashes) await deps.blobs.delete(blobKey(id, h.hash));
      await deps.db.batch([
        deps.db.prepare(`DELETE FROM draft_files WHERE site_id = ?1`).bind(id),
        deps.db.prepare(`DELETE FROM drafts WHERE site_id = ?1`).bind(id),
        deps.db
          .prepare(
            `DELETE FROM commit_files WHERE commit_id IN (SELECT id FROM commits WHERE site_id = ?1)`,
          )
          .bind(id),
        deps.db.prepare(`DELETE FROM commits WHERE site_id = ?1`).bind(id),
        deps.db.prepare(`DELETE FROM blobs WHERE site_id = ?1`).bind(id),
        deps.db.prepare(`DELETE FROM site_tokens WHERE site_id = ?1`).bind(id),
        deps.db.prepare(`DELETE FROM claim_codes WHERE site_id = ?1`).bind(id),
        deps.db.prepare(`DELETE FROM form_submissions WHERE site_id = ?1`).bind(id),
        deps.db.prepare(`DELETE FROM custom_domains WHERE site_id = ?1`).bind(id),
        deps.db.prepare(`DELETE FROM sites WHERE id = ?1`).bind(id),
      ]);
      purged++;
    } catch {
      // Leave it for the next run (R2 or D1 hiccup); never half-delete metadata before contents.
    }
  }
  return { purged };
}
