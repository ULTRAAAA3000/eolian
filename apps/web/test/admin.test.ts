import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import {
  LIMITS,
  adminFromRequest,
  handleLogin,
  handleLogout,
  readAdminForm,
  type AdminDeps,
} from '../src/lib/admin/auth';
import { loadAdminConfig, type AdminEnv } from '../src/lib/admin/config';
import {
  base32Encode,
  hashPassword,
  totpAt,
  verifyPassword,
  verifyTotp,
} from '../src/lib/admin/crypto';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';
const NOW = 1_800_000_000_000;
const SECRET = 'x'.repeat(40);
const TOTP = base32Encode(new TextEncoder().encode('12345678901234567890'));

async function world(env: Partial<AdminEnv> = {}, turnstile = true) {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const config = loadAdminConfig({
    ADMIN_USERNAME: 'owner',
    ADMIN_PASSWORD_HASH: await hashPassword('correct horse', 1000),
    ADMIN_SESSION_SECRET: SECRET,
    TURNSTILE_SITE_KEY: 'site',
    TURNSTILE_SECRET_KEY: 'secret',
    ...env,
  })!;
  let ok = turnstile;
  const deps: AdminDeps = {
    core,
    config,
    origin: ORIGIN,
    now: () => NOW,
    fetch: (async () =>
      Response.json({
        success: ok,
        action: 'admin_login',
        hostname: 'eolian.test',
      })) as typeof fetch,
  };
  return { core, deps, setTurnstile: (v: boolean) => (ok = v) };
}

const loginReq = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/admin/login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.7', ...headers },
    body: new URLSearchParams({ 'cf-turnstile-response': 'tok', ...fields }),
  });
const good = { username: 'owner', password: 'correct horse' };
const cookieOf = (r: Response) => r.headers.getSetCookie()[0]?.split(';')[0] ?? '';

describe('config', () => {
  const base: AdminEnv = {
    ADMIN_USERNAME: 'owner',
    ADMIN_PASSWORD_HASH: 'pbkdf2$sha256$100000$AAAAAAAAAAAAAAAA$BBBBBBBBBBBBBBBB',
    ADMIN_SESSION_SECRET: SECRET,
    TURNSTILE_SITE_KEY: 'a',
    TURNSTILE_SECRET_KEY: 'b',
  };
  it('is off unless every secret is valid', () => {
    expect(loadAdminConfig(base)).not.toBeNull();
    for (const k of Object.keys(base) as (keyof AdminEnv)[]) {
      expect(loadAdminConfig({ ...base, [k]: '' })).toBeNull();
    }
    expect(loadAdminConfig({ ...base, ADMIN_SESSION_SECRET: 'short' })).toBeNull();
    expect(loadAdminConfig({ ...base, ADMIN_PASSWORD_HASH: 'plaintext' })).toBeNull();
    // unreadable TOTP secret must not downgrade to password-only
    expect(loadAdminConfig({ ...base, ADMIN_TOTP_SECRET: '!!!' })).toBeNull();
  });
});

describe('crypto', () => {
  it('verifies passwords', async () => {
    const h = await hashPassword('pw', 1000);
    expect(await verifyPassword('pw', h)).toBe(true);
    expect(await verifyPassword('pw2', h)).toBe(false);
    expect(await verifyPassword('pw', 'garbage')).toBe(false);
  });
  it('matches the RFC 6238 vector and tolerates one step of drift', async () => {
    expect(await totpAt(TOTP, 1)).toBe('287082'); // T=59s
    expect(await verifyTotp(TOTP, '287082', 59_000)).toBe(1);
    expect(await verifyTotp(TOTP, '287082', 59_000 + 30_000)).toBe(1);
    expect(await verifyTotp(TOTP, '287082', 59_000 + 90_000)).toBeNull();
    expect(await verifyTotp(TOTP, '12345', 59_000)).toBeNull();
  });
});

