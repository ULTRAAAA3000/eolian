import { base32Decode, isPasswordHash } from './crypto';

/**
 * Admin secrets (docs/admin.md). Everything is read from Worker bindings; with anything
 * missing or malformed the panel is simply off and every /admin path is a plain 404.
 */
export interface AdminConfig {
  username: string;
  passwordHash: string;
  sessionSecret: string;
  turnstile: { siteKey: string; secretKey: string };
  /** Base32 TOTP secret. Optional: when set, a code is required at sign-in. */
  totpSecret?: string;
}

export interface AdminEnv {
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD_HASH?: string;
  ADMIN_SESSION_SECRET?: string;
  ADMIN_TOTP_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
}

export function loadAdminConfig(e: AdminEnv): AdminConfig | null {
  const username = (e.ADMIN_USERNAME ?? '').trim();
  const passwordHash = (e.ADMIN_PASSWORD_HASH ?? '').trim();
  const sessionSecret = (e.ADMIN_SESSION_SECRET ?? '').trim();
  const siteKey = (e.TURNSTILE_SITE_KEY ?? '').trim();
  const secretKey = (e.TURNSTILE_SECRET_KEY ?? '').trim();
  if (username.length < 3 || !isPasswordHash(passwordHash) || sessionSecret.length < 32)
    return null;
  if (!siteKey || !secretKey) return null;
  const totp = (e.ADMIN_TOTP_SECRET ?? '').trim();
  // A TOTP secret that is set but unreadable must not silently downgrade to password-only.
  if (totp && !base32Decode(totp)) return null;
  return {
    username,
    passwordHash,
    sessionSecret,
    turnstile: { siteKey, secretKey },
    totpSecret: totp || undefined,
  };
}

/** What is missing, for logs (never shown to visitors). */
export function adminSetupProblems(e: AdminEnv): string[] {
  const out: string[] = [];
  if ((e.ADMIN_USERNAME ?? '').trim().length < 3) out.push('ADMIN_USERNAME');
  if (!isPasswordHash((e.ADMIN_PASSWORD_HASH ?? '').trim())) out.push('ADMIN_PASSWORD_HASH');
  if ((e.ADMIN_SESSION_SECRET ?? '').trim().length < 32) out.push('ADMIN_SESSION_SECRET');
  if (!e.TURNSTILE_SITE_KEY || !e.TURNSTILE_SECRET_KEY) out.push('TURNSTILE_*');
  if (e.ADMIN_TOTP_SECRET && !base32Decode(e.ADMIN_TOTP_SECRET))
    out.push('ADMIN_TOTP_SECRET (invalid)');
  return out;
}
