/**
 * The public API of Quote, used by the widget on published sites (another origin) and by the
 * pages under /quote. No cookies are read, so CORS is open. Abuse is bounded by the honeypot,
 * per-visitor and per-address quotas in D1, confirmation by email, size limits on everything and
 * the mail budget.
 */
import {
  chosen,
  CoreError,
  isOnline,
  estimate,
  formatMoney,
  paymentCode,
  PHOTO_LIMITS,
  QUOTE_CAPS,
  type QuoteConfig,
  type QuoteRequest,
  type QuoteSite,
  type Site,
} from '@eolian/core';
import qrcode from 'qrcode-generator';
import { clientKey } from '../doctor/rate-limit';
import { pickLang, siteLang, type Lang } from '../slot/lang';
import type { NotifyDeps } from '../slot/notify';
import { mailClient, mailQuoteOwner } from './notify';
import { problemText } from './problems';

export interface QuoteDeps extends NotifyDeps {
  /** False when no mail is set up: then nothing can be confirmed. */
  mailEnabled: boolean;
  now?: () => number;
}

const MAX_BODY = 12_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const REQUESTS_PER_VISITOR_HOUR = 5;
const REQUESTS_PER_VISITOR_DAY = 12;
const CONFIRMS_PER_ADDRESS_DAY = 4;
const PHOTOS_PER_VISITOR_HOUR = 24;
const ACTIONS_PER_VISITOR_HOUR = 60;
const QUESTIONS_PER_REQUEST_DAY = 5;

const CLOSED = 'Price requests are not available here right now.';
const GONE = 'This link is not valid any more.';
const BUSY = 'Too many requests. Please try again later.';
const STALE = 'This quote has changed or is no longer open. Please read it again.';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-upload-key',
  'access-control-max-age': '86400',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      'x-content-type-options': 'nosniff',
      ...CORS,
    },
  });
const problem = (status: number, message: string, lang: Lang = 'en') =>
  json(status, { ok: false, message: problemText(message, lang) });

const STATUS = { invalid: 400, not_found: 404, conflict: 409, limit: 429, blocked: 403 } as const;

async function hashed(value: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(d).slice(0, 12), (x) => x.toString(16).padStart(2, '0')).join(
    '',
  );
}

/** One mailbox has many spellings ("ann+1@", and dots at Gmail); a quota must see just one. */
function mailbox(email: string): string {
  const [local = '', domain = ''] = email.toLowerCase().split('@');
  const base = local.split('+')[0]!;
  return /^(gmail|googlemail)\.com$/.test(domain)
    ? `${base.replaceAll('.', '')}@gmail.com`
    : `${base}@${domain}`;
}

