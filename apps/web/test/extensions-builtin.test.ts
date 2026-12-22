import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { describe, expect, it } from 'vitest';
import { installBuiltin, isInstalled, uninstallBuiltin } from '../src/lib/extensions/builtin';
import { sqliteD1 } from './support';

describe('built-in extensions', () => {
  it('are not there until the account installs them, and go away again', async () => {
    const db = sqliteD1();
    await applyMigrations(db);
    const core = createCore({ db, blobs: new MemoryBlobStore() });
    const account = await core.upsertAccount({ googleSub: 'g1', email: 'a@x.com' });
    expect(await isInstalled(core, account.id, 'touch')).toBe(false);
    await installBuiltin(core, account.id, 'touch');
    expect(await isInstalled(core, account.id, 'touch')).toBe(true);
    await uninstallBuiltin(core, account.id, 'touch');
    expect(await isInstalled(core, account.id, 'touch')).toBe(false);
  });
});
