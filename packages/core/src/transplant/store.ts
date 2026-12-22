import { CoreError } from '../errors';
import type { BlobStore, Runtime, SqlDatabase } from '../ports';

/**
 * Who has proven control of which host, and the copy jobs. A job advances in small steps (one
 * page, a handful of files), because a Worker request cannot do a whole site at once; a lease
 * keeps two steps of one job from running together.
 */

/** Browser time is paid by the second, so both limits protect the bill. */
export const TRANSPLANT_LIMITS = { perAccountMonth: 10, allMonth: 300 };
const LEASE_MS = 90_000;
/** A job nobody has advanced for this long is abandoned. */
export const ABANDONED_MS = 24 * 3600_000;

export type JobStatus = 'rendering' | 'assets' | 'building' | 'done' | 'failed' | 'cancelled';
export const ACTIVE: JobStatus[] = ['rendering', 'assets', 'building'];

export interface JobPage {
  url: string;
  file: string;
  address: string;
  status: 'waiting' | 'copied' | 'failed';
  title?: string;
  /** Where the browser ended up, when not at `url`: relative addresses count from there. */
  base?: string;
  /** Times it was opened. Browser time is paid for, so a page that never answers is given up. */
  tries?: number;
  notes: string[];
}
export interface JobAsset {
  url: string;
  kind: 'css' | 'image' | 'font' | 'media' | 'file';
  status: 'waiting' | 'done' | 'skipped';
  /** Path in the site. */
  path?: string;
  reason?: string;
  /** Where a stylesheet really came from, when it was forwarded. */
  base?: string;
  /** Stylesheets importing stylesheets are followed only so far. */
  depth: number;
}
export interface JobData {
  pages: JobPage[];
  /** Files of pages left out because of the page limit. */
  over?: string[];
  assets: JobAsset[];
  bytes: number;
  warnings: string[];
  lost: string[];
  forms: { name: string; page: string; fields: string[] }[];
  /** Publish checks on the finished draft, in words. */
  problems: string[];
  error?: string;
}

export interface Job {
  id: string;
  accountId: string;
  siteId: string;
  startUrl: string;
  status: JobStatus;
  data: JobData;
  createdAt: number;
  updatedAt: number;
}

interface Row {
  id: string;
  account_id: string;
  site_id: string;
  start_url: string;
  status: JobStatus;
  data: string;
  created_at: number;
  updated_at: number;
}

