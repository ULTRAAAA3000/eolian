/**
 * Which providers carry booking mail: Cloudflare Email Sending when the Worker has the binding,
 * with Resend behind it; Resend alone otherwise. Used by both Workers, hence no web-only imports.
 */
import { createResendMailer, type Mailer } from '../waitlist/mailer';
import { createCloudflareMailer, type SendEmailBinding } from './cloudflare-mailer';

/**
 * Included in Workers Paid are 3000 emails a month, then $0.35 per 1000, so a full day every day
 * costs about $2 a month. Cloudflare also has its own daily quota, small for new accounts.
 */
export const CLOUDFLARE_DAILY_EMAILS = 300;
/** Free Resend allows 100 a day, and sign-in and forms need some of them. */
export const RESEND_DAILY_EMAILS = 80;

export interface SlotMailEnv {
  EMAIL?: SendEmailBinding;
  RESEND_API_KEY?: string;
  WAITLIST_FROM?: string;
  SLOT_DAILY_EMAILS?: string;
}

export interface SlotMail {
  mailer: Mailer;
  /** Tried when the first provider cannot send, within Resend's own budget. */
  backup?: Mailer;
  dailyEmails: number;
}

/** Null when neither provider is set up: then nothing can be confirmed. */
export function slotMail(env: SlotMailEnv): SlotMail | null {
  const from = env.WAITLIST_FROM || 'Eolian <hello@eolian.app>';
  const resend = env.RESEND_API_KEY
    ? createResendMailer({ apiKey: env.RESEND_API_KEY, from })
    : undefined;
  const cloudflare = env.EMAIL ? createCloudflareMailer(env.EMAIL, from) : undefined;
  const mailer = cloudflare ?? resend;
  if (!mailer) return null;
  const daily = Number(env.SLOT_DAILY_EMAILS);
  return {
    mailer,
    backup: cloudflare ? resend : undefined,
    dailyEmails:
      Number.isInteger(daily) && daily > 0
        ? daily
        : cloudflare
          ? CLOUDFLARE_DAILY_EMAILS
          : RESEND_DAILY_EMAILS,
  };
}
