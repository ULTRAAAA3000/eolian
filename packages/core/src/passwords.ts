import { CoreError } from './errors';
import { sha256Hex } from './hash';
import type { Runtime, SqlDatabase } from './ports';
import { randomSecret, type Account } from './accounts';

/**
 * Email + password accounts. Design rules:
 *  - PBKDF2-SHA256 through WebCrypto, 100,000 iterations (the most Workers allow), random salt.
 *  - An account only exists once its email is verified: sign-up parks the password hash in a
 *    one-use token and the account is created when the link is used. Nobody can squat an email.
 *  - Every account email is therefore verified (Google or link), so signing in with Google
 *    to the same email attaches to the same account.
 *  - Reset/verify tokens are random, stored as SHA-256, single use, short lived.
 *  - Failures and requests are counted per hashed email and per hashed IP; nothing raw is kept.
 */

export const PBKDF2_ITERATIONS = 100_000;
const MIN_LENGTH = 10;
const MAX_LENGTH = 128;
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const LIMITS = {
  loginPerAccount: 10,
  loginPerIp: 20,
  mailPerEmail: 3,
  mailPerIp: 10,
  changePerAccount: 10,
} as const;

const COMMON = new Set(
  [
    'password123',
    '1234567890',
    '12345678910',
    'qwertyuiop',
    'password1234',
    'iloveyou123',
    'letmein1234',
    'welcome1234',
    'admin123456',
    '0123456789',
    'qwerty12345',
    'passw0rd123',
  ].map((s) => s.toLowerCase()),
);

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hashOf = (v: string) => sha256Hex(enc.encode(v));

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, iter, salt, hash] = stored.split('$');
  const iterations = Number(iter);
  if (alg !== 'pbkdf2-sha256' || !salt || !hash || !Number.isInteger(iterations) || iterations < 1)
    return false;
  const got = await derive(password, unb64(salt), Math.min(iterations, PBKDF2_ITERATIONS));
  const want = unb64(hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i]! ^ want[i]!;
  return diff === 0;
}

/** Returns a message the user can act on, or null when the password is acceptable. */
export function validatePassword(password: unknown, email = ''): string | null {
  if (typeof password !== 'string') return 'Enter a password.';
  if (password.length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (password.length > MAX_LENGTH) return `Use at most ${MAX_LENGTH} characters.`;
  const low = password.toLowerCase();
  if (COMMON.has(low) || /^(.)\1+$/.test(password))
    return 'That password is too easy to guess. Pick something longer or less common.';
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (low === email.toLowerCase() || (local.length >= 4 && low === local))
    return 'The password must not be your email address.';
  return null;
}

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const e = input.trim().toLowerCase();
  return e.length <= 254 && /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(e) ? e : null;
}

const DUMMY_HASH =
  'pbkdf2-sha256$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

