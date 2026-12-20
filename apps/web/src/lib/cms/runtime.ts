import { env } from 'cloudflare:workers';
import {
  applyMigrations,
  createCore,
  r2BlobStore,
  type Core,
  type R2BucketLike,
  type SqlDatabase,
} from '@eolian/core';

/** Bindings are declared in cloudflare.config.ts. Both are optional so deploys never break. */
interface CmsEnv {
  CMS_DB?: SqlDatabase;
  CMS_FILES?: R2BucketLike;
  /** Public origin used in links handed to agents. */
  SITE_URL?: string;
  /** Base domain for published sites, e.g. "eolian.site". Unset: sites are shown under /s/<slug>/. */
  SITES_DOMAIN?: string;
}

/** Hostname only: no scheme, path or port. Anything else disables the feature. */
function cleanDomain(v: string | undefined): string | undefined {
  const d = (v ?? '').trim().toLowerCase();
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(d) && d.includes('.') ? d : undefined;
}

const migrated = new WeakSet<object>();

export interface CmsRuntime {
  core: Core;
  origin: string;
  sitesDomain?: string;
}

/** Null when the D1/R2 bindings are not available (CMS tools are then simply not offered). */
export async function getCms(): Promise<CmsRuntime | null> {
  const e = env as unknown as CmsEnv;
  if (!e.CMS_DB || !e.CMS_FILES) return null;
  if (!migrated.has(e.CMS_DB)) {
    await applyMigrations(e.CMS_DB);
    migrated.add(e.CMS_DB);
  }
  return {
    core: createCore({ db: e.CMS_DB, blobs: r2BlobStore(e.CMS_FILES) }),
    origin: (e.SITE_URL || 'https://eolian.app').replace(/\/+$/, ''),
    sitesDomain: cleanDomain(e.SITES_DOMAIN),
  };
}
