import { env } from 'cloudflare:workers';
import { getCms } from '../cms/runtime';
import { liveUrl } from '../cms/urls';
import type { SlotDeps } from './api';
import { slotMail, type SlotMailEnv } from './transport';

export async function getSlotDeps(): Promise<SlotDeps | null> {
  const cms = await getCms();
  if (!cms) return null;
  const mail = slotMail(env as unknown as SlotMailEnv);
  return {
    core: cms.core,
    // With no provider the site's own mailer is a stub that skips, and booking stays closed.
    mailer: mail?.mailer ?? cms.mailer,
    backup: mail?.backup,
    dailyEmails: mail?.dailyEmails,
    mailEnabled: !!mail,
    origin: cms.origin,
    dashOrigin: cms.dashOrigin,
    filesBase: (slug) => liveUrl(cms, { slug }),
  };
}