describe('sign-in', () => {
  it('signs in and sets a hardened cookie', async () => {
    const { deps, core } = await world();
    const res = await handleLogin(loginReq(good), deps);
    expect(res.headers.get('location')).toBe('/admin');
    const setCookie = res.headers.getSetCookie()[0]!;
    expect(setCookie).toMatch(/^__Host-eol_admin=adm_/);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/Secure/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    expect(setCookie).toMatch(/Path=\//);
    const ctx = await adminFromRequest(
      new Request(`${ORIGIN}/admin`, { headers: { cookie: cookieOf(res) } }),
      deps,
    );
    expect(ctx).not.toBeNull();
    expect((await core.admin.listAudit())[0]!.action).toBe('login.ok');
  });

  it('gives one generic error for a wrong username or password', async () => {
    const { deps, core } = await world();
    const a = await handleLogin(loginReq({ ...good, username: 'nobody' }), deps);
    const b = await handleLogin(loginReq({ ...good, password: 'nope' }), deps);
    expect(a.headers.get('location')).toBe('/admin/login?e=invalid');
    expect(b.headers.get('location')).toBe('/admin/login?e=invalid');
    expect(a.headers.getSetCookie()).toHaveLength(0);
    expect((await core.admin.listAudit())[0]!.action).toBe('login.failed');
  });

  it('rejects a failed bot check, even with the right password', async () => {
    const { deps, setTurnstile } = await world();
    setTurnstile(false);
    const res = await handleLogin(loginReq(good), deps);
    expect(res.headers.get('location')).toBe('/admin/login?e=bot');
    expect(res.headers.getSetCookie()).toHaveLength(0);
    const none = await handleLogin(loginReq({ ...good, 'cf-turnstile-response': '' }), deps);
    expect(none.headers.get('location')).toBe('/admin/login?e=bot');
  });

  it('rejects a foreign origin and GET', async () => {
    const { deps } = await world();
    const res = await handleLogin(loginReq(good, { origin: 'https://evil.test' }), deps);
    expect(res.headers.get('location')).toBe('/admin/login?e=origin');
    const get = await handleLogin(new Request(`${ORIGIN}/admin/login`), deps);
    expect(get.headers.getSetCookie()).toHaveLength(0);
  });

  it('locks an IP after repeated failures, even for the right password', async () => {
    const { deps } = await world();
    for (let i = 0; i < LIMITS.perIp.max; i++) {
      await handleLogin(loginReq({ ...good, password: 'bad' + i }), deps);
    }
    const res = await handleLogin(loginReq(good), deps);
    expect(res.headers.get('location')).toBe('/admin/login?e=locked');
    // another address is not affected
    const other = await handleLogin(loginReq(good, { 'cf-connecting-ip': '198.51.100.9' }), deps);
    expect(other.headers.get('location')).toBe('/admin');
  });

  it('requires a TOTP code and accepts each code once', async () => {
    const { deps } = await world({ ADMIN_TOTP_SECRET: TOTP });
    const code = await totpAt(TOTP, Math.floor(NOW / 30_000));
    expect((await handleLogin(loginReq(good), deps)).headers.get('location')).toBe(
      '/admin/login?e=invalid',
    );
    expect(
      (await handleLogin(loginReq({ ...good, code: '000000' }), deps)).headers.get('location'),
    ).toBe('/admin/login?e=invalid');
    expect((await handleLogin(loginReq({ ...good, code }), deps)).headers.get('location')).toBe(
      '/admin',
    );
    expect((await handleLogin(loginReq({ ...good, code }), deps)).headers.get('location')).toBe(
      '/admin/login?e=invalid',
    );
  });
});

describe('session, CSRF and sign-out', () => {
  async function signedIn() {
    const w = await world();
    const res = await handleLogin(loginReq(good), w.deps);
    const cookie = cookieOf(res);
    const ctx = (await adminFromRequest(
      new Request(`${ORIGIN}/admin`, { headers: { cookie } }),
      w.deps,
    ))!;
    return { ...w, cookie, ctx };
  }
  const post = (cookie: string, fields: Record<string, string>, origin = ORIGIN) =>
    new Request(`${ORIGIN}/admin/logout`, {
      method: 'POST',
      headers: { cookie, origin },
      body: new URLSearchParams(fields),
    });

  it('no cookie, no session; a customer session cookie is not an admin session', async () => {
    const { deps } = await world();
    expect(await adminFromRequest(new Request(`${ORIGIN}/admin`), deps)).toBeNull();
    expect(
      await adminFromRequest(
        new Request(`${ORIGIN}/admin`, { headers: { cookie: '__Host-eol_admin=ses_abc' } }),
        deps,
      ),
    ).toBeNull();
  });

  it('refuses writes without the CSRF token or from another origin', async () => {
    const { deps, ctx, cookie } = await signedIn();
    expect(await readAdminForm(post(cookie, {}), deps, ctx)).toBeNull();
    expect(await readAdminForm(post(cookie, { _csrf: 'nope' }), deps, ctx)).toBeNull();
    expect(
      await readAdminForm(post(cookie, { _csrf: ctx.csrf }, 'https://evil.test'), deps, ctx),
    ).toBeNull();
    expect(await readAdminForm(post(cookie, { _csrf: ctx.csrf }), deps, ctx)).not.toBeNull();
  });

  it('signs out, and "all" ends every session', async () => {
    const { deps, ctx, cookie, core } = await signedIn();
    const other = cookieOf(
      await handleLogin(loginReq(good, { 'cf-connecting-ip': '1.1.1.1' }), deps),
    );
    const forbidden = await handleLogout(post(cookie, {}), deps, ctx);
    expect(forbidden.status).toBe(403);
    const res = await handleLogout(post(cookie, { _csrf: ctx.csrf }), deps, ctx);
    expect(res.headers.get('location')).toBe('/admin/login');
    expect(res.headers.getSetCookie()[0]).toMatch(/Max-Age=0/);
    const req = (c: string) => new Request(`${ORIGIN}/admin`, { headers: { cookie: c } });
    expect(await adminFromRequest(req(cookie), deps)).toBeNull();
    const ctx2 = (await adminFromRequest(req(other), deps))!;
    expect(ctx2).not.toBeNull();
    await handleLogout(post(other, { _csrf: ctx2.csrf, all: '1' }), deps, ctx2);
    expect(await adminFromRequest(req(other), deps)).toBeNull();
    expect((await core.admin.listAudit({ action: 'session.revoke_all' })).length).toBe(1);
  });
});

describe('security: owner cannot be locked out by unauthenticated traffic', () => {
  it('failed bot checks from many addresses do not trip the global lock', async () => {
    const { deps, setTurnstile } = await world();
    setTurnstile(false);
    for (let i = 0; i < LIMITS.global.max + 5; i++) {
      const res = await handleLogin(
        loginReq(good, { 'cf-connecting-ip': `198.51.100.${(i % 250) + 1}-${i}` }),
        deps,
      );
      expect(res.headers.get('location')).toBe('/admin/login?e=bot');
    }
    setTurnstile(true);
    const owner = await handleLogin(loginReq(good), deps);
    expect(owner.headers.get('location')).toBe('/admin');
  });
});
