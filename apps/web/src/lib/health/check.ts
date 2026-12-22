/**
 * What an outside uptime monitor asks (GET /api/health). It reads the database and the file
 * bucket, and looks whether the cron of apps/serve has run lately: a stopped cron cannot report
 * itself. Only yes or no is told, never why.
 */
import type { R2BucketLike, SqlDatabase } from '@eolian/core';

/** The live check runs every minute. */
const CRON_SILENT_MS = 10 * 60_000;

export interface Health {
  ok: boolean;
  checks: Partial<Record<'database' | 'files' | 'jobs', boolean>>;
}

export async function checkHealth(
  env: { CMS_DB?: SqlDatabase; CMS_FILES?: R2BucketLike },
  now = Date.now(),
): Promise<Health> {
  const checks: Health['checks'] = {};
  const works = async (run: () => Promise<boolean>) => {
    try {
      return await run();
    } catch {
      return false;
    }
  };
  const { CMS_DB: db, CMS_FILES: files } = env;
  if (db) {
    checks.database = await works(async () => !!(await db.prepare('SELECT 1 AS ok').first()));
    checks.jobs = await works(async () => {
      const row = await db
        .prepare(`SELECT last_run_at FROM job_state WHERE job = 'live_check'`)
        .first<{ last_run_at: number }>();
      return !!row && now - row.last_run_at < CRON_SILENT_MS;
    });
  }
  if (files) {
    // Asking for a file that is not there is an answer too.
    checks.files = await works(async () => {
      await files.get('health-probe');
      return true;
    });
  }
  return { ok: Object.values(checks).every(Boolean), checks };
}
