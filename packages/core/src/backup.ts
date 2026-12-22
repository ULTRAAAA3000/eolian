import { readCursor, writeCursor } from './cursors';
import { blobKey } from './hash';
import type { BlobStore, Runtime, SqlDatabase } from './ports';
import { systemRuntime } from './ports';

/**
 * A second copy in its own bucket, written by the cron of apps/serve when the bucket is bound.
 *
 *  - Files keep their live keys, so a restore can simply point the site bucket at the copy.
 *  - The database is written once a day as SQL: `wrangler d1 execute --file` loads it.
 *  - What was deleted here leaves the copy too (privacy): files after KEEP_GONE_DAYS, database
 *    dumps after KEEP_DUMP_DAYS.
 *
 * D1 Time Travel covers the last 30 days of the database already; R2 has no such history, which
 * is what this is mostly for. It lives in the same Cloudflare account: see docs/operations.md.
 */

// The privacy policy promises backups are gone within 30 days; a sweep can take a few days to
// notice a deletion.
export const KEEP_GONE_DAYS = 21;
export const KEEP_DUMP_DAYS = 14;
/** While new dumps fail the old ones stay longer, but never past those 30 days. */
const KEEP_DUMP_AT_MOST_DAYS = 28;
/** How long after the first try (or the last success) a missing dump is a problem. */
const DUMP_LATE_MS = 26 * 60 * 60 * 1000;

const DAY = 24 * 60 * 60 * 1000;
const PART_BYTES = 4 * 1024 * 1024;
const PAGE = 500;
/** D1 refuses statements over 100 KB, so long values are written in pieces of this many characters. */
const PIECE = 8000;

export interface BackupDeps {
  db: SqlDatabase;
  /** The bucket the sites are served from. */
  blobs: BlobStore;
  backup: BlobStore;
  runtime?: Runtime;
}

/** Copies files added since the last run. */
export async function copyBlobs(deps: BackupDeps, limit = 200): Promise<{ copied: number }> {
  const now = (deps.runtime ?? systemRuntime).now();
  const [at = '0', site = '', hash = ''] = (
    (await readCursor(deps.db, 'backup_blobs')) ?? ''
  ).split(' ');
  const { results } = await deps.db
    .prepare(
      // A minute of age, so an upload stamped earlier than its insert is not stepped over.
      `SELECT site_id, hash, created_at FROM blobs
       WHERE (created_at, site_id, hash) > (?1, ?2, ?3) AND created_at < ?4
       ORDER BY created_at, site_id, hash LIMIT ?5`,
    )
    .bind(Number(at) || 0, site, hash, now - 60_000, limit)
    .all<{ site_id: string; hash: string; created_at: number }>();
  let copied = 0;
  for (const r of results) {
    const key = blobKey(r.site_id, r.hash);
    const bytes = await deps.blobs.get(key);
    // Gone already: nothing to keep. A write that fails throws, and the cursor stays.
    if (bytes) {
      await deps.backup.put(key, bytes);
      await deps.db
        .prepare(
          `INSERT INTO backup_blobs (site_id, hash, copied_at) VALUES (?1, ?2, ?3)
           ON CONFLICT (site_id, hash) DO UPDATE SET copied_at = ?3, gone_at = NULL`,
        )
        .bind(r.site_id, r.hash, now)
        .run();
      copied++;
    }
    await writeCursor(deps.db, 'backup_blobs', `${r.created_at} ${r.site_id} ${r.hash}`);
  }
  return { copied };
}

/**
 * Removes from the copy what has been deleted for long enough. Looks at `scan` files per run and
 * removes at most `limit`: D1 allows a run 1000 queries.
 */
export async function expireBackups(
  deps: BackupDeps,
  scan = 5000,
  limit = 200,
): Promise<{ removed: number }> {
  const now = (deps.runtime ?? systemRuntime).now();
  const [site = '', hash = ''] = ((await readCursor(deps.db, 'backup_expire')) ?? '').split(' ');
  // The last file of this step; none when fewer than `scan` are left.
  const end = await deps.db
    .prepare(
      `SELECT site_id, hash FROM backup_blobs WHERE (site_id, hash) > (?1, ?2)
       ORDER BY site_id, hash LIMIT 1 OFFSET ?3`,
    )
    .bind(site, hash, scan - 1)
    .first<{ site_id: string; hash: string }>();
  // Text sorts before any blob value, so X'' stands for "to the end".
  const step = `(site_id, hash) > (?1, ?2) AND (site_id, hash) <= (${end ? '?3, ?4' : `X'', X''`})`;
  const range = end ? [site, hash, end.site_id, end.hash] : [site, hash];
  const live = `EXISTS (SELECT 1 FROM blobs b
    WHERE b.site_id = backup_blobs.site_id AND b.hash = backup_blobs.hash)`;
  const at = `?${range.length + 1}`;
  await deps.db.batch([
    deps.db
      .prepare(
        `UPDATE backup_blobs SET gone_at = NULL WHERE ${step} AND gone_at IS NOT NULL AND ${live}`,
      )
      .bind(...range),
    deps.db
      .prepare(
        `UPDATE backup_blobs SET gone_at = ${at} WHERE ${step} AND gone_at IS NULL AND NOT ${live}`,
      )
      .bind(...range, now),
  ]);
  const { results } = await deps.db
    .prepare(
      `SELECT site_id, hash FROM backup_blobs WHERE ${step} AND gone_at <= ${at}
       ORDER BY site_id, hash LIMIT ?${range.length + 2}`,
    )
    .bind(...range, now - KEEP_GONE_DAYS * DAY, limit)
    .all<{ site_id: string; hash: string }>();
  for (const r of results) {
    await deps.backup.delete(blobKey(r.site_id, r.hash));
    await deps.db
      .prepare(`DELETE FROM backup_blobs WHERE site_id = ? AND hash = ?`)
      .bind(r.site_id, r.hash)
      .run();
  }
  // More to remove here: the next run looks at the same files again.
  if (results.length < limit) {
    await writeCursor(deps.db, 'backup_expire', end ? `${end.site_id} ${end.hash}` : '');
  }
  return { removed: results.length };
}

