/**
 * Reads asked for more than once while one page is built are answered once. A dashboard screen
 * is put together by many small functions that each look up the same site, draft and file, and
 * every look-up is a round trip to the database.
 *
 * Only inside `withReadCache` (dashboard GETs, see middleware.ts). Any write forgets what was
 * read, so nothing stale is ever handed out.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { BlobStore, SqlDatabase, SqlStatement } from '@eolian/core';

const store = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

export const withReadCache = <T>(fn: () => T): T => store.run(new Map(), fn);

export function once<T>(key: string, read: () => Promise<T>): Promise<T> {
  const cache = store.getStore();
  if (!cache) return read();
  let hit = cache.get(key) as Promise<T> | undefined;
  if (!hit) {
    hit = read();
    cache.set(key, hit);
    // A failed read is asked again next time.
    hit.catch(() => cache.delete(key));
  }
  return hit;
}

async function write<T>(run: () => Promise<T>): Promise<T> {
  store.getStore()?.clear();
  try {
    return await run();
  } finally {
    store.getStore()?.clear();
  }
}

const wrappers = new WeakMap<SqlDatabase, SqlDatabase>();

/** The same wrapper for the same database: core remembers some figures per database object. */
export function cachedDb(db: SqlDatabase): SqlDatabase {
  let out = wrappers.get(db);
  if (!out) wrappers.set(db, (out = wrap(db)));
  return out;
}

function wrap(db: SqlDatabase): SqlDatabase {
  const raw = new WeakMap<SqlStatement, SqlStatement>();
  // `key` is null when the values cannot be told apart as text (bytes), so nothing is shared.
  const wrap = (st: SqlStatement, sql: string, key: string | null): SqlStatement => {
    const reads = /^\s*select\b/i.test(sql);
    const run = <T>(how: string, go: () => Promise<T>) =>
      !reads ? write(go) : key === null ? go() : once(`${how} ${key}`, go);
    const wrapped: SqlStatement = {
      bind: (...values) =>
        wrap(
          st.bind(...values),
          sql,
          values.some((v) => typeof v === 'object' && v !== null)
            ? null
            : sql + JSON.stringify(values),
        ),
      first: <T>() => run('first', () => st.first<T>()),
      all: <T>() => run('all', () => st.all<T>()),
      run: () => write(() => st.run()),
    };
    raw.set(wrapped, st);
    return wrapped;
  };
  return {
    prepare: (sql) => wrap(db.prepare(sql), sql, sql),
    batch: (statements) => write(() => db.batch(statements.map((s) => raw.get(s) ?? s))),
  };
}

export function cachedBlobs(blobs: BlobStore): BlobStore {
  return {
    get: (key) => once(`blob ${key}`, () => blobs.get(key)),
    put: (key, bytes) => write(() => blobs.put(key, bytes)),
    delete: (key) => write(() => blobs.delete(key)),
  };
}
