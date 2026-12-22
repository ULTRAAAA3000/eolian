import type { RenderedEmail } from './email/layout';

export interface MailMessage extends RenderedEmail {
  to: string;
  /** Absolute https URL for one-click unsubscribe (RFC 8058). Omit for transactional mail. */
  unsubscribeUrl?: string;
  /** Overrides the configured reply-to (for example the visitor who filled in a form). */
  replyTo?: string;
  /** Resend de-duplicates retries carrying the same key for 24 hours. */
  idempotencyKey: string;
}

export type SendResult =
  | { status: 'sent'; id?: string }
  | { status: 'skipped'; reason: 'no_api_key' }
  /** `final`: the address or the message is at fault, so another provider must not retry it. */
  | { status: 'failed'; reason: string; final?: boolean };

export interface Mailer {
  send(message: MailMessage): Promise<SendResult>;
}

export interface ResendConfig {
  apiKey: string | undefined;
  from: string;
  replyTo?: string;
  /** Overridable for tests. */
  fetchImpl?: typeof fetch;
}

/**
 * Resend over plain HTTP (no SDK). Without an API key nothing is sent and the caller
 * is told so: signups are still stored and can be sent later via the flush endpoint.
 */
export function createResendMailer(config: ResendConfig): Mailer {
  return {
    async send(message) {
      if (!config.apiKey) return { status: 'skipped', reason: 'no_api_key' };
      const doFetch = config.fetchImpl ?? fetch;
      try {
        const res = await doFetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.apiKey}`,
            'content-type': 'application/json',
            'idempotency-key': message.idempotencyKey,
          },
          body: JSON.stringify({
            from: config.from,
            to: [message.to],
            reply_to: message.replyTo ?? config.replyTo,
            subject: message.subject,
            html: message.html,
            text: message.text,
            headers: message.unsubscribeUrl
              ? {
                  'List-Unsubscribe': `<${message.unsubscribeUrl}>`,
                  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
                }
              : undefined,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          // Never log the recipient or the body of the request, only Resend's error.
          const detail = (await res.text().catch(() => '')).slice(0, 300);
          return { status: 'failed', reason: `resend_http_${res.status} ${detail}`.trim() };
        }
        const json = (await res.json().catch(() => ({}))) as { id?: string };
        return { status: 'sent', id: json.id };
      } catch (error) {
        return { status: 'failed', reason: error instanceof Error ? error.message : 'unknown' };
      }
    },
  };
}
