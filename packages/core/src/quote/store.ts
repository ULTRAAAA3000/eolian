/**
 * Quote: requests from a site's visitors and the quotes sent back.
 *
 * Rules that must stay true:
 *  - a request reaches the owner only after the visitor confirms from their mailbox;
 *  - the client sees `sent`, never the owner's draft, and can accept only the revision shown;
 *  - a state changes by one conditional UPDATE, never by check-then-write;
 *  - link tokens and upload keys are stored hashed.
 */
import { plainLabel, unlinked } from '../booking/config';
import { addDays, localDate, zonedToUtc } from '../booking/time';
import type { CanonDoc } from '../canon/doc';
import { CoreError } from '../errors';
import { sha256Hex } from '../hash';
import type { BlobStore, Runtime, SqlDatabase } from '../ports';
import {
  chosen,
  draftLines,
  estimate,
  linesTotal,
  quantity,
  QUOTE_LIMITS,
  quoteWithFacts,
  stageAmounts,
  toMinor,
  validateQuoteConfig,
  type QuoteConfig,
  type QuoteLine,
} from './config';
import { cleanPhoto, PHOTO_LIMITS, type PhotoKind } from './photo';
import { validatePayTo, type PayTo } from './pay';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const QUOTE_CAPS = {
  pendingPerSite: 30,
  openPerEmail: 3,
  perSiteMonth: 500,
  /** Photos can be added this long after the request was made. */
  uploadMs: 30 * 60_000,
  /** An unconfirmed request is deleted after this. */
  pendingMs: DAY,
  /** Requests that led nowhere. */
  keepMs: 180 * DAY,
  /** Accepted work, counted from the last change. */
  keepWorkMs: 365 * DAY,
  messages: 10,
  /** The owner hears about an opened, unanswered quote after this. */
  silentMs: 3 * DAY,
} as const;

export type QuoteStatus = 'pending' | 'new' | 'sent' | 'accepted' | 'declined' | 'done';

export interface QuoteDraft {
  lines: QuoteLine[];
  note: string;
}

export interface SentQuote extends QuoteDraft {
  total: number;
  currency: string;
  /** Last day it can be accepted, in the business's zone. */
  validUntil: string;
  expiresAt: number;
  stages: { name: string; percent: number; amount: number }[];
  payTo: PayTo | null;
}

export interface QuoteMessage {
  from: 'client' | 'owner';
  text: string;
  at: number;
}

export interface QuotePhoto {
  id: string;
  kind: PhotoKind;
  size: number;
}

export interface QuoteRequest {
  id: string;
  siteId: string;
  number: number;
  status: QuoteStatus;
  jobName: string;
  size: number;
  unit: string;
  options: string[];
  name: string;
  email: string;
  phone: string;
  description: string;
  lang: string;
  currency: string;
  low: number | null;
  high: number | null;
  draft: QuoteDraft;
  sent: SentQuote | null;
  revision: number;
  /** Stage index to the time the owner marked it paid. */
  paid: Record<string, number>;
  messages: QuoteMessage[];
  openedAt: number | null;
  answeredAt: number | null;
  review: { rating: number; text: string; public: boolean; at: number } | null;
  createdAt: number;
  updatedAt: number;
}

interface Row {
  id: string;
  site_id: string;
  number: number;
  status: QuoteStatus;
  job_name: string;
  size: number;
  unit: string;
  options: string;
  name: string;
  email: string;
  phone: string;
  description: string;
  lang: string;
  currency: string;
  low: number | null;
  high: number | null;
  draft: string;
  sent: string | null;
  revision: number;
  paid: string;
  messages: string;
  opened_at: number | null;
  answered_at: number | null;
  review: string | null;
  created_at: number;
  updated_at: number;
}

