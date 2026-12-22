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

/** Removes from the copy what has been deleted for long enough. Looks at `scan` files per run. */
export async function expireBackups(deps: BackupDeps, scan = 1000): Promise<{ removed: number }> {
  const now = (deps.runtime ?? systemRuntime).now();
  const [site = '', hash = ''] = ((await readCursor(deps.db, 'backup_expire')) ?? '').split(' ');
  const { results } = await deps.db
    .prepare(
      `SELECT k.site_id, k.hash, k.gone_at,
         EXISTS (SELECT 1 FROM blobs b WHERE b.site_id = k.site_id AND b.hash = k.hash) AS live
       FROM backup_blobs k WHERE (k.site_id, k.hash) > (?1, ?2)
       ORDER BY k.site_id, k.hash LIMIT ?3`,
    )
    .bind(site, hash, scan)
    .all<{ site_id: string; hash: string; gone_at: number | null; live: number }>();
  let removed = 0;
  for (const r of results) {
    const where = `WHERE site_id = ? AND hash = ?`;
    if (r.live) {
      if (r.gone_at !== null) {
        await deps.db
          .prepare(`UPDATE backup_blobs SET gone_at = NULL ${where}`)
          .bind(r.site_id, r.hash)
          .run();
      }
    } else if (r.gone_at === null) {
      await deps.db
        .prepare(`UPDATE backup_blobs SET gone_at = ? ${where}`)
        .bind(now, r.site_id, r.hash)
        .run();
    } else if (now - r.gone_at >= KEEP_GONE_DAYS * DAY) {
      await deps.backup.delete(blobKey(r.site_id, r.hash));
      await deps.db.prepare(`DELETE FROM backup_blobs ${where}`).bind(r.site_id, r.hash).run();
      removed++;
    }
  }
  const last = results.at(-1);
  await writeCursor(
    deps.db,
    'backup_expire',
    results.length < scan || !last ? '' : `${last.site_id} ${last.hash}`,
  );
  return { removed };
}

/** Rows that only matter for minutes, or can be made again: not worth keeping a copy of. */
const SKIP = new Set([
  'schema_migrations',
  'sessions',
  'admin_sessions',
  'auth_tokens',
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

/** One row as SQL: an insert, then one update for each further piece of a long value. */
function statements(
  table: string,
  columns: string[],
  keys: string[],
  row: Record<string, unknown>,
): string {
  const long = new Map<string, string[]>();
  for (const c of columns) {
    const v = row[c];
    if (typeof v === 'string' && v.length > PIECE && keys.length) long.set(c, pieces(v));
  }
  const values = columns.map((c) => literal(long.has(c) ? long.get(c)![0] : row[c]));
  let sql = `INSERT OR REPLACE INTO ${quote(table)} (${columns.map(quote).join(', ')}) VALUES (${values.join(', ')});\n`;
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
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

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

  const tables = (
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
  tables.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

  const parts: string[] = [];
  let buffer = '';
  let rows = 0;
  const flush = async () => {
    if (!buffer) return;
    const key = `db/${day}/${String(parts.length).padStart(3, '0')}.sql.gz`;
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
        buffer += statements(table, columns, keys, r);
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

  // Old dumps. A few weeks back are looked at, so days the cron missed are covered too.
  for (let age = KEEP_DUMP_DAYS; age < KEEP_DUMP_DAYS + 21; age++) {
    const old = manifestKey(dayOf(now - age * DAY));
    const raw = await deps.backup.get(old);
    if (!raw) continue;
    for (const key of (JSON.parse(new TextDecoder().decode(raw)) as { parts: string[] }).parts)
      await deps.backup.delete(key);
    await deps.backup.delete(old);
  }
  return { day, rows, parts: parts.length };
}
