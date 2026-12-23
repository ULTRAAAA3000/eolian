import { cleanFields, CoreError, FORM_NAME, type Core } from '@eolian/core';
import { clientKey, consume, type RateLimitPolicy } from '../doctor/rate-limit';
import type { KeyValueStore } from '../doctor/store';
import type { Mailer } from '../waitlist/mailer';
import { renderFormLimitNotice, renderFormNotification } from './email';
import { sendWebhook } from './webhook';

/**
 * Public form endpoint: POST /f/<site slug>/<form name>. Called from the site's own pages
 * (another origin), so CORS is open; abuse is handled with a honeypot, size caps, rate limits
 * and by only ever mailing the owner's verified Google address. The owner may add a webhook.
 */

export interface FormDeps {
  core: Core;
  origin: string;
  /** Where the dashboard lives. Default: origin. */
  dashOrigin?: string;
  store: KeyValueStore;
  mailer: Mailer;
  /** Used for the owner's webhook. */
  fetch?: typeof fetch;
  now?: () => number;
}

const MAX_BODY = 24_000;
const PER_VISITOR: RateLimitPolicy = { scope: 'form-visitor', limit: 5, windowSeconds: 600 };
const PER_SITE: RateLimitPolicy = { scope: 'form-site', limit: 60, windowSeconds: 3600 };
const EMAILS_PER_SITE: RateLimitPolicy = { scope: 'form-mail', limit: 20, windowSeconds: 3600 };
const HOOKS_PER_SITE: RateLimitPolicy = { scope: 'form-hook', limit: 60, windowSeconds: 3600 };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, accept',
  'access-control-max-age': '86400',
};

const wantsJson = (r: Request) =>
  /json/i.test(r.headers.get('accept') ?? '') && !/html/i.test(r.headers.get('accept') ?? '');

function reply(request: Request, status: number, message: string, ok: boolean): Response {
  if (wantsJson(request)) {
    return new Response(JSON.stringify({ ok, message }), {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...CORS,
      },
    });
  }
  const title = ok ? 'Thank you' : 'Not sent';
  const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><body style="font:18px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem"><h1 style="font-weight:500">${title}</h1><p>${esc(message)}</p><p><a href="javascript:history.back()">Go back</a></p></body></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex',
        ...CORS,
      },
    },
  );
}

async function readFields(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BODY) return null;
  const type = request.headers.get('content-type') ?? '';
  try {
    if (/application\/json/i.test(type)) {
      const text = await request.text();
      if (text.length > MAX_BODY) return null;
      const v = JSON.parse(text);
      return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : null;
    }
    if (/application\/x-www-form-urlencoded/i.test(type)) {
      const text = await request.text();
      if (text.length > MAX_BODY) return null;
      return Object.fromEntries(new URLSearchParams(text));
    }
    if (/multipart\/form-data/i.test(type)) {
      const form = await request.formData();
      const out: Record<string, unknown> = {};
      for (const [k, v] of form.entries()) if (typeof v === 'string') out[k] = v;
      return out;
    }
  } catch {
    return null;
  }
  return null;
}

const EMAIL = /^[^@\s<>,;]{1,64}@[^@\s<>,;]{1,255}$/;

const SECRET_NAME =
  /(?<![a-z])(?:password|passwd|pwd|passcode|heslo|cvv2?|cvc2?|card[\s_-]*(?:number|num)|cc[\s_-]*num(?:ber)?|(?:seed|recovery|mnemonic)[\s_-]*(?:phrase|words)|private[\s_-]*key)(?![a-z])|пароль/i;

/** The check digit every payment card number carries. */
function isCardNumber(value: string): boolean {
  if (!/^\s*[3-6](?:[ -]?\d){14,15}\s*$/.test(value)) return false;
  const digits = value.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const d = Number(digits[digits.length - 1 - i]) * (i % 2 ? 2 : 1);
    sum += d > 9 ? d - 9 : d;
  }
  return sum % 10 === 0;
}

/** A filled field that is named like a secret, or holds a payment card number. */
export const asksForSecrets = (fields: Record<string, string>): boolean =>
  Object.entries(fields).some(
    ([name, value]) => value.trim() !== '' && (SECRET_NAME.test(name) || isCardNumber(value)),
  );