/** Rows that only matter for minutes, or can be made again: not worth keeping a copy of. */
const SKIP = new Set([
  'schema_migrations',
  'sessions',
  'admin_sessions',
  'auth_tokens',
  'circle_sessions',
  'circle_tokens',
  'auth_attempts',
  'admin_attempts',
  'oauth_codes',
  'analytics_seen',
  'analytics_salts',
  'job_state',
  'job_events',
  'job_cursors',
  'backup_blobs',
  'build_jobs',
  'build_worker',
  'transplant_jobs',
  'usage_daily',
]);
/** Read in this order, so whatever an earlier row points to is still there when its turn comes. */
const FIRST = ['accounts', 'sites', 'drafts', 'draft_files', 'commits', 'commit_files', 'blobs'];

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

function literal(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  if (typeof v !== 'string') return `X'${hex(new Uint8Array(v as ArrayBufferLike))}'`;
  // A NUL would cut the statement short.
  if (v.includes('\0')) return `CAST(X'${hex(new TextEncoder().encode(v))}' AS TEXT)`;
  return `'${v.replaceAll("'", "''")}'`;
}

function pieces(text: string): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + PIECE, text.length);
    // Not between the two halves of an emoji.
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end--;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

interface Reference {
  from: string;
  table: string;
  to: string;
}

/** What each table points to must be loaded before it. Otherwise the given order stays. */
function parentsFirst(tables: string[], references: Map<string, Reference[]>): string[] {
  const out = new Set<string>();
  const entered = new Set<string>();
  const visit = (table: string) => {
    if (entered.has(table) || !references.has(table)) return;
    entered.add(table);
    for (const r of references.get(table)!) visit(r.table);
    out.add(table);
  };
  tables.forEach(visit);
  return [...out];
}

/**
 * One row as SQL: an insert, then one update for each further piece of a long value.
 *
 * The tables are read one after another while people work, so a row can point to a parent made
 * after the parent's table was read. D1 always checks references, and one such row would make
 * it refuse the whole file, so a row is only loaded when its parents are there.
 */