const toJob = (r: Row): Job => ({
  id: r.id,
  accountId: r.account_id,
  siteId: r.site_id,
  startUrl: r.start_url,
  status: r.status,
  data: JSON.parse(r.data) as JobData,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const stageKey = (jobId: string, name: string) => `transplant/${jobId}/${name}`;

/** Removes the unbuilt pages and stylesheets of a job. */
export async function dropStage(blobs: BlobStore, job: { id: string; data: JobData }) {
  const names = [
    ...job.data.pages.map((_, i) => `p${i}`),
    ...job.data.assets.flatMap((a, i) => (a.kind === 'css' ? [`c${i}`] : [])),
  ];
  for (const n of names) await blobs.delete(stageKey(job.id, n));
}

export function createTransplants(db: SqlDatabase, rt: Runtime, blobs: BlobStore) {
  const rows = async (sql: string, ...params: unknown[]) =>
    (
      await db
        .prepare(sql)
        .bind(...params)
        .all<Row>()
    ).results.map(toJob);

  /** The token this account publishes on `host`. Another account gets another one. */
  async function proofToken(accountId: string, host: string): Promise<string> {
    await db
      .prepare(
        `INSERT OR IGNORE INTO transplant_proofs (account_id, host, token, created_at) VALUES (?,?,?,?)`,
      )
      .bind(accountId, host, rt.id('v').slice(2), rt.now())
      .run();
    const r = await db
      .prepare(`SELECT token FROM transplant_proofs WHERE account_id = ? AND host = ?`)
      .bind(accountId, host)
      .first<{ token: string }>();
    return r!.token;
  }

  async function count(sql: string, ...params: unknown[]): Promise<number> {
    const r = await db
      .prepare(sql)
      .bind(...params)
      .first<{ n: number }>();
    return Number(r?.n ?? 0);
  }

  /** Throws when this account may not start another copy now. */
  async function assertCanStart(accountId: string): Promise<void> {
    const now = rt.now();
    const month = new Date(now).toISOString().slice(0, 7);
    const since = Date.parse(`${month}-01T00:00:00Z`);
    await purge();
    if (
      await count(
        `SELECT COUNT(*) AS n FROM transplant_jobs WHERE account_id = ? AND status IN ('rendering','assets','building')`,
        accountId,
      )
    )
      throw new CoreError(
        'conflict',
        'A copy of yours is still running. Finish or cancel it first.',
      );
    const mine = await count(
      `SELECT COUNT(*) AS n FROM transplant_jobs WHERE account_id = ? AND created_at >= ?`,
      accountId,
      since,
    );
    if (mine >= TRANSPLANT_LIMITS.perAccountMonth)
      throw new CoreError(
        'limit',
        `The free beta allows ${TRANSPLANT_LIMITS.perAccountMonth} site moves a month.`,
      );
    const all = await count(
      `SELECT COUNT(*) AS n FROM transplant_jobs WHERE created_at >= ?`,
      since,
    );
    if (all >= TRANSPLANT_LIMITS.allMonth)
      throw new CoreError('limit', 'Site moves are used up for this month. Try again next month.');
  }

  async function createJob(input: {
    accountId: string;
    siteId: string;
    startUrl: string;
    data: JobData;
  }): Promise<Job> {
    const id = rt.id('tp');
    const now = rt.now();
    // One statement, so two clicks cannot start two copies.
    const r = await db
      .prepare(
        `INSERT INTO transplant_jobs (id, account_id, site_id, start_url, status, data, created_at, updated_at)
         SELECT ?1, ?2, ?3, ?4, 'rendering', ?5, ?6, ?6
         WHERE NOT EXISTS (SELECT 1 FROM transplant_jobs WHERE account_id = ?2 AND status IN ('rendering','assets','building'))`,
      )
      .bind(id, input.accountId, input.siteId, input.startUrl, JSON.stringify(input.data), now)
      .run();
    if (r.meta?.changes === 0)
      throw new CoreError(
        'conflict',
        'A copy of yours is still running. Finish or cancel it first.',
      );
    return (await getJob(input.accountId, id))!;
  }

  /** The job, only for its own account. */
  async function getJob(accountId: string, id: string): Promise<Job | null> {
    return (
      (
        await rows(`SELECT * FROM transplant_jobs WHERE id = ? AND account_id = ?`, id, accountId)
      )[0] ?? null
    );
  }

  const listJobs = (accountId: string) =>
    rows(
      `SELECT * FROM transplant_jobs WHERE account_id = ? ORDER BY created_at DESC, id DESC LIMIT 10`,
      accountId,
    );

  /** Returns the lease (its end time), or null when another step holds the job. */
  async function leaseJob(id: string): Promise<number | null> {
    const now = rt.now();
    const until = now + LEASE_MS;
    const r = await db
      .prepare(
        `UPDATE transplant_jobs SET lease_until = ? WHERE id = ? AND lease_until < ? AND status IN ('rendering','assets','building')`,
      )
      .bind(until, id, now)
      .run();
    return r.meta?.changes ? until : null;
  }

  /** Saves a step and releases the lease. A job cancelled meanwhile stays cancelled. */
  async function saveJob(job: Job): Promise<void> {
    await db
      .prepare(
        `UPDATE transplant_jobs SET status = ?, data = ?, lease_until = 0, updated_at = ?
         WHERE id = ? AND status IN ('rendering','assets','building')`,
      )
      .bind(job.status, JSON.stringify(job.data), rt.now(), job.id)
      .run();
  }

  /** Writes down what a step is about to do, and keeps the lease. */
  async function noteJob(job: Job): Promise<void> {
    await db
      .prepare(
        `UPDATE transplant_jobs SET data = ? WHERE id = ? AND status IN ('rendering','assets','building')`,
      )
      .bind(JSON.stringify(job.data), job.id)
      .run();
  }

  async function endJob(job: Job, status: 'failed' | 'cancelled', error?: string): Promise<void> {
    job.status = status;
    if (error) job.data.error = error;
    await saveJob(job);
    await dropStage(blobs, job);
  }

  /** Abandoned jobs are closed and their staged files removed. */
  async function purge(): Promise<number> {
    const old = await rows(
      `SELECT * FROM transplant_jobs WHERE status IN ('rendering','assets','building') AND updated_at < ? LIMIT 20`,
      rt.now() - ABANDONED_MS,
    );
    for (const job of old) await endJob(job, 'failed', 'The copy was not finished.');
    return old.length;
  }

  return {
    proofToken,
    assertCanStart,
    createJob,
    getJob,
    listJobs,
    leaseJob,
    saveJob,
    noteJob,
    endJob,
    purge,
    stage: (jobId: string, name: string, bytes: Uint8Array) =>
      blobs.put(stageKey(jobId, name), bytes),
    staged: (jobId: string, name: string) => blobs.get(stageKey(jobId, name)),
    dropStage: (job: Job) => dropStage(blobs, job),
  };
}

export type Transplants = ReturnType<typeof createTransplants>;