/** The body, never more than `max` bytes of it, whatever the headers claim. Null when larger. */
async function readBytes(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  if (!request.body) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  // JSON only: it cannot be sent from another site's plain HTML form.
  if (!/^application\/json/i.test(request.headers.get('content-type') ?? '')) return null;
  const bytes = await readBytes(request, MAX_BODY);
  if (!bytes) return null;
  try {
    const v = JSON.parse(new TextDecoder().decode(bytes));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** A site whose owner still has the extension and which is not expired or suspended. */
async function ownedSite(d: Pick<QuoteDeps, 'core' | 'now'>, site: Site | null): Promise<boolean> {
  const now = (d.now ?? Date.now)();
  if (
    !site ||
    site.status !== 'claimed' ||
    !site.accountId ||
    !isOnline(site) ||
    (site.expiresAt !== null && site.expiresAt <= now)
  )
    return false;
  return (await d.core.listExtensionConnections(site.accountId)).some(
    (c) => c.extensionId === 'quote',
  );
}

/** A site that may take new requests right now. */
export async function openQuote(
  d: Pick<QuoteDeps, 'core' | 'now'>,
  site: Site | null,
): Promise<QuoteSite | null> {
  if (!(await ownedSite(d, site))) return null;
  const q = await d.core.getQuoteSite(site!.id);
  return q?.enabled ? q : null;
}

/** What the form needs. Prices stay on the server; only the counted range is shown. */
const publicConfig = (c: QuoteConfig) => ({
  jobs: c.jobs.map((j) => ({
    id: j.id,
    name: j.name,
    description: j.description,
    unit: j.unit,
    minSize: j.minSize,
    maxSize: j.maxSize,
    onRequest: j.onRequest,
    options: j.options.map(({ id, name }) => ({ id, name })),
  })),
});

function rangeText(range: { low: number; high: number } | null, currency: string, lang: Lang) {
  if (!range) return '';
  const [low, high] = [range.low, range.high].map((v) => formatMoney(v, currency, lang));
  return low === high ? low! : `${low} – ${high}`;
}

async function makeRequest(
  d: QuoteDeps,
  site: Site,
  config: QuoteConfig,
  body: Record<string, unknown>,
  visitor: string,
  lang: Lang,
): Promise<Response> {
  // Honeypot: pretend it worked, so that bots do not adapt.
  if (typeof body._gotcha === 'string' && body._gotcha.trim() !== '')
    return json(200, { ok: true });
  if (!d.mailEnabled) return problem(503, CLOSED, lang);
  if (
    !(await d.core.takeQuota(`qip:${visitor}`, REQUESTS_PER_VISITOR_HOUR, HOUR)) ||
    !(await d.core.takeQuota(`qipd:${visitor}`, REQUESTS_PER_VISITOR_DAY, DAY))
  )
    return problem(429, BUSY, lang);

  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const { request, token, uploadKey } = await d.core.requestQuote(site.id, config, {
    job: body.job,
    size: body.size,
    options: body.options,
    name: str(body.name),
    email: str(body.email),
    phone: str(body.phone),
    description: str(body.description),
    lang,
  });
  const address = await hashed(mailbox(request.email));
  const sent =
    (await d.core.takeQuota(`to:${address}`, CONFIRMS_PER_ADDRESS_DAY, DAY)) &&
    (await mailClient(d, site, request, 'confirm', token));
  if (!sent) {
    await d.core.deleteQuoteRequest(site.id, request.id);
    return problem(
      503,
      'The confirmation email could not be sent. Please try later or contact the business directly.',
      lang,
    );
  }
  return json(200, { ok: true, upload: uploadKey });
}

/** GET /api/quote/<site>[/estimate], POST /api/quote/<site>/(request|photo) */
export async function handleQuote(
  request: Request,
  slug: string,
  op: string,
  d: QuoteDeps,
): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  const asked = url.searchParams.get('lang');
  const site = /^[a-z0-9-]{1,80}$/.test(slug) ? await d.core.getSiteBySlug(slug) : null;
  const q = await openQuote(d, site);
  if (!site || !q) return problem(404, CLOSED, pickLang(asked));
  let lang = pickLang(asked);
  try {
    if (op === '' && request.method === 'GET') {
      lang = pickLang(asked, await siteLang(d.core, site.id));
      await d.core.noteExternalSeen(site, request.headers.get('origin'));
      return json(200, {
        ok: true,
        lang,
        business: site.name,
        available: d.mailEnabled,
        maxPhotos: PHOTO_LIMITS.perRequest,
        ...publicConfig(q.config),
      });
    }
    if (op === 'estimate' && request.method === 'GET') {
      const choice = chosen(q.config, {
        job: url.searchParams.get('job'),
        size: url.searchParams.get('size'),
        options: url.searchParams.get('options')?.split(',') ?? [],
      });
      return json(200, {
        ok: true,
        range: rangeText(estimate(choice), q.config.currency, lang),
      });
    }
    if (op === 'request' && request.method === 'POST') {
      const body = await readJson(request);
      if (!body) return problem(400, 'The request could not be read.', lang);
      lang = pickLang(body.lang, await siteLang(d.core, site.id));
      return await makeRequest(d, site, q.config, body, await hashed(clientKey(request)), lang);
    }
    if (op === 'photo' && request.method === 'POST') {
      // A type a plain HTML form cannot send, so it needs a preflight.
      if (!/^image\/(jpeg|png|webp)$/i.test(request.headers.get('content-type') ?? ''))
        return problem(400, 'Send JPEG, PNG or WebP photos.', lang);
      const visitor = await hashed(clientKey(request));
      if (!(await d.core.takeQuota(`qph:${visitor}`, PHOTOS_PER_VISITOR_HOUR, HOUR)))
        return problem(429, BUSY, lang);
      const bytes = await readBytes(request, PHOTO_LIMITS.bytes);
      if (!bytes) return problem(413, 'A photo can be at most 1.5 MB.', lang);
      await d.core.addQuotePhoto(site.id, request.headers.get('x-upload-key') ?? '', bytes);
      return json(200, { ok: true });
    }
    return problem(404, 'Not found.', lang);
  } catch (e) {
    if (e instanceof CoreError) return problem(STATUS[e.code] ?? 400, e.message, lang);
    throw e;
  }
}

/** The dark squares of a payment code, row by row. */
export function qrRows(text: string): string[] {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, y) =>
    Array.from({ length: n }, (_, x) => (qr.isDark(y, x) ? '1' : '0')).join(''),
  );
}

