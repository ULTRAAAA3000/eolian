import { env, waitUntil } from 'cloudflare:workers';
import type { AuthDeps } from '../auth/flow';
import { cleanOrigin, type HostConfig } from '../hosts';
import type { SaasConfig } from './cloudflare';
import type { BrowserBinding } from './screenshot';
import { cachedBlobs, cachedDb } from './read-cache';
import { createResendMailer, type Mailer } from '../waitlist/mailer';
import {
  applyMigrations,
  createBuilds,
  createCore,
  r2BlobStore,
  type Builds,
  type Core,
  type R2BucketLike,
  type SqlDatabase,
  type ImagesBinding,
} from '@eolian/core';
import { readConnectorConfig, setConnectorConfig, type ConnectorEnv } from '../connectors/config';

/** Bindings are declared in cloudflare.config.ts. Both are optional so deploys never break. */
interface CmsEnv {
  CMS_DB?: SqlDatabase;
  CMS_FILES?: R2BucketLike;
  /** Cloudflare Browser Run: before/after screenshots of drafts. */
  BROWSER?: BrowserBinding;
  IMAGES?: ImagesBinding;
  /** Public origin used in links handed to agents. */
  SITE_URL?: string;
  /** Origin of the account area, e.g. https://dash.eolian.app. Unset: same as SITE_URL. */
  DASH_URL?: string;
  /** Base domain for published sites, e.g. "eolian.fyi". Unset: sites are shown under /s/<slug>/. */
  SITES_DOMAIN?: string;
  /** Google OAuth client (Cloud Console, "Web application"). The secret must be a Worker secret. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Same Resend settings as the waitlist. */
  RESEND_API_KEY?: string;
  WAITLIST_FROM?: string;
  /** Cloudflare for SaaS (custom domains). All three are needed; secret token. */
  CF_API_TOKEN?: string;
  CF_SAAS_ZONE_ID?: string;
  CUSTOM_DOMAIN_TARGET?: string;
  /** Cloudflare Turnstile widget keys. Email + password sign-in needs both and RESEND_API_KEY. */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** Worker secret (24+ random characters) that seals extension keys. Unset: extensions are off. */
  EXTENSIONS_SECRET?: string;
}

/** Hostname only: no scheme, path or port. Anything else disables the feature. */
function cleanDomain(v: string | undefined): string | undefined {
  const d = (v ?? '').trim().toLowerCase();
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(d) && d.includes('.') ? d : undefined;
}

function mainOrigin(e: CmsEnv): string {
  return cleanOrigin(e.SITE_URL) ?? 'https://eolian.app';
}

/** Synchronous, no bindings needed: used by the middleware on every request. */
export function hostConfig(): HostConfig {
  const e = env as unknown as CmsEnv;
  return { main: mainOrigin(e), dash: cleanOrigin(e.DASH_URL) ?? mainOrigin(e) };
}

const migrated = new WeakSet<object>();

export interface CmsRuntime {
  core: Core;
  /** Cloud build queue; `available()` says whether apps/build is there to serve it. */
  builds: Builds;
  origin: string;
  /** Origin of dashboard, sign-in and claim pages (see lib/hosts.ts). */
  dashOrigin: string;
  sitesDomain?: string;
  google?: { clientId: string; clientSecret: string };
  mailer: Mailer;
  /** Set when custom domains are configured; absent means the feature is off. */
  saas?: SaasConfig;
  turnstile?: { siteKey: string; secret: string };
  mailEnabled: boolean;
  browser?: BrowserBinding;
  /** Secret for the extension key vault; absent means extensions cannot be connected. */
  extensionsSecret?: string;
}

