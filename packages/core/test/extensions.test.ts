import { describe, expect, it } from 'vitest';
import { setup } from './helpers';

describe('extension connections', () => {
  it('stores one sealed secret per account and extension, and replaces it on reconnect', async () => {
    const { core } = await setup();
    const a = await core.upsertAccount({ googleSub: 'g-a', email: 'a@x.com' });
    const b = await core.upsertAccount({ googleSub: 'g-b', email: 'b@x.com' });
    await core.setExtensionConnection(a.id, 'vane', { sealed: 'v1.aaa', meta: { handle: 'one' } });
    await core.setExtensionConnection(b.id, 'vane', { sealed: 'v1.bbb' });
    await core.setExtensionConnection(a.id, 'vane', { sealed: 'v1.ccc', meta: { handle: 'two' } });

    const got = await core.getExtensionConnection(a.id, 'vane');
    expect(got?.sealed).toBe('v1.ccc');
    expect(got?.meta).toEqual({ handle: 'two' });
    expect((await core.getExtensionConnection(b.id, 'vane'))?.sealed).toBe('v1.bbb');
    expect(await core.getExtensionConnection(a.id, 'gladnod')).toBeNull();

    // The list never carries the secret.
    const list = await core.listExtensionConnections(a.id);
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain('ccc');
  });

  it('removes a connection, and rejects bad ids and oversized values', async () => {
    const { core } = await setup();
    const a = await core.upsertAccount({ googleSub: 'g-a', email: 'a@x.com' });
    await core.setExtensionConnection(a.id, 'vane', { sealed: 'x' });
    expect(await core.removeExtensionConnection(a.id, 'vane')).toBe(true);
    expect(await core.removeExtensionConnection(a.id, 'vane')).toBe(false);
    await expect(core.setExtensionConnection(a.id, 'Bad Id', { sealed: 'x' })).rejects.toThrow();
    await expect(
      core.setExtensionConnection(a.id, 'vane', { sealed: 'x'.repeat(9000) }),
    ).rejects.toThrow();
  });

  it('is erased with the account', async () => {
    const { core, db } = await setup();
    const a = await core.upsertAccount({ googleSub: 'g-a', email: 'a@x.com' });
    await core.setExtensionConnection(a.id, 'vane', { sealed: 'x' });
    await core.deleteAccount(a.id);
    const n = await db
      .prepare(`SELECT COUNT(*) AS n FROM extension_connections`)
      .first<{ n: number }>();
    expect(n!.n).toBe(0);
  });
});
