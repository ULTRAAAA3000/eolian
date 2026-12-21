import { env } from 'cloudflare:workers';
import { getCms } from '../cms/runtime';
import type { AdminDeps } from './auth';
import { loadAdminConfig, type AdminEnv } from './config';

/** Null (panel off) unless every secret is valid and the CMS database exists. */
export async function getAdminDeps(): Promise<AdminDeps | null> {
  const config = loadAdminConfig(env as unknown as AdminEnv);
  if (!config) return null;
  const cms = await getCms();
  if (!cms) return null;
  return { core: cms.core, config, origin: cms.origin, mailer: cms.mailer };
}