async function announce(core: Core, siteId: string, e: CmsEnv): Promise<void> {
  if (!(await core.announceSettings(siteId)).enabled) return;
  const { createVault } = await import('../extensions/vault');
  const vault = await createVault(e.EXTENSIONS_SECRET || undefined);
  if (!vault) return;
  const { announcePublished } = await import('../extensions/vane/announce');
  await announcePublished(
    { core, vault, origin: mainOrigin(e), sitesDomain: cleanDomain(e.SITES_DOMAIN) },
    siteId,
  );
}

/** Null when the D1/R2 bindings are not available (CMS tools are then simply not offered). */
export async function getCms(): Promise<CmsRuntime | null> {
  const e = env as unknown as CmsEnv;
  if (!e.CMS_DB || !e.CMS_FILES) return null;
  if (!migrated.has(e.CMS_DB)) {
    await applyMigrations(e.CMS_DB);
    migrated.add(e.CMS_DB);
  }
  // Any page may show which connectors there are, so they are told what is set up here.
  setConnectorConfig(readConnectorConfig(env as unknown as ConnectorEnv));
  const core: Core = createCore({
    db: cachedDb(e.CMS_DB),
    blobs: cachedBlobs(r2BlobStore(e.CMS_FILES)),
    images: e.IMAGES,
    // New blog posts go to the owner's social channels, if the owner switched that on.
    onPublished: (siteId) =>
      waitUntil(
        announce(core, siteId, e).catch((err) => console.error('announce failed', siteId, err)),
      ),
  });
  return {
    core,
    builds: createBuilds({ db: e.CMS_DB, blobs: r2BlobStore(e.CMS_FILES) }),
    origin: mainOrigin(e),
    dashOrigin: cleanOrigin(e.DASH_URL) ?? mainOrigin(e),
    sitesDomain: cleanDomain(e.SITES_DOMAIN),
    mailer: createResendMailer({
      apiKey: e.RESEND_API_KEY || undefined,
      from: e.WAITLIST_FROM || 'Eolian <hello@eolian.app>',
    }),
    turnstile:
      e.TURNSTILE_SITE_KEY && e.TURNSTILE_SECRET_KEY
        ? { siteKey: e.TURNSTILE_SITE_KEY, secret: e.TURNSTILE_SECRET_KEY }
        : undefined,
    mailEnabled: !!e.RESEND_API_KEY,
    browser: e.BROWSER,
    extensionsSecret: e.EXTENSIONS_SECRET || undefined,
    saas:
      e.CF_API_TOKEN && e.CF_SAAS_ZONE_ID && cleanDomain(e.CUSTOM_DOMAIN_TARGET)
        ? {
            token: e.CF_API_TOKEN,
            zoneId: e.CF_SAAS_ZONE_ID,
            target: cleanDomain(e.CUSTOM_DOMAIN_TARGET)!,
          }
        : undefined,
    google:
      e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET
        ? { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET }
        : undefined,
  };
}

/** Public address of a published site. */
export const siteUrl = (cms: Pick<CmsRuntime, 'origin' | 'sitesDomain'>, site: { slug: string }) =>
  cms.sitesDomain ? `https://${site.slug}.${cms.sitesDomain}/` : `${cms.origin}/s/${site.slug}/`;

/** Everything the sign-in and dashboard code needs, or null when the CMS bindings are missing. */
export async function getAuthDeps(): Promise<AuthDeps | null> {
  const cms = await getCms();
  if (!cms) return null;
  return {
    core: cms.core,
    origin: cms.origin,
    dash: cms.dashOrigin,
    google: cms.google,
    password:
      cms.turnstile && cms.mailEnabled ? { ...cms.turnstile, mailer: cms.mailer } : undefined,
  };
}

/** Dashboard extensions: null without the CMS bindings; `vault` is null until EXTENSIONS_SECRET is set. */
export async function getExtensionRuntime() {
  const cms = await getCms();
  if (!cms) return null;
  const { createVault } = await import('../extensions/vault');
  return {
    core: cms.core,
    dash: cms.dashOrigin,
    origin: cms.origin,
    vault: await createVault(cms.extensionsSecret),
  };
}
