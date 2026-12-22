import { CoreError } from './errors';
import { sha256Hex } from './hash';
import { BETA_LIMITS } from './limits';
import { siteLimitMessage } from './plans';
import type { Runtime, SqlDatabase } from './ports';
import type { Site } from './types';

export interface Account {
  id: string;
  email: string;
  name: string;
  plan: string;
  createdAt: number;
}

export interface SiteTokenInfo {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Fallback lifetime of a claim code when the site has no expiry (should not happen). */
const CLAIM_TTL_MS = 48 * 60 * 60 * 1000;

interface AccountRow {
  id: string;
  email: string;
  name: string;
  plan: string;
  created_at: number;
}
const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  email: r.email,
  name: r.name,
  plan: r.plan,
  createdAt: r.created_at,
});

/** URL-safe random secret with a recognisable prefix (so leaked values are easy to spot). */
export function randomSecret(prefix: string): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return (
    prefix +
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
  );
}

const hashOf = (v: string) => sha256Hex(new TextEncoder().encode(v));

/** Accounts, dashboard sessions, claim codes and token management. Shares the core's database. */
export function createAccounts(
  db: SqlDatabase,
  rt: Runtime,
  siteById: (id: string) => Promise<Site>,
  siteLimit: () => Promise<number> = async () => BETA_LIMITS.sites,
) {
  async function upsertAccount(input: {
    googleSub: string;
    email: string;
    name?: string;
  }): Promise<Account> {
    const email = input.email.trim().toLowerCase();
    if (!input.googleSub || !/^[^@\s]+@[^@\s]+$/.test(email)) {
      throw new CoreError('invalid', 'A Google account id and a valid email are required.');
    }
    const now = rt.now();
    // The same (verified) email may already have a password account: attach Google to it.
    await db
      .prepare(
        `UPDATE accounts SET google_sub = ?1, name = CASE WHEN name = '' THEN ?3 ELSE name END
         WHERE email = ?2 AND google_sub LIKE 'pw:%'
           AND NOT EXISTS (SELECT 1 FROM accounts WHERE google_sub = ?1)`,
      )
      .bind(input.googleSub, email, (input.name ?? '').slice(0, 120))
      .run();
    await db
      .prepare(
        `INSERT INTO accounts (id, email, google_sub, name, created_at, last_login_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT (google_sub) DO UPDATE SET email = ?2, name = ?4, last_login_at = ?5`,
      )
      .bind(rt.id('acc'), email, input.googleSub, (input.name ?? '').slice(0, 120), now)
      .run();
    const row = await db
      .prepare(`SELECT * FROM accounts WHERE google_sub = ?`)
      .bind(input.googleSub)
      .first<AccountRow>();
    return toAccount(row!);
  }

  async function createSession(accountId: string): Promise<{ token: string; expiresAt: number }> {
    const token = randomSecret('ses_');
    const now = rt.now();
    const expiresAt = now + SESSION_TTL_MS;
    await db
      .prepare(`INSERT INTO sessions (id, account_id, created_at, expires_at) VALUES (?,?,?,?)`)
      .bind(await hashOf(token), accountId, now, expiresAt)
      .run();
    return { token, expiresAt };
  }

  async function accountForSession(token: string | undefined | null): Promise<Account | null> {
    if (typeof token !== 'string' || !token.startsWith('ses_') || token.length > 100) return null;
    const row = await db
      .prepare(
        `SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id
         WHERE s.id = ? AND s.expires_at > ? AND a.blocked_at IS NULL`,
      )
      .bind(await hashOf(token), rt.now())
      .first<AccountRow>();
    return row ? toAccount(row) : null;
  }

  /** Signs an account out everywhere, optionally keeping the session behind `exceptToken`. */
  async function deleteSessionsOf(accountId: string, exceptToken?: string): Promise<void> {
    if (exceptToken) {
      await db
        .prepare(`DELETE FROM sessions WHERE account_id = ? AND id != ?`)
        .bind(accountId, await hashOf(exceptToken))
        .run();
    } else {
      await db.prepare(`DELETE FROM sessions WHERE account_id = ?`).bind(accountId).run();
    }
  }

  async function deleteSession(token: string): Promise<void> {
    await db
      .prepare(`DELETE FROM sessions WHERE id = ?`)
      .bind(await hashOf(token))
      .run();
  }

  /**
   * Mint a code for taking over an anonymous site. It lives as long as the site does, so a
   * link handed over after publishing still works when the owner opens it hours later.
   * The code is no more powerful than the site token the agent already holds. Only the hash is stored.
   */
  async function createClaimCode(siteId: string): Promise<string> {
    const site = await siteById(siteId);
    if (site.status !== 'anonymous')
      throw new CoreError('invalid', 'This site is already claimed.');
    const code = randomSecret('clm_');
    const now = rt.now();
    await db
      .prepare(
        `INSERT INTO claim_codes (code_hash, site_id, created_at, expires_at) VALUES (?,?,?,?)`,
      )
      .bind(await hashOf(code), siteId, now, site.expiresAt ?? now + CLAIM_TTL_MS)
      .run();
    return code;
  }

  /** The site a valid, unused code would claim, without using it. */
  async function peekClaimCode(code: string | undefined | null): Promise<Site | null> {
    if (typeof code !== 'string' || !code.startsWith('clm_') || code.length > 100) return null;
    const row = await db
      .prepare(
        `SELECT site_id FROM claim_codes c JOIN sites s ON s.id = c.site_id
         WHERE c.code_hash = ? AND c.used_at IS NULL AND c.expires_at > ? AND s.status = 'anonymous'`,
      )
      .bind(await hashOf(code), rt.now())
      .first<{ site_id: string }>();
    return row ? siteById(row.site_id) : null;
  }

  /**
   * Attach the site to the account and clear its expiry. One transaction; a code works once.
   * Existing access tokens keep working, so the agent that built the site is not locked out.
   */
  async function claimSite(code: string, accountId: string): Promise<Site> {
    const hash = await hashOf(code);
    const now = rt.now();
    const maxSites = await siteLimit();
    const [r] = await db.batch([
      db
        .prepare(
          `UPDATE sites SET account_id = ?1, status = 'claimed', expires_at = NULL
           WHERE status = 'anonymous' AND id = (
             SELECT site_id FROM claim_codes WHERE code_hash = ?2 AND used_at IS NULL AND expires_at > ?3)
             AND (SELECT COUNT(*) FROM sites WHERE account_id = ?1) < ?4`,
        )
        .bind(accountId, hash, now, maxSites),
      db
        .prepare(
          `UPDATE claim_codes SET used_at = ?2
           WHERE code_hash = ?1 AND used_at IS NULL
             AND EXISTS (SELECT 1 FROM sites WHERE id = claim_codes.site_id AND account_id = ?3)`,
        )
        .bind(hash, now, accountId),
    ]);
    if ((r?.meta?.changes ?? 0) !== 1) {
      // A good code that did not claim means the account is full; say that instead.
      const owned = await db
        .prepare(`SELECT COUNT(*) AS n FROM sites WHERE account_id = ?`)
        .bind(accountId)
        .first<{ n: number }>();
      if ((owned?.n ?? 0) >= maxSites && (await peekClaimCode(code)))
        throw new CoreError('limit', siteLimitMessage(maxSites));
      throw new CoreError('conflict', 'This claim link is invalid, expired or already used.');
    }
    const row = await db
      .prepare(`SELECT site_id FROM claim_codes WHERE code_hash = ?`)
      .bind(hash)
      .first<{ site_id: string }>();
    return siteById(row!.site_id);
  }

  /**
   * The account's own site behind a claim link that no longer claims anything: the link was used,
   * or another link for the same site was. Lets a reopened link lead to the site, not to an error.
   */
  async function claimedSiteOf(code: string, accountId: string): Promise<Site | null> {
    if (!code.startsWith('clm_') || code.length > 100) return null;
    const row = await db
      .prepare(
        `SELECT s.id FROM claim_codes c JOIN sites s ON s.id = c.site_id
         WHERE c.code_hash = ? AND s.account_id = ? AND s.status = 'claimed'`,
      )
      .bind(await hashOf(code), accountId)
      .first<{ id: string }>();
    return row ? siteById(row.id) : null;
  }

  /** Names of the account's sites that were switched off by moderation (hidden everywhere else). */
  async function suspendedSitesOf(
    accountId: string,
  ): Promise<{ id: string; name: string; reason: string | null }[]> {
    return (
      await db
        .prepare(
          `SELECT id, name, suspended_reason AS reason FROM sites WHERE account_id = ? AND status = 'suspended' ORDER BY name LIMIT 50`,
        )
        .bind(accountId)
        .all<{ id: string; name: string; reason: string | null }>()
    ).results;
  }

  async function listSitesForAccount(accountId: string): Promise<Site[]> {
    const rows = (
      await db
        .prepare(
          `SELECT id FROM sites WHERE account_id = ? AND status != 'suspended' ORDER BY created_at DESC LIMIT 200`,
        )
        .bind(accountId)
        .all<{ id: string }>()
    ).results;
    return Promise.all(rows.map((r) => siteById(r.id)));
  }

  /** The site if it belongs to the account (the single authorization rule for the dashboard). */
  async function siteOfAccount(accountId: string, siteId: string): Promise<Site | null> {
    const row = await db
      .prepare(`SELECT id FROM sites WHERE id = ? AND account_id = ? AND status != 'suspended'`)
      .bind(siteId, accountId)
      .first<{ id: string }>();
    return row ? siteById(row.id) : null;
  }

  async function listSiteTokens(siteId: string): Promise<SiteTokenInfo[]> {
    const rows = (
      await db
        .prepare(
          `SELECT id, label, created_at, last_used_at, revoked_at FROM site_tokens WHERE site_id = ? ORDER BY created_at DESC LIMIT 100`,
        )
        .bind(siteId)
        .all<{
          id: string;
          label: string;
          created_at: number;
          last_used_at: number | null;
          revoked_at: number | null;
        }>()
    ).results;
    return rows.map((r) => ({
      id: r.id,
      label: r.label,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
      revokedAt: r.revoked_at,
    }));
  }

  async function revokeSiteToken(siteId: string, tokenId: string): Promise<boolean> {
    const r = await db
      .prepare(
        `UPDATE site_tokens SET revoked_at = ? WHERE id = ? AND site_id = ? AND revoked_at IS NULL`,
      )
      .bind(rt.now(), tokenId, siteId)
      .run();
    return (r.meta?.changes ?? 0) === 1;
  }

  return {
    upsertAccount,
    createSession,
    accountForSession,
    deleteSession,
    deleteSessionsOf,
    createClaimCode,
    peekClaimCode,
    claimSite,
    claimedSiteOf,
    suspendedSitesOf,
    listSitesForAccount,
    siteOfAccount,
    listSiteTokens,
    revokeSiteToken,
  };
}
