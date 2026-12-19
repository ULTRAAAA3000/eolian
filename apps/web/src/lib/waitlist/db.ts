import { SCHEMA_STATEMENTS } from './schema';

/** The subset of the D1 API this feature uses (also what the tests implement). */
export interface D1Like {
  prepare(sql: string): D1StatementLike;
  batch(statements: D1StatementLike[]): Promise<unknown[]>;
}
export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

const ready = new WeakSet<object>();

/** Idempotent. Cheap after the first call per isolate. */
export async function ensureSchema(db: D1Like): Promise<void> {
  if (ready.has(db)) return;
  await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
  ready.add(db);
}
