import { describe, expect, it } from 'vitest';
import { hashPassword, normalizeEmail, validatePassword, verifyPassword } from '../src';
import { setup } from './helpers';

const PW = 'correct horse battery';

async function signedUp(s: Awaited<ReturnType<typeof setup>>, email = 'ann@example.com') {
  const r = await s.core.beginSignup({ email, password: PW, ip: '1.1.1.1' });
  if (r.status !== 'sent') throw new Error('expected sent');
  return { ...r, account: await s.core.completeSignup(r.token) };
}

describe('password hashing and rules', () => {
  it('verifies the right password only, with salted hashes', async () => {
    const a = await hashPassword(PW);
    const b = await hashPassword(PW);
    expect(a).not.toBe(b);
    expect(await verifyPassword(PW, a)).toBe(true);
    expect(await verifyPassword(`${PW}!`, a)).toBe(false);
    expect(await verifyPassword(PW, 'garbage')).toBe(false);
  });

  it('enforces the password policy and email shape', () => {
    expect(validatePassword('short')).toMatch(/at least/);
    expect(validatePassword('a'.repeat(129))).toMatch(/at most/);
    expect(validatePassword('aaaaaaaaaaaa')).toMatch(/easy to guess/);
    expect(validatePassword('Password123')).toMatch(/easy to guess/);
    expect(validatePassword('ann@example.com', 'ann@example.com')).toMatch(/email/);
    expect(validatePassword(PW, 'a@b.co')).toBeNull();
    expect(normalizeEmail(' Ann@Example.COM ')).toBe('ann@example.com');
    for (const bad of ['', 'a@b', 'a b@c.de', 'a@@b.de', 5]) expect(normalizeEmail(bad)).toBeNull();
  });
});

