/**
 * Cloudflare Email Sending through the Workers `send_email` binding.
 * https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
 */
import type { Mailer } from '../waitlist/mailer';

type Address = string | { email: string; name: string };

export interface SendEmailBinding {
  send(message: {
    from: Address;
    to: string;
    subject: string;
    html: string;
    text: string;
    replyTo?: string;
    headers?: Record<string, string>;
  }): Promise<{ messageId?: string }>;
}

/** Errors that are about this address or this message, whoever sends it. */
const FINAL = new Set([
  'E_RECIPIENT_SUPPRESSED',
  'E_VALIDATION_ERROR',
  'E_FIELD_MISSING',
  'E_CONTENT_TOO_LARGE',
]);

/** "Name <a@b.c>" as the binding wants it. */
function address(value: string): Address {
  const m = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(value);
  if (!m) return value;
  const name = m[1]!.replace(/^"|"$/g, '');
  return name ? { name, email: m[2]! } : m[2]!;
}

export function createCloudflareMailer(binding: SendEmailBinding, from: string): Mailer {
  return {
    async send(message) {
      try {
        const res = await binding.send({
          from: address(from),
          to: message.to,
          subject: message.subject,
          html: message.html,
          text: message.text,
          // Left out, not undefined: the binding checks every key it is given.
          ...(message.replyTo && { replyTo: message.replyTo }),
          ...(message.unsubscribeUrl && {
            headers: {
              'List-Unsubscribe': `<${message.unsubscribeUrl}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          }),
        });
        return { status: 'sent', id: res?.messageId };
      } catch (error) {
        // The code only: Cloudflare's messages may quote the recipient, and this is logged.
        const code = (error as { code?: unknown } | null)?.code;
        const known = typeof code === 'string' ? code : 'unknown';
        return { status: 'failed', reason: `cloudflare_${known}`, final: FINAL.has(known) };
      }
    },
  };
}
