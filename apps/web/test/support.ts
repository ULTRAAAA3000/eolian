import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase, SqlStatement } from '@eolian/core';

/** A D1-shaped adapter over node:sqlite so the real SQL runs in tests. batch = transaction. */
export function sqliteD1(): SqlDatabase {
  const sqlite = new DatabaseSync(':memory:');
  const stmt = (sql: string, params: unknown[] = []): SqlStatement => ({
    bind: (...v) => stmt(sql, v),
    first: async <T>() => (sqlite.prepare(sql).get(...(params as never[])) as T) ?? null,
    // Counted as D1 counts: rows changed by triggers are in `changes` too.
    run: async () => {
      const total = () => Number(sqlite.prepare('SELECT total_changes() AS n').get()!.n);
      const before = total();
      sqlite.prepare(sql).run(...(params as never[]));
      return { meta: { changes: total() - before } };
    },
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
