import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../src/schema';

describe('migrations', () => {
  // applyMigrations tracks ids, so a repeated one is silently skipped on a live database.
  it('have unique ids, also when branches are merged at the same time', () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