export function createPasswords(
  db: SqlDatabase,
  rt: Runtime,
  accounts: {
    deleteSessionsOf: (accountId: string, exceptToken?: string) => Promise<void>;
  },
) {
  // ---- counters ----------------------------------------------------------------------------
  async function count(bucket: string, windowMs: number): Promise<number> {
    const r = await db
      .prepare(`SELECT COUNT(*) AS n FROM auth_attempts WHERE bucket = ? AND at > ?`)
      .bind(bucket, rt.now() - windowMs)
      .first<{ n: number }>();
    return r?.n ?? 0;
  }
  async function hit(bucket: string): Promise<void> {
    await db
      .prepare(`INSERT INTO auth_attempts (bucket, at) VALUES (?, ?)`)
      .bind(bucket, rt.now())
      .run();
  }
  const ipKey = async (ip: string | null | undefined) => hashOf(`ip:${ip || 'unknown'}`);
  const tooMany = () =>
    new CoreError('limit', 'Too many attempts. Please wait a while and try again.');

  async function mintToken(input: {
    kind: 'signup' | 'reset';
    email: string;
    accountId?: string;
    payload?: string;
    ttl: number;
  }): Promise<string> {
    const token = randomSecret(input.kind === 'signup' ? 'ver_' : 'rst_');
    const now = rt.now();
    await db
      .prepare(
        `INSERT INTO auth_tokens (token_hash, kind, email, account_id, payload, created_at, expires_at)
         VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(
        await hashOf(token),
        input.kind,
        input.email,
        input.accountId ?? null,
        input.payload ?? null,
        now,
        now + input.ttl,
      )
      .run();
    return token;
  }

  async function takeToken(token: string, kind: 'signup' | 'reset') {
    if (typeof token !== 'string' || token.length > 100) return null;
    const h = await hashOf(token);
    const row = await db
      .prepare(
        `SELECT * FROM auth_tokens WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?`,
      )
      .bind(h, kind, rt.now())
      .first<{ email: string; account_id: string | null; payload: string | null }>();
    if (!row) return null;
    const r = await db
      .prepare(`UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL`)
      .bind(rt.now(), h)
      .run();
    return (r.meta?.changes ?? 0) === 1 ? row : null;
  }

  async function accountByEmail(email: string): Promise<{ id: string } | null> {
    return db
      .prepare(`SELECT id FROM accounts WHERE email = ? ORDER BY created_at LIMIT 1`)
      .bind(email)
      .first<{ id: string }>();
  }

  async function mailGuard(email: string, ip: string | null | undefined) {
    const eb = `mail:e:${await hashOf(email)}`;
    const ib = `mail:i:${await ipKey(ip)}`;
    if (
      (await count(eb, HOUR_MS)) >= LIMITS.mailPerEmail ||
      (await count(ib, HOUR_MS)) >= LIMITS.mailPerIp
    )
      throw tooMany();
    await hit(eb);
    await hit(ib);
  }

  // ---- sign-up -----------------------------------------------------------------------------

  /**
   * Starts a sign-up. `exists` means the email already has an account: the caller emails the
   * owner instead (and shows the same page), so the form cannot be used to probe for accounts.
   */
  async function beginSignup(input: {
    email: unknown;
    password: unknown;
    ip?: string | null;
  }): Promise<
    { status: 'sent'; email: string; token: string } | { status: 'exists'; email: string }
  > {
    const email = normalizeEmail(input.email);
    if (!email) throw new CoreError('invalid', 'Enter a valid email address.');
    const problem = validatePassword(input.password, email);
    if (problem) throw new CoreError('invalid', problem);
    await mailGuard(email, input.ip);
    if (await accountByEmail(email)) return { status: 'exists', email };
    await db
      .prepare(`DELETE FROM auth_tokens WHERE kind = 'signup' AND email = ?`)
      .bind(email)
      .run();
    const token = await mintToken({
      kind: 'signup',
      email,
      payload: await hashPassword(input.password as string),
      ttl: VERIFY_TTL_MS,
    });
    return { status: 'sent', email, token };
  }

  async function completeSignup(token: string): Promise<Account> {
    const row = await takeToken(token, 'signup');
    if (!row || !row.payload)
      throw new CoreError('invalid', 'This link has expired or was already used.');
    if (await accountByEmail(row.email))
      throw new CoreError('conflict', 'An account with this email already exists. Try signing in.');
    const id = rt.id('acc');
    const now = rt.now();
    await db.batch([
      db
        .prepare(
          `INSERT INTO accounts (id, email, google_sub, name, created_at, last_login_at) VALUES (?1, ?2, ?3, '', ?4, ?4)`,
        )
        .bind(id, row.email, `pw:${id}`, now),
      db
        .prepare(`INSERT INTO password_credentials (account_id, hash, updated_at) VALUES (?, ?, ?)`)
        .bind(id, row.payload, now),
    ]);
    const a = await db.prepare(`SELECT * FROM accounts WHERE id = ?`).bind(id).first<{
      id: string;
      email: string;
      name: string;
      plan: string;
      created_at: number;
    }>();
    return { id, email: a!.email, name: a!.name, plan: a!.plan, createdAt: a!.created_at };
  }

  // ---- sign-in -----------------------------------------------------------------------------

  async function loginWithPassword(input: {
    email: unknown;
    password: unknown;
    ip?: string | null;
  }): Promise<Account> {
    const bad = new CoreError('invalid', 'Wrong email or password.');
    const email = normalizeEmail(input.email);
    if (!email || typeof input.password !== 'string' || input.password.length > 1000) throw bad;
    const ab = `login:a:${await hashOf(email)}`;
    const ib = `login:i:${await ipKey(input.ip)}`;
    if (
      (await count(ab, WINDOW_MS)) >= LIMITS.loginPerAccount ||
      (await count(ib, WINDOW_MS)) >= LIMITS.loginPerIp
    )
      throw tooMany();
    const row = await db
      .prepare(
        `SELECT a.id, a.email, a.name, a.plan, a.created_at, c.hash FROM accounts a
         LEFT JOIN password_credentials c ON c.account_id = a.id WHERE a.email = ?
         ORDER BY c.hash IS NULL, a.created_at LIMIT 1`,
      )
      .bind(email)
      .first<{
        id: string;
        email: string;
        name: string;
        plan: string;
        created_at: number;
        hash: string | null;
      }>();
    // Same work whether or not the account exists, so timing does not reveal it.
    const ok = await verifyPassword(input.password, row?.hash ?? DUMMY_HASH);
    if (!row || !row.hash || !ok) {
      await hit(ab);
      await hit(ib);
      throw bad;
    }
    await db.prepare(`DELETE FROM auth_attempts WHERE bucket = ?`).bind(ab).run();
    await db
      .prepare(`UPDATE accounts SET last_login_at = ? WHERE id = ?`)
      .bind(rt.now(), row.id)
      .run();
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      plan: row.plan,
      createdAt: row.created_at,
    };
  }

  // ---- reset and change --------------------------------------------------------------------

  /** Null when there is no such account: the caller must answer the same way either way. */
  async function beginReset(input: {
    email: unknown;
    ip?: string | null;
  }): Promise<{ email: string; token: string } | null> {
    const email = normalizeEmail(input.email);
    if (!email) throw new CoreError('invalid', 'Enter a valid email address.');
    await mailGuard(email, input.ip);
    const acc = await accountByEmail(email);
    if (!acc) return null;
    await db
      .prepare(`DELETE FROM auth_tokens WHERE kind = 'reset' AND email = ?`)
      .bind(email)
      .run();
    return {
      email,
      token: await mintToken({ kind: 'reset', email, accountId: acc.id, ttl: RESET_TTL_MS }),
    };
  }

  /** Whether a reset link is still usable (to show the form or an "expired" page). */
  async function resetTokenValid(token: string): Promise<boolean> {
    if (typeof token !== 'string' || token.length > 100) return false;
    const r = await db
      .prepare(
        `SELECT 1 AS ok FROM auth_tokens WHERE token_hash = ? AND kind = 'reset' AND used_at IS NULL AND expires_at > ?`,
      )
      .bind(await hashOf(token), rt.now())
      .first();
    return !!r;
  }

  async function completeReset(token: string, newPassword: unknown): Promise<Account> {
    if (typeof token !== 'string' || !(await resetTokenValid(token)))
      throw new CoreError('invalid', 'This link has expired or was already used.');
    const peek = await db
      .prepare(`SELECT email FROM auth_tokens WHERE token_hash = ?`)
      .bind(await hashOf(token))
      .first<{ email: string }>();
    const problem = validatePassword(newPassword, peek?.email ?? '');
    if (problem) throw new CoreError('invalid', problem);
    const row = await takeToken(token, 'reset');
    if (!row?.account_id)
      throw new CoreError('invalid', 'This link has expired or was already used.');
    const now = rt.now();
    await db
      .prepare(
        `INSERT INTO password_credentials (account_id, hash, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (account_id) DO UPDATE SET hash = ?2, updated_at = ?3`,
      )
      .bind(row.account_id, await hashPassword(newPassword as string), now)
      .run();
    await db
      .prepare(`DELETE FROM auth_attempts WHERE bucket = ?`)
      .bind(`login:a:${await hashOf(row.email)}`)
      .run();
    await accounts.deleteSessionsOf(row.account_id); // anyone signed in with the old password is out
    const a = await db.prepare(`SELECT * FROM accounts WHERE id = ?`).bind(row.account_id).first<{
      id: string;
      email: string;
      name: string;
      plan: string;
      created_at: number;
    }>();
    return { id: a!.id, email: a!.email, name: a!.name, plan: a!.plan, createdAt: a!.created_at };
  }

  async function hasPassword(accountId: string): Promise<boolean> {
    return !!(await db
      .prepare(`SELECT 1 AS ok FROM password_credentials WHERE account_id = ?`)
      .bind(accountId)
      .first());
  }

  async function changePassword(input: {
    accountId: string;
    current: unknown;
    next: unknown;
    keepSessionToken?: string;
  }): Promise<void> {
    const bucket = `change:${input.accountId}`;
    if ((await count(bucket, WINDOW_MS)) >= LIMITS.changePerAccount) throw tooMany();
    const row = await db
      .prepare(
        `SELECT c.hash, a.email FROM password_credentials c JOIN accounts a ON a.id = c.account_id WHERE c.account_id = ?`,
      )
      .bind(input.accountId)
      .first<{ hash: string; email: string }>();
    if (!row)
      throw new CoreError(
        'invalid',
        'This account has no password yet. Use "Forgot password" to set one.',
      );
    if (typeof input.current !== 'string' || !(await verifyPassword(input.current, row.hash))) {
      await hit(bucket);
      throw new CoreError('invalid', 'The current password is not correct.');
    }
    const problem = validatePassword(input.next, row.email);
    if (problem) throw new CoreError('invalid', problem);
    await db
      .prepare(`UPDATE password_credentials SET hash = ?, updated_at = ? WHERE account_id = ?`)
      .bind(await hashPassword(input.next as string), rt.now(), input.accountId)
      .run();
    await accounts.deleteSessionsOf(input.accountId, input.keepSessionToken);
  }

  return {
    beginSignup,
    completeSignup,
    loginWithPassword,
    beginReset,
    resetTokenValid,
    completeReset,
    hasPassword,
    changePassword,
  };
}
