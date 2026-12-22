import { DatabaseSync } from 'node:sqlite';
import { MemoryBlobStore } from '../src/adapters';
import { DEFAULT_LIMITS } from '../src/checks';
import { createCore } from '../src/core';
import type { AccountLimits } from '../src/limits';
import { applyMigrations } from '../src/schema';
import type { SqlDatabase, SqlStatement } from '../src/ports';
import type { ToolContext } from '../src/tools';

/** A D1-shaped adapter over node:sqlite so the real SQL runs in tests. batch = transaction. */
export function sqliteD1(): SqlDatabase {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const total = () =>
    Number((sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n);
  const stmt = (sql: string, params: unknown[] = []): SqlStatement => ({
    bind: (...values) => stmt(sql, values),
    first: async <T>() => (sqlite.prepare(sql).get(...(params as never[])) as T) ?? null,
    run: async () => {
      // Like D1, which counts what triggers changed too. The count of run() leaves them out.
      const before = total();
      sqlite.prepare(sql).run(...(params as never[]));
      return { meta: { changes: total() - before } };
    },
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...(params as never[])) as T[] }),
  });
  return {
    prepare: (sql) => stmt(sql),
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

export async function setup(accountLimits: Partial<AccountLimits> = {}) {
  const db = sqliteD1();
  await applyMigrations(db);
  const blobs = new MemoryBlobStore();
  let t = 1_800_000_000_000;
  let n = 0;
  const core = createCore(
    {
      db,
      blobs,
      runtime: {
        now: () => (t += 1000),
        id: (p) => `${p}_${(++n).toString(16).padStart(10, '0')}`,
      },
    },
    DEFAULT_LIMITS,
    accountLimits,
  );
  return { db, blobs, core };
}

export const enc = (s: string) => new TextEncoder().encode(s);
export const dec = (b: Uint8Array) => new TextDecoder().decode(b);

export const PAGE = (title = 'Home', extra = '') =>
  `<!doctype html><html><head><title>${title}</title><meta name="description" content="d"></head><body>${extra}</body></html>`;

export function toolCtx(core: ReturnType<typeof createCore>, siteId?: string): ToolContext {
  return {
    core,
    resolveSite: async (ref) => {
      try {
        return await core.getSite(ref ?? siteId ?? '');
      } catch {
        return { error: 'Unknown site.' };
      }
    },
    urls: {
      live: (s) => `https://${s.slug}.example.site/`,
      preview: async (s) => `https://preview.example.site/${s.slug}/`,
    },
  };
}
