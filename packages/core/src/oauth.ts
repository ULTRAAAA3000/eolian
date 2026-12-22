import { CoreError } from './errors';
import { sha256Hex } from './hash';
import type { Runtime, SqlDatabase } from './ports';
import { randomSecret } from './accounts';

/**
 * OAuth 2.1 authorization server pieces for MCP clients (public clients, PKCE S256 only):
 * dynamic client registration, authorization codes, access and refresh tokens, grants.
 * HTTP framing lives in apps/web; everything stateful and security-relevant lives here.
 */

const CODE_TTL_MS = 5 * 60 * 1000;
const ACCESS_TTL_MS = 60 * 60 * 1000;
const REFRESH_TTL_MS = 60 * 24 * 60 * 60 * 1000;

export interface OAuthClient {
  id: string;
  name: string;
  redirectUris: string[];
}

export interface Grant {
  id: string;
  clientName: string;
  /** null = every site of the account. */
  siteId: string | null;
  createdAt: number;
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface AccessInfo {
  accountId: string;
  siteId: string | null;
  grantId: string;
  clientId: string;
}

const hashOf = (v: string) => sha256Hex(new TextEncoder().encode(v));

/** https, loopback http (native apps), or a private-use scheme such as cursor://. No fragments. */
export function validRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length > 500 || uri.includes('#')) return false;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  return !['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'http:', 'https:'].includes(
    u.protocol,
  );
}

