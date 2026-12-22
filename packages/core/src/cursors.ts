import type { SqlDatabase } from './ports';

/** Where a background job stopped, or when something was last done. One short value per name. */
export async function readCursor(db: SqlDatabase, name: string): Promise<string | null> {
  const r = await db
    .prepare(`SELECT value FROM job_cursors WHERE name = ?`)
    .bind(name)
    .first<{ value: string }>();
  return r?.value ?? null;
}

export async function writeCursor(db: SqlDatabase, name: string, value: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO job_cursors (name, value) VALUES (?1, ?2)
       ON CONFLICT (name) DO UPDATE SET value = ?2`,
    )
    .bind(name, value)
    .run();
}
