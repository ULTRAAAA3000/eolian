import { env } from 'cloudflare:workers';
import type { D1Like } from './db';
import { createResendMailer } from './mailer';
import type { WaitlistDeps } from './service';

/**
 * Bindings (all optional, nothing here may crash the site when absent):
 *  - WAITLIST_DB         D1 database. Without it signup answers 503.
 *  - RESEND_API_KEY      secret. Without it signups are stored but no email is sent.
 *  - WAITLIST_FROM       sender, default "Eolian <hello@eolian.app>" (domain must be verified in Resend)
 *  - WAITLIST_REPLY_TO   optional reply-to address
 *  - SITE_URL            canonical origin for email links, default https://eolian.app
 *  - WAITLIST_ADMIN_TOKEN  secret. Enables POST /api/waitlist/flush. Disabled when unset.
 */
interface WaitlistEnv {
  WAITLIST_DB?: D1Like;
  RESEND_API_KEY?: string;
  WAITLIST_FROM?: string;
  WAITLIST_REPLY_TO?: string;
  SITE_URL?: string;
  WAITLIST_ADMIN_TOKEN?: string;
}

const DEFAULT_FROM = 'Eolian <hello@eolian.app>';
const DEFAULT_SITE = 'https://eolian.app';

function cleanOrigin(value: string | undefined): string {
  try {
    const u = new URL(value || DEFAULT_SITE);
    if (u.protocol !== 'https:' && u.hostname !== 'localhost') return DEFAULT_SITE;
    return u.origin;
  } catch {
    return DEFAULT_SITE;
  }
}

export function getWaitlistDeps(): WaitlistDeps | null {
  const e = env as unknown as WaitlistEnv;
  if (!e.WAITLIST_DB) return null;
  return {
    db: e.WAITLIST_DB,
    siteUrl: cleanOrigin(e.SITE_URL),
    logLinks: import.meta.env.DEV,
    mailer: createResendMailer({
      apiKey: e.RESEND_API_KEY || undefined,
      from: e.WAITLIST_FROM || DEFAULT_FROM,
      replyTo: e.WAITLIST_REPLY_TO || undefined,
    }),
  };
}

export function getAdminToken(): string | undefined {
  return (env as unknown as WaitlistEnv).WAITLIST_ADMIN_TOKEN || undefined;
}