/** What the client's page shows. The owner's draft never leaves the server. */
function shown(r: QuoteRequest, site: Site, now: number, lang: Lang) {
  const money = (v: number, currency = r.currency) => formatMoney(v, currency, lang);
  const agreed = r.status === 'accepted' || r.status === 'done';
  const s = r.sent && r.status !== 'new' && r.status !== 'pending' ? r.sent : null;
  const stages = s
    ? (s.stages.length ? s.stages : [{ name: '', percent: 100, amount: s.total }]).map((x, i) => ({
        name: x.name,
        amount: money(x.amount, s.currency),
        minor: x.amount,
        paid: !!r.paid[String(i)],
      }))
    : [];
  const due = agreed ? stages.find((x) => !x.paid) : undefined;
  const code = due && s?.payTo ? paymentCode(s.payTo, due.minor, s.currency, r.number) : null;
  return {
    number: r.number,
    business: site.name,
    status:
      r.status === 'pending' && r.createdAt <= now - QUOTE_CAPS.pendingMs ? 'expired' : r.status,
    work: r.jobName,
    size: r.unit ? `${r.size} ${r.unit}` : '',
    options: r.options,
    description: r.description,
    range: rangeText(r.low === null ? null : { low: r.low, high: r.high! }, r.currency, lang),
    revision: r.revision,
    quote: s
      ? {
          lines: s.lines.map((l) => ({
            label: l.label,
            qty: l.unit || l.qty !== 1 ? `${l.qty}${l.unit ? ` ${l.unit}` : ''}` : '',
            total: money(Math.round(l.qty * l.price), s.currency),
          })),
          total: money(s.total, s.currency),
          note: s.note,
          validUntil: new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, {
            dateStyle: 'long',
            timeZone: 'UTC',
          }).format(new Date(`${s.validUntil}T00:00:00Z`)),
          expired: r.status === 'sent' && s.expiresAt <= now,
          stages: s.stages.length
            ? stages.map((x) => ({ name: x.name, amount: x.amount, paid: x.paid }))
            : [],
        }
      : null,
    pay:
      due && s?.payTo
        ? {
            payee: s.payTo.payee,
            iban: s.payTo.iban.replace(/(.{4})/g, '$1 ').trim(),
            amount: due.amount,
            reference: String(r.number),
            qr: code ? qrRows(code) : null,
          }
        : null,
    paidAll: agreed && stages.length > 0 && !due,
    messages: r.messages.map((m) => ({ from: m.from, text: m.text })),
    canReview: r.status === 'done' && !r.review,
    reviewed: !!r.review,
  };
}

/** POST /api/quote/view: everything a client can do with the link from their email. */
export async function handleView(request: Request, d: QuoteDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return problem(405, 'Method not allowed.');
  const body = await readJson(request);
  if (!body) return problem(400, 'The request could not be read.');
  const now = (d.now ?? Date.now)();
  const visitor = await hashed(clientKey(request));
  if (!(await d.core.takeQuota(`qact:${visitor}`, ACTIONS_PER_VISITOR_HOUR, HOUR)))
    return problem(429, BUSY, pickLang(body.lang));

  const token = typeof body.token === 'string' ? body.token : '';
  let r = await d.core.quoteByToken(token);
  const lang = pickLang(r?.lang, body.lang);
  const site = r ? await d.core.getSite(r.siteId).catch(() => null) : null;
  // A form that was switched off still honours the quotes already made.
  if (!r || !site || !(await ownedSite(d, site))) return problem(404, GONE, lang);
  const reload = async () => (r = (await d.core.getQuoteRequest(site.id, r!.id))!);

  try {
    switch (body.action) {
      case 'view':
        // The owner is told about opened quotes, so only a person's page view counts.
        await d.core.markQuoteOpened(r.id);
        break;
      case 'confirm':
        if (await d.core.confirmQuoteRequest(r)) {
          await reload();
          await mailQuoteOwner(d, site, r, 'new');
        } else await reload();
        break;
      case 'accept':
      case 'decline': {
        const accept = body.action === 'accept';
        if (!(await d.core.answerQuote(r.id, Number(body.revision), accept)))
          return problem(409, STALE, lang);
        await reload();
        await mailQuoteOwner(d, site, r, accept ? 'accepted' : 'declined');
        if (accept) await mailClient(d, site, r, 'accepted', token);
        break;
      }
      case 'question': {
        if (r.status === 'pending') return problem(409, STALE, lang);
        if (!(await d.core.takeQuota(`qq:${r.id}`, QUESTIONS_PER_REQUEST_DAY, DAY)))
          return problem(429, BUSY, lang);
        const text = typeof body.text === 'string' ? body.text : '';
        await d.core.addQuoteMessage(r.id, 'client', text);
        await reload();
        await mailQuoteOwner(d, site, r, 'question', r.messages.at(-1)!.text);
        break;
      }
      case 'review':
        await d.core.reviewQuote(
          r.id,
          Number(body.rating),
          typeof body.text === 'string' ? body.text : '',
          body.public === true,
        );
        await reload();
        break;
      default:
        return problem(400, 'Unknown action.');
    }
  } catch (e) {
    if (e instanceof CoreError) return problem(STATUS[e.code] ?? 400, e.message, lang);
    throw e;
  }
  return json(200, { ok: true, lang, request: shown(r, site, now, lang) });
}
