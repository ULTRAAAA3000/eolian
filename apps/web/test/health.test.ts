import { describe, expect, it } from 'vitest';
import type { R2BucketLike, SqlDatabase } from '@eolian/core';
import { checkHealth } from '../src/lib/health/check';

const db = (lastRun: number | null, down = false): SqlDatabase =>
  ({
    prepare: (sql: string) => ({
      first: async () => {
        if (down) throw new Error('unavailable');
        if (/job_state/.test(sql)) return lastRun === null ? null : { last_run_at: lastRun };
        return { ok: 1 };
      },
    }),
  }) as unknown as SqlDatabase;
const files = { get: async () => null } as unknown as R2BucketLike;

describe('health', () => {
  const now = 1_800_000_000_000;

  it('is fine when the database, the bucket and the cron answer', async () => {
    expect(await checkHealth({ CMS_DB: db(now - 60_000), CMS_FILES: files }, now)).toEqual({
      ok: true,
      checks: { database: true, jobs: true, files: true },
    });
  });

  it('says when the cron went quiet or the database is down', async () => {
    const quiet = await checkHealth({ CMS_DB: db(now - 3600_000), CMS_FILES: files }, now);
    expect(quiet.ok).toBe(false);
    expect(quiet.checks).toMatchObject({ database: true, jobs: false });
    const down = await checkHealth({ CMS_DB: db(now, true), CMS_FILES: files }, now);
    expect(down.checks).toMatchObject({ database: false, jobs: false, files: true });
  });

  it('has nothing to check without the bindings', async () => {
    expect(await checkHealth({})).toEqual({ ok: true, checks: {} });
  });
});