export function createOAuth(db: SqlDatabase, rt: Runtime) {
  async function registerClient(input: {
    name?: unknown;
    redirectUris?: unknown;
  }): Promise<OAuthClient> {
    const uris = input.redirectUris;
    if (
      !Array.isArray(uris) ||
      uris.length === 0 ||
      uris.length > 5 ||
      !uris.every(validRedirectUri)
    ) {
      throw new CoreError('invalid', 'redirect_uris must be 1-5 valid redirect URIs.');
    }
    const name =
      (typeof input.name === 'string' ? input.name : '').trim().slice(0, 80) || 'MCP client';
    const id = rt.id('cli');
    await db
      .prepare(`INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?,?,?,?)`)
      .bind(id, name, JSON.stringify(uris), rt.now())
      .run();
    return { id, name, redirectUris: uris as string[] };
  }

  async function getClient(id: string | null | undefined): Promise<OAuthClient | null> {
    if (!id) return null;
    const r = await db
      .prepare(`SELECT id, name, redirect_uris FROM oauth_clients WHERE id = ?`)
      .bind(id)
      .first<{ id: string; name: string; redirect_uris: string }>();
    return r ? { id: r.id, name: r.name, redirectUris: JSON.parse(r.redirect_uris) } : null;
  }

  /** Called after the user approved on the consent screen. */
  async function createAuthCode(p: {
    clientId: string;
    accountId: string;
    siteId: string | null;
    redirectUri: string;
    codeChallenge: string;
  }): Promise<string> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(p.codeChallenge)) {
      throw new CoreError('invalid', 'code_challenge must be a base64url SHA-256 (S256).');
    }
    const code = randomSecret('eoc_');
    await db
      .prepare(
        `INSERT INTO oauth_codes (code_hash, client_id, account_id, site_id, redirect_uri, code_challenge, expires_at)
         VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(
        await hashOf(code),
        p.clientId,
        p.accountId,
        p.siteId,
        p.redirectUri,
        p.codeChallenge,
        rt.now() + CODE_TTL_MS,
      )
      .run();
    return code;
  }

  async function issueTokens(grantId: string): Promise<TokenSet> {
    const accessToken = randomSecret('eoa_');
    const refreshToken = randomSecret('eor_');
    const now = rt.now();
    await db
      .prepare(
        `UPDATE oauth_grants SET access_hash = ?, access_expires_at = ?, refresh_hash = ?, refresh_expires_at = ?
         WHERE id = ? AND revoked_at IS NULL`,
      )
      .bind(
        await hashOf(accessToken),
        now + ACCESS_TTL_MS,
        await hashOf(refreshToken),
        now + REFRESH_TTL_MS,
        grantId,
      )
      .run();
    return { accessToken, refreshToken, expiresIn: ACCESS_TTL_MS / 1000 };
  }

  /** Authorization-code grant. A code works once; replaying it revokes what it produced. */
  async function exchangeCode(p: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
  }): Promise<TokenSet> {
    const bad = () => new CoreError('invalid', 'invalid_grant');
    if (typeof p.code !== 'string' || typeof p.codeVerifier !== 'string') throw bad();
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(p.codeVerifier)) throw bad();
    const hash = await hashOf(p.code);
    const row = await db.prepare(`SELECT * FROM oauth_codes WHERE code_hash = ?`).bind(hash).first<{
      client_id: string;
      account_id: string;
      site_id: string | null;
      redirect_uri: string;
      code_challenge: string;
      expires_at: number;
      used_at: number | null;
      grant_id: string | null;
    }>();
    if (!row || row.client_id !== p.clientId || row.redirect_uri !== p.redirectUri) throw bad();
    if (row.used_at !== null) {
      // Replay: whoever redeemed first may be an attacker, so kill the resulting grant.
      if (row.grant_id) {
        await db
          .prepare(`UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`)
          .bind(rt.now(), row.grant_id)
          .run();
      }
      throw bad();
    }
    if (row.expires_at <= rt.now()) throw bad();
    const challenge = btoa(
      String.fromCharCode(
        ...new Uint8Array(
          await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p.codeVerifier)),
        ),
      ),
    )
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    if (challenge !== row.code_challenge) throw bad();

    const grantId = rt.id('gr');
    const now = rt.now();
    const [claimed] = await db.batch([
      db
        .prepare(
          `UPDATE oauth_codes SET used_at = ?2, grant_id = ?3 WHERE code_hash = ?1 AND used_at IS NULL`,
        )
        .bind(hash, now, grantId),
      db
        .prepare(
          `INSERT INTO oauth_grants (id, client_id, account_id, site_id, created_at)
           SELECT ?2, client_id, account_id, site_id, ?3 FROM oauth_codes WHERE code_hash = ?1 AND grant_id = ?2`,
        )
        .bind(hash, grantId, now),
    ]);
    if ((claimed?.meta?.changes ?? 0) !== 1) throw bad();
    return issueTokens(grantId);
  }

  /** Refresh-token grant with rotation: the old refresh token stops working. */
  async function refresh(p: { refreshToken: string; clientId: string }): Promise<TokenSet> {
    const bad = () => new CoreError('invalid', 'invalid_grant');
    if (typeof p.refreshToken !== 'string' || !p.refreshToken.startsWith('eor_')) throw bad();
    const row = await db
      .prepare(
        `SELECT id FROM oauth_grants WHERE refresh_hash = ? AND client_id = ? AND revoked_at IS NULL AND refresh_expires_at > ?`,
      )
      .bind(await hashOf(p.refreshToken), p.clientId, rt.now())
      .first<{ id: string }>();
    if (!row) throw bad();
    return issueTokens(row.id);
  }

  async function verifyAccess(token: string | undefined | null): Promise<AccessInfo | null> {
    if (typeof token !== 'string' || !token.startsWith('eoa_') || token.length > 100) return null;
    const r = await db
      .prepare(
        `SELECT id, account_id, site_id, client_id FROM oauth_grants
         WHERE access_hash = ? AND revoked_at IS NULL AND access_expires_at > ?`,
      )
      .bind(await hashOf(token), rt.now())
      .first<{ id: string; account_id: string; site_id: string | null; client_id: string }>();
    return r
      ? { grantId: r.id, accountId: r.account_id, siteId: r.site_id, clientId: r.client_id }
      : null;
  }

  /** Connections that still work: not revoked, and not lapsed after 60 days without use. */
  async function listGrants(accountId: string): Promise<Grant[]> {
    const rows = (
      await db
        .prepare(
          `SELECT g.id, g.site_id, g.created_at, c.name FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id
           WHERE g.account_id = ? AND g.revoked_at IS NULL AND g.refresh_expires_at > ?
           ORDER BY g.created_at DESC LIMIT 100`,
        )
        .bind(accountId, rt.now())
        .all<{ id: string; site_id: string | null; created_at: number; name: string }>()
    ).results;
    return rows.map((r) => ({
      id: r.id,
      clientName: r.name,
      siteId: r.site_id,
      createdAt: r.created_at,
    }));
  }

  async function revokeGrant(accountId: string, grantId: string): Promise<boolean> {
    const r = await db
      .prepare(
        `UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL`,
      )
      .bind(rt.now(), grantId, accountId)
      .run();
    return (r.meta?.changes ?? 0) === 1;
  }

  return {
    registerClient,
    getClient,
    createAuthCode,
    exchangeCode,
    refresh,
    verifyAccess,
    listGrants,
    revokeGrant,
  };
}