const toRequest = (r: Row): QuoteRequest => ({
  id: r.id,
  siteId: r.site_id,
  number: r.number,
  status: r.status,
  jobName: r.job_name,
  size: r.size,
  unit: r.unit,
  options: JSON.parse(r.options) as string[],
  name: r.name,
  email: r.email,
  phone: r.phone,
  description: r.description,
  lang: r.lang,
  currency: r.currency,
  low: r.low,
  high: r.high,
  draft: JSON.parse(r.draft) as QuoteDraft,
  sent: r.sent ? (JSON.parse(r.sent) as SentQuote) : null,
  revision: r.revision,
  paid: JSON.parse(r.paid) as Record<string, number>,
  messages: JSON.parse(r.messages) as QuoteMessage[],
  openedAt: r.opened_at,
  answeredAt: r.answered_at,
  review: r.review ? (JSON.parse(r.review) as QuoteRequest['review']) : null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface QuoteSite {
  config: QuoteConfig;
  /** A change an agent asked for that the owner has not accepted yet. */
  proposed: QuoteConfig | null;
  /** Written by the owner only; no tool can change it. */
  payTo: PayTo | null;
  enabled: boolean;
  updatedAt: number;
}

const EMAIL = /^[^@\s<>,;"'()\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/i;

/** Long free text from a person: no control characters but newlines. */
export function longText(value: unknown, max: number): string {
  const s = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/(?!\n)\p{Cc}/gu, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (s.length > max) throw new CoreError('invalid', `That text is longer than ${max} characters.`);
  return s;
}

const photoKey = (siteId: string, requestId: string, id: string) =>
  `quote/${siteId}/${requestId}/${id}`;

export function createQuote(
  db: SqlDatabase,
  rt: Runtime,
  blobs: BlobStore,
  canonOf?: (siteId: string) => Promise<{ doc: CanonDoc } | null>,
) {
  const newSecret = () => {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  };
  const hash = (t: string) => sha256Hex(new TextEncoder().encode(t));

  // ---- settings ---------------------------------------------------------------------------

  async function getQuoteSite(siteId: string): Promise<QuoteSite | null> {
    const r = await db
      .prepare(
        `SELECT config, proposed, pay_to, enabled, updated_at FROM quote_sites WHERE site_id = ?`,
      )
      .bind(siteId)
      .first<{
        config: string;
        proposed: string | null;
        pay_to: string | null;
        enabled: number;
        updated_at: number;
      }>();
    if (!r) return null;
    const linked = (r.config + (r.proposed ?? '')).includes('"priceFact"');
    const canon = linked ? await canonOf?.(siteId) : null;
    const read = (raw: string) => {
      const c = JSON.parse(raw) as QuoteConfig;
      return canon ? quoteWithFacts(c, canon.doc, rt.now()) : c;
    };
    return {
      config: read(r.config),
      proposed: r.proposed ? read(r.proposed) : null,
      payTo: r.pay_to ? (JSON.parse(r.pay_to) as PayTo) : null,
      enabled: r.enabled === 1,
      updatedAt: r.updated_at,
    };
  }

  /** The owner's own save. Drops an open proposal: it was made against the old settings. */
  async function saveQuoteConfig(siteId: string, input: unknown): Promise<QuoteConfig> {
    const config = validateQuoteConfig(input);
    await db
      .prepare(
        `INSERT INTO quote_sites (site_id, config, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (site_id) DO UPDATE SET config = ?2, proposed = NULL, updated_at = ?3`,
      )
      .bind(siteId, JSON.stringify(config), rt.now())
      .run();
    return config;
  }

  async function proposeQuoteConfig(siteId: string, input: unknown): Promise<QuoteConfig> {
    const config = validateQuoteConfig(input);
    await db
      .prepare(`UPDATE quote_sites SET proposed = ?2, updated_at = ?3 WHERE site_id = ?1`)
      .bind(siteId, JSON.stringify(config), rt.now())
      .run();
    return config;
  }

  /** `seen` is the version the owner read; a newer proposal is not applied unread. */
  async function resolveQuoteProposal(siteId: string, accept: boolean, seen: number) {
    const r = await db
      .prepare(
        `UPDATE quote_sites SET ${accept ? 'config = proposed, ' : ''}proposed = NULL, updated_at = ?2
         WHERE site_id = ?1 AND proposed IS NOT NULL AND updated_at = ?3`,
      )
      .bind(siteId, rt.now(), seen)
      .run();
    if (!r.meta?.changes)
      throw new CoreError('conflict', 'The proposal has changed. Please read it again.');
  }

  /** Owner only. */
  async function setQuotePayTo(
    siteId: string,
    input: { payee?: unknown; iban?: unknown; bic?: unknown },
  ): Promise<void> {
    const to = validatePayTo(input);
    const r = await db
      .prepare(`UPDATE quote_sites SET pay_to = ?2 WHERE site_id = ?1`)
      .bind(siteId, to ? JSON.stringify(to) : null)
      .run();
    if (!r.meta?.changes) throw new CoreError('blocked', 'Save your prices first.');
  }

  async function setQuoteEnabled(siteId: string, enabled: boolean): Promise<void> {
    await db
      .prepare(`UPDATE quote_sites SET enabled = ?2, updated_at = ?3 WHERE site_id = ?1`)
      .bind(siteId, enabled ? 1 : 0, rt.now())
      .run();
  }

  // ---- reading ----------------------------------------------------------------------------

  async function getQuoteRequest(siteId: string, id: string): Promise<QuoteRequest | null> {
    const r = await db
      .prepare(`SELECT * FROM quote_requests WHERE site_id = ? AND id = ?`)
      .bind(siteId, id)
      .first<Row>();
    return r ? toRequest(r) : null;
  }

  /** Confirmed requests only: what was never confirmed concerns nobody. */
  async function listQuoteRequests(siteId: string, limit = 200): Promise<QuoteRequest[]> {
    const { results } = await db
      .prepare(
        `SELECT * FROM quote_requests WHERE site_id = ? AND status != 'pending'
         ORDER BY created_at DESC LIMIT ?`,
      )
      .bind(siteId, limit)
      .all<Row>();
    return results.map(toRequest);
  }

  async function quoteByToken(token: string): Promise<QuoteRequest | null> {
    if (!/^[0-9a-f]{48}$/.test(token)) return null;
    const r = await db
      .prepare(
        `SELECT r.* FROM quote_links l JOIN quote_requests r ON r.id = l.request_id
         WHERE l.hash = ?`,
      )
      .bind(await hash(token))
      .first<Row>();
    return r ? toRequest(r) : null;
  }

  /** A new link to a request. Earlier links keep working: they are in earlier emails. */
  async function quoteLink(request: Pick<QuoteRequest, 'id' | 'siteId'>): Promise<string> {
    const token = newSecret();
    await db
      .prepare(
        `INSERT INTO quote_links (hash, request_id, site_id, created_at) VALUES (?, ?, ?, ?)`,
      )
      .bind(await hash(token), request.id, request.siteId, rt.now())
      .run();
    return token;
  }

  async function listQuotePhotos(siteId: string, requestId: string): Promise<QuotePhoto[]> {
    const { results } = await db
      .prepare(
        `SELECT id, kind, size FROM quote_photos WHERE site_id = ? AND request_id = ?
         ORDER BY created_at, id`,
      )
      .bind(siteId, requestId)
      .all<QuotePhoto>();
    return results;
  }

  async function readQuotePhoto(siteId: string, id: string) {
    const r = await db
      .prepare(`SELECT request_id, kind FROM quote_photos WHERE site_id = ? AND id = ?`)
      .bind(siteId, id)
      .first<{ request_id: string; kind: PhotoKind }>();
    if (!r) return null;
    const bytes = await blobs.get(photoKey(siteId, r.request_id, id));
    return bytes ? { kind: r.kind, bytes } : null;
  }

  // ---- the visitor ------------------------------------------------------------------------

  async function requestQuote(
    siteId: string,
    config: QuoteConfig,
    input: {
      job: unknown;
      size?: unknown;
      options?: unknown;
      name: string;
      email: string;
      phone?: string;
      description?: string;
      lang?: string;
    },
  ): Promise<{ request: QuoteRequest; token: string; uploadKey: string }> {
    const choice = chosen(config, input);
    const name = plainLabel(input.name, 'Your name', 80);
    const email = String(input.email ?? '')
      .trim()
      .toLowerCase();
    if (!EMAIL.test(email)) throw new CoreError('invalid', 'Enter a valid email address.');
    const phone = plainLabel(input.phone, 'Phone', 30, true);
    const description = longText(input.description, 2000);
    const lang = /^[a-z]{2}$/.test(input.lang ?? '') ? input.lang! : '';
    const range = estimate(choice);
    const draft: QuoteDraft = { lines: draftLines(choice, lang || 'en'), note: '' };
    const now = rt.now();
    const id = rt.id('qr');
    const month = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
    const uploadKey = newSecret();
    // A counter of its own: a deleted request's number (a payment reference) is never reused.
    const counter = await db
      .prepare(`UPDATE quote_sites SET seq = seq + 1 WHERE site_id = ? RETURNING seq`)
      .bind(siteId)
      .first<{ seq: number }>();
    if (!counter) throw new CoreError('not_found', 'Price requests are not set up here.');
    // One statement: the limits and the number are decided where the row is written.
    const r = await db
      .prepare(
        `INSERT INTO quote_requests (id, site_id, number, status, job_name, size, unit, options,
           name, email, phone, description, lang, currency, low, high, draft, upload_hash,
           created_at, updated_at)
         SELECT ?1, ?2, ?23, 'pending', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17
         WHERE (SELECT COUNT(*) FROM quote_requests
                  WHERE site_id = ?2 AND status = 'pending' AND created_at > ?18) < ?19
           AND (SELECT COUNT(*) FROM quote_requests
                  WHERE site_id = ?2 AND email = ?8 AND status IN ('pending','new')) < ?20
           AND (SELECT COUNT(*) FROM quote_requests
                  WHERE site_id = ?2 AND created_at >= ?21) < ?22`,
      )
      .bind(
        id,
        siteId,
        choice.job.name,
        choice.size,
        choice.job.unit,
        JSON.stringify(choice.options.map((o) => o.name)),
        name,
        email,
        phone,
        description,
        lang,
        config.currency,
        range?.low ?? null,
        range?.high ?? null,
        JSON.stringify(draft),
        await hash(uploadKey),
        now,
        now - QUOTE_CAPS.pendingMs,
        QUOTE_CAPS.pendingPerSite,
        QUOTE_CAPS.openPerEmail,
        month,
        QUOTE_CAPS.perSiteMonth,
        1000 + counter.seq,
      )
      .run();
    if (!r.meta?.changes)
      throw new CoreError(
        'limit',
        'No more requests can be taken here right now. Please contact the business.',
      );
    const request = (await getQuoteRequest(siteId, id))!;
    return { request, token: await quoteLink(request), uploadKey };
  }

  /** One photo, soon after the request and only with the key that request was answered with. */
  async function addQuotePhoto(siteId: string, uploadKey: string, bytes: Uint8Array) {
    if (!/^[0-9a-f]{48}$/.test(uploadKey)) throw new CoreError('not_found', 'Upload closed.');
    const req = await db
      .prepare(
        `SELECT id FROM quote_requests WHERE site_id = ? AND upload_hash = ?
         AND created_at > ? AND status IN ('pending','new')`,
      )
      .bind(siteId, await hash(uploadKey), rt.now() - QUOTE_CAPS.uploadMs)
      .first<{ id: string }>();
    if (!req) throw new CoreError('not_found', 'Upload closed.');
    const clean = cleanPhoto(bytes);
    const id = rt.id('qp');
    // The row first, under both limits; then the bytes.
    const r = await db
      .prepare(
        `INSERT INTO quote_photos (id, site_id, request_id, kind, size, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
         WHERE (SELECT COUNT(*) FROM quote_photos WHERE request_id = ?3) < ?7
           AND (SELECT COALESCE(SUM(size), 0) FROM quote_photos WHERE site_id = ?2) + ?5 <= ?8`,
      )
      .bind(
        id,
        siteId,
        req.id,
        clean.kind,
        clean.bytes.length,
        rt.now(),
        PHOTO_LIMITS.perRequest,
        PHOTO_LIMITS.perSiteBytes,
      )
      .run();
    if (!r.meta?.changes) throw new CoreError('limit', 'No more photos can be added.');
    try {
      await blobs.put(photoKey(siteId, req.id, id), clean.bytes);
    } catch (e) {
      await db.prepare(`DELETE FROM quote_photos WHERE id = ?`).bind(id).run();
      throw e;
    }
  }

  /** True the first time: the request now reaches the owner. */
  async function confirmQuoteRequest(request: QuoteRequest): Promise<boolean> {
    const r = await db
      .prepare(
        `UPDATE quote_requests SET status = 'new', updated_at = ?2
         WHERE id = ?1 AND status = 'pending' AND created_at > ?3`,
      )
      .bind(request.id, rt.now(), rt.now() - QUOTE_CAPS.pendingMs)
      .run();
    return !!r.meta?.changes;
  }

  async function markQuoteOpened(id: string): Promise<void> {
    await db
      .prepare(
        `UPDATE quote_requests SET opened_at = ?2 WHERE id = ?1 AND status = 'sent' AND opened_at IS NULL`,
      )
      .bind(id, rt.now())
      .run();
  }

  /** The client's answer, to exactly the quote they were shown and only while it holds. */
  async function answerQuote(id: string, revision: number, accept: boolean): Promise<boolean> {
    const r = await db
      .prepare(
        `UPDATE quote_requests SET status = ?2, answered_at = ?3, updated_at = ?3
         WHERE id = ?1 AND status = 'sent' AND revision = ?4
           AND (?2 = 'declined' OR json_extract(sent, '$.expiresAt') > ?3)`,
      )
      .bind(id, accept ? 'accepted' : 'declined', rt.now(), revision)
      .run();
    return !!r.meta?.changes;
  }

  async function addQuoteMessage(id: string, from: 'client' | 'owner', text: string) {
    const message = longText(text, 1000);
    if (!message) throw new CoreError('invalid', 'Write your message first.');
    const r = await db
      .prepare(
        `UPDATE quote_requests
         SET messages = json_insert(messages, '$[#]', json(?2)), updated_at = ?3
         WHERE id = ?1 AND json_array_length(messages) < ?4`,
      )
      .bind(
        id,
        JSON.stringify({ from, text: message, at: rt.now() }),
        rt.now(),
        QUOTE_CAPS.messages,
      )
      .run();
    if (!r.meta?.changes)
      throw new CoreError('limit', 'There are too many messages here. Please write an email.');
  }

  async function reviewQuote(id: string, rating: number, text: string, isPublic: boolean) {
    if (!Number.isInteger(rating) || rating < 1 || rating > 5)
      throw new CoreError('invalid', 'Pick from 1 to 5 stars.');
    const review = { rating, text: longText(text, 1000), public: isPublic, at: rt.now() };
    const r = await db
      .prepare(
        `UPDATE quote_requests SET review = ?2, updated_at = ?3
         WHERE id = ?1 AND status = 'done' AND review IS NULL`,
      )
      .bind(id, JSON.stringify(review), rt.now())
      .run();
    return !!r.meta?.changes;
  }

  // ---- the owner --------------------------------------------------------------------------

  /** Saved but not seen by the client until it is sent. */
  async function saveQuoteDraft(
    siteId: string,
    id: string,
    input: { lines: unknown; note?: unknown },
  ): Promise<QuoteDraft> {
    const rows = Array.isArray(input.lines) ? input.lines : [];
    if (rows.length > QUOTE_LIMITS.lines)
      throw new CoreError('invalid', `At most ${QUOTE_LIMITS.lines} lines.`);
    const lines = rows.map((v): QuoteLine => {
      const l = (v ?? {}) as Record<string, unknown>;
      const label = plainLabel(l.label, 'Line', 80);
      return {
        label,
        qty: quantity(l.qty, `Quantity of "${label}"`, 1),
        unit: plainLabel(l.unit, 'Unit', 12, true),
        price: toMinor(l.price, `Price of "${label}"`, true),
      };
    });
    const draft = { lines, note: longText(input.note, 1000) };
    const r = await db
      .prepare(
        `UPDATE quote_requests SET draft = ?3, updated_at = ?4
         WHERE site_id = ?1 AND id = ?2 AND status IN ('new','sent','declined')`,
      )
      .bind(siteId, id, JSON.stringify(draft), rt.now())
      .run();
    if (!r.meta?.changes) throw new CoreError('conflict', 'This quote can no longer be changed.');
    return draft;
  }

  /** Freezes the saved draft as what the client sees, with today's terms and bank account. */
  async function sendQuote(siteId: string, id: string): Promise<QuoteRequest> {
    const [site, request] = [await getQuoteSite(siteId), await getQuoteRequest(siteId, id)];
    if (!site || !request) throw new CoreError('not_found', 'Request not found.');
    const total = linesTotal(request.draft.lines);
    if (!request.draft.lines.length || total <= 0)
      throw new CoreError('invalid', 'Add the lines and prices first.');
    const { config } = site;
    const validUntil = addDays(localDate(rt.now(), config.timezone), config.validDays);
    const sent: SentQuote = {
      ...request.draft,
      total,
      currency: request.currency,
      validUntil,
      // The end of the last day.
      expiresAt: zonedToUtc(addDays(validUntil, 1), 0, config.timezone)!,
      stages: stageAmounts(total, config.stages),
      payTo: site.payTo,
    };
    const r = await db
      .prepare(
        `UPDATE quote_requests SET sent = ?3, status = 'sent', revision = revision + 1,
           opened_at = NULL, answered_at = NULL, reminded_at = NULL, updated_at = ?4
         WHERE site_id = ?1 AND id = ?2 AND status IN ('new','sent','declined') AND draft = ?5`,
      )
      .bind(siteId, id, JSON.stringify(sent), rt.now(), JSON.stringify(request.draft))
      .run();
    if (!r.meta?.changes)
      throw new CoreError('conflict', 'The quote changed meanwhile. Please check it again.');
    return (await getQuoteRequest(siteId, id))!;
  }

  /** The owner saw the money, or takes the mark back. */
  async function markQuotePaid(siteId: string, id: string, stage: number, paid: boolean) {
    if (!Number.isInteger(stage) || stage < 0 || stage >= QUOTE_LIMITS.stages)
      throw new CoreError('invalid', 'Unknown payment.');
    const path = `$."${stage}"`;
    const update = paid ? `json_set(paid, ?3, ?4)` : `json_remove(paid, ?3)`;
    await db
      .prepare(
        `UPDATE quote_requests SET paid = ${update}, updated_at = ?4
         WHERE site_id = ?1 AND id = ?2 AND status IN ('accepted','done')`,
      )
      .bind(siteId, id, path, rt.now())
      .run();
  }

  async function finishQuote(siteId: string, id: string): Promise<boolean> {
    const r = await db
      .prepare(
        `UPDATE quote_requests SET status = 'done', updated_at = ?3
         WHERE site_id = ?1 AND id = ?2 AND status = 'accepted'`,
      )
      .bind(siteId, id, rt.now())
      .run();
    return !!r.meta?.changes;
  }

  /** Everything about one client's request: photos, links, the row. */
  async function deleteQuoteRequest(siteId: string, id: string): Promise<void> {
    for (const p of await listQuotePhotos(siteId, id))
      await blobs.delete(photoKey(siteId, id, p.id));
    await db.batch(
      [
        'quote_photos WHERE request_id',
        'quote_links WHERE request_id',
        'quote_requests WHERE id',
      ].map((from) => db.prepare(`DELETE FROM ${from} = ?2 AND site_id = ?1`).bind(siteId, id)),
    );
  }

  // ---- the nightly job --------------------------------------------------------------------

  /** A few at a time; the next run takes the rest. */
  async function purgeQuotes(limit = 200): Promise<number> {
    const now = rt.now();
    const { results } = await db
      .prepare(
        `SELECT site_id, id FROM quote_requests WHERE
           (status = 'pending' AND created_at < ?1)
           OR (status IN ('new','sent','declined') AND updated_at < ?2)
           OR (status IN ('accepted','done') AND updated_at < ?3)
         LIMIT ?4`,
      )
      .bind(now - QUOTE_CAPS.pendingMs, now - QUOTE_CAPS.keepMs, now - QUOTE_CAPS.keepWorkMs, limit)
      .all<{ site_id: string; id: string }>();
    for (const r of results) await deleteQuoteRequest(r.site_id, r.id);
    return results.length;
  }

  /** Opened, still unanswered and still open: each is returned once. */
  async function claimSilentQuotes(limit = 50): Promise<QuoteRequest[]> {
    const now = rt.now();
    const { results } = await db
      .prepare(
        `UPDATE quote_requests SET reminded_at = ?1 WHERE id IN (
           SELECT id FROM quote_requests WHERE status = 'sent' AND reminded_at IS NULL
             AND opened_at < ?2 AND json_extract(sent, '$.expiresAt') > ?1 LIMIT ?3)
         RETURNING *`,
      )
      .bind(now, now - QUOTE_CAPS.silentMs, limit)
      .all<Row>();
    return results.map(toRequest);
  }

  return {
    getQuoteSite,
    saveQuoteConfig,
    proposeQuoteConfig,
    resolveQuoteProposal,
    setQuotePayTo,
    setQuoteEnabled,
    getQuoteRequest,
    listQuoteRequests,
    quoteByToken,
    quoteLink,
    listQuotePhotos,
    readQuotePhoto,
    requestQuote,
    addQuotePhoto,
    confirmQuoteRequest,
    markQuoteOpened,
    answerQuote,
    addQuoteMessage,
    reviewQuote,
    saveQuoteDraft,
    sendQuote,
    markQuotePaid,
    finishQuote,
    deleteQuoteRequest,
    purgeQuotes,
    claimSilentQuotes,
    /** A site name made safe for mail to strangers. */
    quoteBusinessName: (name: string) => unlinked(name, 60) || 'the business',
  };
}
