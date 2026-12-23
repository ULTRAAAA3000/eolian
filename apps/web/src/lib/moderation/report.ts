import { CoreError, parseSiteAddress, type Core, type ReportCategory } from '@eolian/core';
import { verifyTurnstile } from '../auth/turnstile';
import { clientKey, consume, type RateLimitPolicy } from '../doctor/rate-limit';
import type { KeyValueStore } from '../doctor/store';
import type { Mailer } from '../waitlist/mailer';
import { renderReportNotification } from './email';

export interface ReportDeps {
  core: Core;
  origin: string;
  sitesDomain: string;
  store: KeyValueStore;
  mailer: Mailer;
  /** Where new reports are announced. Unset: they only appear in the admin panel. */
  abuseEmail?: string;
  /** Required when Turnstile is configured. */
  turnstileSecret?: string;
  now?: () => number;
}

export type ReportOutcome = { ok: true } | { ok: false; status: number; message: string };

const PER_VISITOR: RateLimitPolicy = { scope: 'report', limit: 5, windowSeconds: 3600 };
const MAILS: RateLimitPolicy = { scope: 'report-mail', limit: 20, windowSeconds: 3600 };
const EMAIL = /^[^@\s<>,;]{1,64}@[^@\s<>,;]{1,255}$/;

const field = (form: FormData, k: string) => {
  const v = form.get(k);
  return typeof v === 'string' ? v.trim() : '';
};

const hex = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

/** Accepts a public abuse report from the /report form. */
export async function handleReport(
  request: Request,
  form: FormData,
  d: ReportDeps,
): Promise<ReportOutcome> {
  const fail = (status: number, message: string): ReportOutcome => ({ ok: false, status, message });
  const now = (d.now ?? Date.now)();
  const visitor = clientKey(request);
  if (!(await consume(d.store, visitor, PER_VISITOR, now)).allowed) {
    return fail(429, `Too many reports from your network. Write to hello@eolian.app instead.`);
  }
  if (
    d.turnstileSecret &&
    !(await verifyTurnstile({
      secret: d.turnstileSecret,
      token: field(form, 'cf-turnstile-response'),
      ip: request.headers.get('cf-connecting-ip'),
    }))
  ) {
    return fail(400, 'The bot check did not pass. Please try again.');
  }
  const email = field(form, 'email');
  if (email && !EMAIL.test(email)) return fail(400, 'That email address does not look right.');

  const address = field(form, 'site');
  const where = parseSiteAddress(address, d.sitesDomain);
  let site = null;
  if (where && 'slug' in where) site = await d.core.getSiteBySlug(where.slug);
  else if (where) {
    const id = await d.core.siteIdForHostname(where.hostname);
    site = id
      ? await d.core.getSite(id).catch(() => null)
      : await d.core.siteForExternalHost(where.hostname);
  }
  if (!site) {
    return fail(404, 'We could not find an Eolian site at that address. Paste the full link.');
  }

  const category = field(form, 'category');
  const details = field(form, 'details');
  const ipHash = hex(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`report:${visitor}`)),
  ).slice(0, 32);
  try {
    const r = await d.core.moderation.createReport({
      site,
      category,
      details,
      email,
      pageUrl: address,
      ipHash,
    });
    if (!r.duplicate && d.abuseEmail && (await consume(d.store, 'all', MAILS, now)).allowed) {
      const mail = renderReportNotification({
        slug: site.slug,
        category: category as ReportCategory,
        details,
        adminUrl: `${d.origin}/admin/moderation`,
        siteUrl: d.origin,
      });
      await d.mailer.send({ ...mail, to: d.abuseEmail, idempotencyKey: `report-${r.id}` });
    }
  } catch (e) {
    if (e instanceof CoreError) return fail(400, e.message);
    throw e;
  }
  return { ok: true };
}