describe('sign-up, sign-in, reset', () => {
  it('creates no account until the emailed link is used, and the link works once', async () => {
    const s = await setup();
    const r = await s.core.beginSignup({ email: 'Ann@Example.com', password: PW });
    expect(r.status).toBe('sent');
    expect(await s.db.prepare(`SELECT COUNT(*) AS n FROM accounts`).first()).toEqual({ n: 0 });
    // The password hash, not the password, is what waits in the token row.
    const row = await s.db.prepare(`SELECT payload FROM auth_tokens`).first<{ payload: string }>();
    expect(row!.payload.startsWith('pbkdf2-sha256$')).toBe(true);
    if (r.status !== 'sent') return;
    const acc = await s.core.completeSignup(r.token);
    expect(acc.email).toBe('ann@example.com');
    await expect(s.core.completeSignup(r.token)).rejects.toMatchObject({ code: 'invalid' });
    expect((await s.core.loginWithPassword({ email: 'ANN@example.com', password: PW })).id).toBe(
      acc.id,
    );
  });

  it('answers "exists" for a taken email without creating anything', async () => {
    const s = await setup();
    await signedUp(s);
    expect((await s.core.beginSignup({ email: 'ann@example.com', password: PW })).status).toBe(
      'exists',
    );
    const g = await s.core.upsertAccount({ googleSub: 'g1', email: 'gus@example.com' });
    expect(g.email).toBe('gus@example.com');
    expect((await s.core.beginSignup({ email: 'gus@example.com', password: PW })).status).toBe(
      'exists',
    );
  });

  it('rejects wrong passwords and unknown emails alike, and locks after repeated failures', async () => {
    const s = await setup();
    await signedUp(s);
    const err = async (email: string, password: string) =>
      s.core.loginWithPassword({ email, password, ip: '9.9.9.9' }).catch((e) => e);
    expect((await err('ann@example.com', 'nope nope nope')).message).toBe(
      'Wrong email or password.',
    );
    expect((await err('nobody@example.com', 'nope nope nope')).message).toBe(
      'Wrong email or password.',
    );
    for (let i = 0; i < 9; i++) await err('ann@example.com', 'nope nope nope');
    // 10 failures on the account: even the right password is refused for a while.
    expect(await err('ann@example.com', PW)).toMatchObject({ code: 'limit' });
  });

  it('limits sign-up and reset emails per address', async () => {
    const s = await setup();
    for (let i = 0; i < 3; i++) await s.core.beginReset({ email: 'x@example.com' });
    await expect(s.core.beginReset({ email: 'x@example.com' })).rejects.toMatchObject({
      code: 'limit',
    });
  });

  it('resets a password with a one-use link, signs everyone out and ignores unknown emails', async () => {
    const s = await setup();
    const { account } = await signedUp(s);
    const old = await s.core.createSession(account.id);
    expect(await s.core.beginReset({ email: 'ghost@example.com' })).toBeNull();
    const r = (await s.core.beginReset({ email: 'ann@example.com' }))!;
    expect(await s.core.resetTokenValid(r.token)).toBe(true);
    await expect(s.core.completeReset(r.token, 'short')).rejects.toMatchObject({ code: 'invalid' });
    expect(await s.core.resetTokenValid(r.token)).toBe(true); // a weak password does not burn the link
    await s.core.completeReset(r.token, 'a brand new passphrase');
    expect(await s.core.resetTokenValid(r.token)).toBe(false);
    await expect(s.core.completeReset(r.token, 'another good passphrase')).rejects.toMatchObject({
      code: 'invalid',
    });
    expect(await s.core.accountForSession(old.token)).toBeNull();
    await expect(
      s.core.loginWithPassword({ email: 'ann@example.com', password: PW }),
    ).rejects.toBeTruthy();
    expect(
      (
        await s.core.loginWithPassword({
          email: 'ann@example.com',
          password: 'a brand new passphrase',
        })
      ).id,
    ).toBe(account.id);
  });

  it('lets a Google-only account set a password through reset, and merges Google into a password account', async () => {
    const s = await setup();
    const g = await s.core.upsertAccount({
      googleSub: 'g-1',
      email: 'gus@example.com',
      name: 'Gus',
    });
    const r = (await s.core.beginReset({ email: 'gus@example.com' }))!;
    await s.core.completeReset(r.token, 'gus has a passphrase');
    expect(
      (
        await s.core.loginWithPassword({
          email: 'gus@example.com',
          password: 'gus has a passphrase',
        })
      ).id,
    ).toBe(g.id);

    const { account } = await signedUp(s, 'pat@example.com');
    const viaGoogle = await s.core.upsertAccount({
      googleSub: 'g-2',
      email: 'pat@example.com',
      name: 'Pat',
    });
    expect(viaGoogle.id).toBe(account.id);
    expect(await s.db.prepare(`SELECT COUNT(*) AS n FROM accounts`).first()).toEqual({ n: 2 });
    expect((await s.core.loginWithPassword({ email: 'pat@example.com', password: PW })).id).toBe(
      account.id,
    );
  });

  it('changes a password after checking the current one, keeping only the current session', async () => {
    const s = await setup();
    const { account } = await signedUp(s);
    const keep = await s.core.createSession(account.id);
    const other = await s.core.createSession(account.id);
    await expect(
      s.core.changePassword({
        accountId: account.id,
        current: 'wrong wrong wrong',
        next: 'new passphrase here',
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await s.core.changePassword({
      accountId: account.id,
      current: PW,
      next: 'new passphrase here',
      keepSessionToken: keep.token,
    });
    expect(await s.core.accountForSession(keep.token)).not.toBeNull();
    expect(await s.core.accountForSession(other.token)).toBeNull();
    expect(await s.core.hasPassword(account.id)).toBe(true);
  });

  it('erases credentials and tokens with the account', async () => {
    const s = await setup();
    const { account } = await signedUp(s);
    await s.core.beginReset({ email: 'ann@example.com' });
    await s.core.deleteAccount(account.id);
    for (const t of ['accounts', 'password_credentials', 'auth_tokens'])
      expect(await s.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).toEqual({ n: 0 });
  });
});
