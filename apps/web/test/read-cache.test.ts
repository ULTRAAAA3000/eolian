import { describe, expect, it } from 'vitest';
import type { SqlDatabase, SqlStatement } from '@eolian/core';
import { cachedDb, withReadCache } from '../src/lib/cms/read-cache';

function counting() {
  const trips: string[] = [];
  const statement = (sql: string): SqlStatement => ({
    bind: () => statement(sql),
    first: async <T>() => (trips.push(sql), {} as T),
    all: async <T>() => (trips.push(sql), { results: [] as T[] }),
    run: async () => (trips.push(sql), {}),
  });
  const db: SqlDatabase = { prepare: statement, batch: async () => [] };
  return { db: cachedDb(db), trips };
}

const read = (db: SqlDatabase, id: unknown = 'a') =>
  db.prepare('SELECT * FROM sites WHERE id = ?').bind(id).first();

describe('read cache', () => {
  it('answers a repeated look-up once, also when both are asked at the same time', async () => {
    const { db, trips } = counting();
    await withReadCache(async () => {
      await Promise.all([read(db), read(db)]);
      await read(db);
      await read(db, 'b');
    });
    expect(trips).toHaveLength(2);
  });

  it('forgets after a write, and keeps nothing between pages or outside one', async () => {
    const { db, trips } = counting();
    await withReadCache(async () => {
      await read(db);
      await db.prepare('UPDATE sites SET name = ?').bind('x').run();
      await read(db);
    });
    await withReadCache(() => read(db));
    await read(db);
    await read(db);
    expect(trips.filter((t) => t.startsWith('SELECT'))).toHaveLength(5);
  });

  it('never shares look-ups by bytes', async () => {
    const { db, trips } = counting();
    await withReadCache(async () => {
      await read(db, new Uint8Array([1]));
      await read(db, new Uint8Array([2]));
    });
    expect(trips).toHaveLength(2);
  });
});
