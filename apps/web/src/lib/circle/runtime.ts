import { env } from 'cloudflare:workers';
import { getCms } from '../cms/runtime';
import { liveUrl } from '../cms/urls';
import { slotMail, type SlotMailEnv } from '../slot/transport';
import type { OwnerDeps } from './owner';

/** For the dashboard pages of one site. */
export async function ownerDeps(site: { slug: string }): Promise<OwnerDeps | null> {
  const cms = await getCms();
  if (!cms) return null;
  const mail = slotMail(env as unknown as SlotMailEnv);
  const url = liveUrl(cms, site);
  return {
    core: cms.core,
    mail: mail && { mailer: mail.mailer, backup: mail.backup },
    origin: cms.origin,
    siteUrl: url.endsWith('/') ? url : `${url}/`,
  };
}
