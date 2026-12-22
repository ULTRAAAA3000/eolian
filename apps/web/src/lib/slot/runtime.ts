import { env } from 'cloudflare:workers';
import { getCms } from '../cms/runtime';
import type { SlotDeps } from './api';

export async function getSlotDeps(): Promise<SlotDeps | null> {
  const cms = await getCms();
  if (!cms) return null;
  const daily = Number((env as unknown as { SLOT_DAILY_EMAILS?: string }).SLOT_DAILY_EMAILS);
  return {
    core: cms.core,
    mailer: cms.mailer,
    mailEnabled: cms.mailEnabled,
    origin: cms.origin,
    dashOrigin: cms.dashOrigin,
    dailyEmails: Number.isInteger(daily) && daily > 0 ? daily : undefined,
  };
}
