import { CoreError } from './errors';
import { monthOf } from './plans';
import { systemRuntime, type BlobStore, type Runtime, type SqlDatabase } from './ports';
import type { Author } from './types';

/**
 * Queue of cloud builds: source projects that have to be built before they are a website.
 * apps/web adds jobs, apps/build (a separate Worker with a container) takes them. The two only
 * share the database and the bucket, so neither deploy depends on the other.
 */

/** Containers are paid by the second, so both limits protect the bill. */
export const BUILD_LIMITS = { perAccountMonth: 20, allMonth: 150 };

/** A running job this old lost its Worker and will not report back. */
const STALE_MS = 20 * 60 * 1000;
/** The build Worker reports every minute; older than this means it is not deployed. */
const ALIVE_MS = 5 * 60 * 1000;

export type BuildStatus = 'queued' | 'running' | 'done' | 'awaiting_approval' | 'failed';

export interface BuildJob {
  id: string;
  accountId: string;
  siteId: string;
  status: BuildStatus;
  author: Author;
  message: string;
  subdir: string;
  stripExternalScripts: boolean;
  log: string;
  error: string | null;
  version: number | null;
  createdAt: number;
  finishedAt: number | null;
}

interface Row {
  id: string;
  account_id: string;
  site_id: string;
  status: BuildStatus;
  author: Author;
  message: string;
  subdir: string;
  strip_scripts: number;
  log: string;
  error: string | null;
  version: number | null;
  created_at: number;
  finished_at: number | null;
}

const toJob = (r: Row): BuildJob => ({
  id: r.id,
  accountId: r.account_id,
  siteId: r.site_id,
  status: r.status,
  author: r.author,
  message: r.message,
  subdir: r.subdir,
  stripExternalScripts: r.strip_scripts === 1,
  log: r.log,
  error: r.error,
  version: r.version,
  createdAt: r.created_at,
  finishedAt: r.finished_at,
});

export const buildSourceKey = (jobId: string) => `builds/${jobId}`;

const MAX_LOG = 8000;

export function createBuilds(deps: { db: SqlDatabase; blobs: BlobStore; runtime?: Runtime }) {
  const { db, blobs } = deps;
  const rt = deps.runtime ?? systemRuntime;

  const first = (sql: string, ...params: unknown[]) =>
    db
      .prepare(sql)
      .bind(...params)
      .first<Row>();

  /** True while a build Worker is there to take jobs. */
  async function available(): Promise<boolean> {
    const row = await db
      .prepare(`SELECT seen_at FROM build_worker WHERE id = 1`)
      .first<{ seen_at: number }>();
    return !!row && rt.now() - row.seen_at < ALIVE_MS;
  }

  async function heartbeat(): Promise<void> {
    await db
      .prepare(
        `INSERT INTO build_worker (id, seen_at) VALUES (1, ?1) ON CONFLICT (id) DO UPDATE SET seen_at = ?1`,
      )
      .bind(rt.now())
      .run();
  }

  async function enqueue(input: {
    accountId: string;
    siteId: string;
    archive: Uint8Array;
    message: string;
    author: Author;
    subdir?: string;
    stripExternalScripts?: boolean;
  }): Promise<BuildJob> {
    const now = rt.now();
    const month = monthOf(now);
    const since = Date.parse(`${month}-01T00:00:00Z`);
    const count = async (sql: string, ...params: unknown[]) =>
      Number(
        (
          await db
            .prepare(sql)
            .bind(...params)
            .first<{ n: number }>()
        )?.n ?? 0,
      );
    const busy = await count(
      `SELECT COUNT(*) AS n FROM build_jobs WHERE account_id = ? AND status IN ('queued','running')`,
      input.accountId,
    );
    if (busy)
      throw new CoreError('conflict', 'A build of yours is still running. Wait for it to finish.');
    const mine = await count(
      `SELECT COUNT(*) AS n FROM build_jobs WHERE account_id = ? AND created_at >= ?`,
      input.accountId,
      since,
    );
    if (mine >= BUILD_LIMITS.perAccountMonth)
      throw new CoreError(
        'limit',
        `The free beta allows ${BUILD_LIMITS.perAccountMonth} cloud builds a month. Build on your computer and upload the output folder.`,
      );
    const all = await count(`SELECT COUNT(*) AS n FROM build_jobs WHERE created_at >= ?`, since);
    if (all >= BUILD_LIMITS.allMonth)
      throw new CoreError(
        'limit',
        'Cloud builds are used up for this month. Build on your computer and upload the output folder.',
      );

    const id = rt.id('bld');
    await blobs.put(buildSourceKey(id), input.archive);
    await db
      .prepare(
        `INSERT INTO build_jobs (id, account_id, site_id, status, author, message, subdir, strip_scripts, created_at)
         VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.accountId,
        input.siteId,
        input.author,
        input.message,
        input.subdir ?? '',
        input.stripExternalScripts ? 1 : 0,
        now,
      )
      .run();
    return (await get(id))!;
  }

  async function get(id: string): Promise<BuildJob | null> {
    const row = await first(`SELECT * FROM build_jobs WHERE id = ?`, id);
    return row ? toJob(row) : null;
  }

  async function latestForSite(siteId: string): Promise<BuildJob | null> {
    const row = await first(
      `SELECT * FROM build_jobs WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      siteId,
    );
    return row ? toJob(row) : null;
  }

  async function finish(
    id: string,
    result: {
      status: 'done' | 'awaiting_approval' | 'failed';
      log?: string;
      error?: string;
      version?: number;
    },
  ): Promise<void> {
    await db
      .prepare(
        `UPDATE build_jobs SET status = ?, log = ?, error = ?, version = ?, finished_at = ? WHERE id = ?`,
      )
      .bind(
        result.status,
        (result.log ?? '').slice(-MAX_LOG),
        result.error?.slice(0, 1000) ?? null,
        result.version ?? null,
        rt.now(),
        id,
      )
      .run();
    await blobs.delete(buildSourceKey(id));
  }

  /** Takes the oldest queued job, if fewer than `concurrent` are running. */
  async function claim(concurrent: number): Promise<BuildJob | null> {
    const stale = (
      await db
        .prepare(`SELECT id FROM build_jobs WHERE status = 'running' AND started_at < ?`)
        .bind(rt.now() - STALE_MS)
        .all<{ id: string }>()
    ).results;
    for (const s of stale) {
      await finish(s.id, { status: 'failed', error: 'The build did not finish. Try again.' });
    }
    // One statement, so two cron runs cannot take the same job or pass the limit together.
    const row = await first(
      `UPDATE build_jobs SET status = 'running', started_at = ?1
       WHERE id = (SELECT id FROM build_jobs WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1)
         AND (SELECT COUNT(*) FROM build_jobs WHERE status = 'running') < ?2
       RETURNING *`,
      rt.now(),
      concurrent,
    );
    return row ? toJob(row) : null;
  }

  return { available, heartbeat, enqueue, get, latestForSite, finish, claim };
}

export type Builds = ReturnType<typeof createBuilds>;