export async function handleSubmission(
  request: Request,
  slug: string,
  form: string,
  d: FormDeps,
): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST')
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { allow: 'POST, OPTIONS', ...CORS },
    });
  if (!FORM_NAME.test(form)) return reply(request, 404, 'This form does not exist.', false);

  const site = await d.core.getSiteBySlug(slug);
  const now = (d.now ?? Date.now)();
  if (
    !site ||
    site.status === 'suspended' ||
    !site.liveCommitId ||
    (site.expiresAt !== null && site.expiresAt <= now)
  ) {
    return reply(request, 404, 'This form does not exist.', false);
  }
  // Spec 7.4: no forms before the site is claimed (anonymous sites are a spam and phishing risk).
  if (site.status !== 'claimed')
    return reply(
      request,
      403,
      'This site has not been claimed by its owner yet, so forms are switched off.',
      false,
    );

  const visitor = clientKey(request);
  if (
    !(await consume(d.store, `${visitor}:${site.id}`, PER_VISITOR, now)).allowed ||
    !(await consume(d.store, site.id, PER_SITE, now)).allowed
  ) {
    return reply(request, 429, 'Too many messages. Please try again later.', false);
  }

  const raw = await readFields(request);
  if (!raw) return reply(request, 400, 'The message could not be read or is too large.', false);
  // Honeypot: bots fill every field. Pretend it worked so they do not adapt.
  if (typeof raw._gotcha === 'string' && raw._gotcha.trim() !== '')
    return reply(request, 200, 'Your message was sent.', true);

  const fields = cleanFields(raw);
  if (Object.keys(fields).length === 0) return reply(request, 400, 'The form was empty.', false);
  // Refused before anything is stored or passed on: a form here is never a place for secrets.
  if (asksForSecrets(fields))
    return reply(
      request,
      400,
      'Do not send passwords, card numbers or wallet recovery phrases through this form. Nothing was saved.',
      false,
    );

  let sub: Awaited<ReturnType<Core['recordSubmission']>>;
  try {
    sub = await d.core.recordSubmission(site.id, form, fields);
  } catch (e) {
    if (!(e instanceof CoreError) || e.code !== 'limit') throw e;
    return reply(request, 429, 'This form cannot take more messages right now.', false);
  }

  // Spam is kept for the owner to look at, but notifies nobody. The sender is not told.
  // A withdrawal from a contract (Warden's page) counts from when it is sent: it is never set aside silently.
  if (sub.spam && form !== 'withdrawal') return reply(request, 200, 'Your message was sent.', true);
  const settings = await d.core.getFormSettings(site.id);
  const dashboardUrl = `${d.dashOrigin ?? d.origin}/dashboard/${site.id}`;

  const owner = await d.core.ownerEmail(site.id);
  // Tell the owner before and when the monthly allowance runs out: after that, messages are lost.
  const usage = sub.usage;
  if (
    owner &&
    usage &&
    (usage.used === Math.floor(usage.limit * 0.8) || usage.used === usage.limit)
  ) {
    const notice = renderFormLimitNotice({
      used: usage.used,
      limit: usage.limit,
      planUrl: `${d.dashOrigin ?? d.origin}/dashboard/account/pro`,
      siteUrl: d.origin,
    });
    await d.mailer.send({
      ...notice,
      to: owner,
      idempotencyKey: `form-limit-${usage.accountId}-${usage.month}-${usage.used}`,
    });
  }
  const to = settings.notifyEmail ? owner : null;
  if (to && (await consume(d.store, site.id, EMAILS_PER_SITE, now)).allowed) {
    const mail = renderFormNotification({
      siteName: site.name,
      form,
      fields,
      dashboardUrl,
      siteUrl: d.origin,
    });
    const replyTo = Object.entries(fields)
      .find(([k, v]) => /^e-?mail$/i.test(k) && EMAIL.test(v.trim()))?.[1]
      .trim();
    const sent = await d.mailer.send({ ...mail, to, replyTo, idempotencyKey: `form-${sub.id}` });
    if (sent.status === 'sent') await d.core.markNotified(sub.id);
  }
  if (settings.webhookUrl && (await consume(d.store, site.id, HOOKS_PER_SITE, now)).allowed) {
    await sendWebhook(d.fetch ?? fetch, settings.webhookUrl, {
      siteName: site.name,
      form,
      fields,
      dashboardUrl,
    });
  }
  return reply(request, 200, 'Your message was sent.', true);
}