function statements(
  table: string,
  columns: string[],
  keys: string[],
  references: Reference[],
  row: Record<string, unknown>,
): string {
  const long = new Map<string, string[]>();
  for (const c of columns) {
    const v = row[c];
    if (typeof v === 'string' && v.length > PIECE && keys.length) long.set(c, pieces(v));
  }
  const values = columns.map((c) => literal(long.has(c) ? long.get(c)![0] : row[c]));
  const parents = references
    .filter((r) => row[r.from] !== null && row[r.from] !== undefined)
    .map(
      (r) =>
        `EXISTS (SELECT 1 FROM ${quote(r.table)} WHERE ${quote(r.to)} = ${literal(row[r.from])})`,
    );
  const what = parents.length
    ? `SELECT ${values.join(', ')} WHERE ${parents.join(' AND ')}`
    : `VALUES (${values.join(', ')})`;
  let sql = `INSERT OR REPLACE INTO ${quote(table)} (${columns.map(quote).join(', ')}) ${what};\n`;
  const where = keys.map((k) => `${quote(k)} = ${literal(row[k])}`).join(' AND ');
  for (const [column, [, ...rest]] of long) {
    for (const piece of rest) {
      sql += `UPDATE ${quote(table)} SET ${quote(column)} = ${quote(column)} || ${literal(piece)} WHERE ${where};\n`;
    }
  }
  return sql;
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const manifestKey = (day: string) => `db/${day}/manifest.json`;
/** How many parts were ever begun that day: a dump that broke off has no manifest. */
const startedKey = (day: string) => `db/${day}/started.json`;
const partKey = (day: string, n: number) => `db/${day}/${String(n).padStart(3, '0')}.sql.gz`;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function readStarted(backup: BlobStore, day: string): Promise<number | null> {
  const raw = await backup.get(startedKey(day));
  return raw ? (JSON.parse(new TextDecoder().decode(raw)) as { parts: number }).parts : null;
}

const writeStarted = (backup: BlobStore, day: string, parts: number) =>
  backup.put(startedKey(day), new TextEncoder().encode(JSON.stringify({ parts })));

/** Removes dumps of `days` and more ago. Three weeks back are looked at, for days the cron missed. */
async function dropDumps(backup: BlobStore, now: number, days: number): Promise<void> {
  for (let age = days; age < days + 21; age++) {
    const day = dayOf(now - age * DAY);
    const parts = await readStarted(backup, day);
    if (parts === null) continue;
    await backup.delete(manifestKey(day));
    for (let n = 0; n < parts; n++) await backup.delete(partKey(day, n));
    await backup.delete(startedKey(day));
  }
}

/**
 * True when there should be a dump by now and there is none. A run that is cut off (too much
 * work for one cron run) records nothing about itself, so this looks at what was finished.
 */
export async function dumpIsLate(db: SqlDatabase, now: number): Promise<boolean> {
  const since = Number(await readCursor(db, 'backup_dump_done'));
  const first = Number(await readCursor(db, 'backup_dump_first'));
  const from = Math.max(since || 0, first || 0);
  return from > 0 && now - from > DUMP_LATE_MS;
}

/**
 * Writes today's dump (once a day) as db/<day>/000.sql.gz, ... with a manifest written last: a
 * day without a manifest is not complete. Older dumps are removed.
 */
export async function dumpDatabase(
  deps: BackupDeps,
): Promise<{ day: string; rows: number; parts: number } | null> {
  const now = (deps.runtime ?? systemRuntime).now();
  const day = dayOf(now);
  if (await deps.backup.get(manifestKey(day))) return null;
  if (!(await readCursor(deps.db, 'backup_dump_first'))) {
    await writeCursor(deps.db, 'backup_dump_first', String(now));
  }
  await dropDumps(deps.backup, now, KEEP_DUMP_AT_MOST_DAYS);
  let started = (await readStarted(deps.backup, day)) ?? 0;
  if (!started) await writeStarted(deps.backup, day, 0);

  const names = (
    await deps.db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name`,
      )
      .all<{ name: string }>()
  ).results
    .map((t) => t.name)
    .filter((t) => !SKIP.has(t));
  const rank = (t: string) => (FIRST.includes(t) ? FIRST.indexOf(t) : FIRST.length);
  names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const references = new Map<string, Reference[]>();
  for (const table of names) {
    const { results } = await deps.db
      .prepare(`SELECT "from", "table", "to" FROM pragma_foreign_key_list(?)`)
      .bind(table)
      .all<Reference>();
    references.set(table, results);
  }
  const tables = parentsFirst(names, references);

  const parts: string[] = [];
  let buffer = '';
  let rows = 0;
  const flush = async () => {
    if (!buffer) return;
    const key = partKey(day, parts.length);
    if (parts.length >= started) {
      started = parts.length + 1;
      await writeStarted(deps.backup, day, started);
    }
    // Each part is its own transaction when loaded, so each defers the reference checks.
    await deps.backup.put(key, await gzip(`PRAGMA defer_foreign_keys = true;\n${buffer}`));
    parts.push(key);
    buffer = '';
  };

  for (const table of tables) {
    const info = (
      await deps.db
        .prepare(`SELECT name, pk FROM pragma_table_info(?)`)
        .bind(table)
        .all<{ name: string; pk: number }>()
    ).results;
    const columns = info.map((c) => c.name);
    const keys = info
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    const order = (keys.length ? keys : ['rowid']).map(quote).join(', ');
    const marks = (keys.length ? keys : ['rowid']).map(() => '?').join(', ');
    const select = `SELECT ${keys.length ? '' : 'rowid AS rowid, '}${columns.map(quote).join(', ')} FROM ${quote(table)}`;
    let after: unknown[] | null = null;
    for (;;) {
      const { results }: { results: Record<string, unknown>[] } = await deps.db
        .prepare(
          `${select}${after ? ` WHERE (${order}) > (${marks})` : ''} ORDER BY ${order} LIMIT ${PAGE}`,
        )
        .bind(...(after ?? []))
        .all<Record<string, unknown>>();
      for (const r of results) {
        buffer += statements(table, columns, keys, references.get(table)!, r);
        rows++;
        if (buffer.length >= PART_BYTES) await flush();
      }
      const last = results.at(-1);
      if (results.length < PAGE || !last) break;
      after = (keys.length ? keys : ['rowid']).map((k) => last[k]);
    }
  }
  await flush();
  await deps.backup.put(
    manifestKey(day),
    new TextEncoder().encode(JSON.stringify({ day, at: now, rows, parts, tables })),
  );

  await writeCursor(deps.db, 'backup_dump_done', String(now));
  await dropDumps(deps.backup, now, KEEP_DUMP_DAYS);
  return { day, rows, parts: parts.length };
}
