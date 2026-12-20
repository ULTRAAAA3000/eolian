import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase, SqlStatement } from '@eolian/core';

/** A D1-shaped adapter over node:sqlite so the real SQL runs in tests. batch = transaction. */
export function sqliteD1(): SqlDatabase {
  const sqlite = new DatabaseSync(':memory:');
  const stmt = (sql: string, params: unknown[] = []): SqlStatement => ({
    bind: (...v) => stmt(sql, v),
    first: async <T>() => (sqlite.prepare(sql).get(...(params as never[])) as T) ?? null,
    run: async () => ({
      meta: { changes: Number(sqlite.prepare(sql).run(...(params as never[])).changes) },
    }),
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...(params as never[])) as T[] }),
  });
  return {
    prepare: (s) => stmt(s),
    async batch(list) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of list) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
