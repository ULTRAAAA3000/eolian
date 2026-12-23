import {
  applyMigrations,
  asksForClosed,
  createCore,
  collectOrphanBlobs,
  copyBlobs,
  dumpDatabase,
  expireBackups,
  dohTxt,
  isPreviewLabel,
  purgeAuthData,
  purgeExpiredSites,
  r2BlobStore,
  scanLive,
  verifyLive,
  pagePath,
  purgeAnalytics,
  type Core,
  type LiveResponse,
  prefersMarkdown,
  type R2BucketLike,
  type ServingState,
  type SqlDatabase,
} from '@eolian/core';
import { sitesDomainOf, slugFromHost } from './host';
import { cached, cacheKey, edgeCache, ttlFor, type Answer } from './cache';
import { raiseAlerts } from './alerts';
import { sendEndedMail } from '../../web/src/lib/canon/ended';
// Google Calendar, Sheets and Telegram of the owners who connected them.
import { readConnectorConfig, type ConnectorEnv } from '../../web/src/lib/connectors/config';
import { runConnectors } from '../../web/src/lib/connectors/sync';
import { createVault } from '../../web/src/lib/extensions/vault';
// The booking reminders: the same email code the main Worker uses.
import { sendReminders } from '../../web/src/lib/slot/notify';
// The closed part of a site: sign-in by email link, the member's page, private files.
import {
  cookieToken,
  gate,
  handleCircle,
  viewerOf,
  type CircleDeps,
  type CircleSiteRef,
} from '../../web/src/lib/circle/site';
import { slotMail, type SlotMailEnv } from '../../web/src/lib/slot/transport';
import { sendSilentReminders } from '../../web/src/lib/quote/notify';

export interface Env extends SlotMailEnv {
  /** The same secret and variables as on `eolian`, for the connectors (docs/connectors.md). */
  EXTENSIONS_SECRET?: string;
  GOOGLE_CLIENT_ID?: ConnectorEnv['GOOGLE_CLIENT_ID'];
  GOOGLE_CLIENT_SECRET?: ConnectorEnv['GOOGLE_CLIENT_SECRET'];
  GOOGLE_CONNECTORS?: ConnectorEnv['GOOGLE_CONNECTORS'];
  TELEGRAM_BOT_TOKEN?: ConnectorEnv['TELEGRAM_BOT_TOKEN'];
  TELEGRAM_BOT_NAME?: ConnectorEnv['TELEGRAM_BOT_NAME'];
  CMS_DB: SqlDatabase;
  CMS_FILES: R2BucketLike;
  /** Overrides the built-in base domain of published sites (host.ts). Optional. */
  SITES_DOMAIN?: string;
  /** Origin of the main site, where the report page lives. Optional. */
  SITE_URL?: string;
  /** A second bucket for backups (cloudflare.config.ts). Optional. */
  CMS_BACKUP?: R2BucketLike;
  /** Where to write when something needs the owner (Worker secret). Optional. */
  ALERT_EMAIL?: string;
  /** The dashboard's own address, for links in mail to the owner. Optional. */
  DASH_URL?: string;
  /** "http" makes the live check fetch the public URL; default checks in-process. */
  LIVE_CHECK_MODE?: string;
}

const HOST_CACHE_MS = 5_000;
/** How long a page may still come from the edge cache when the database does not answer. */
const STALE_MS = 10 * 60_000;
const hostCache = new Map<string, { at: number; id: string | null }>();
const lastSeen = new Map<string, { at: number; state: ServingState }>();

const text = (status: number, body: string, extra: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

const cores = new WeakMap<SqlDatabase, Core>();

/**
 * One core per isolate, not per request: it remembers the day's analytics salt and how many
 * different pages and sources a site was given today.
 */
function coreOf(env: Env): Core {
  let core = cores.get(env.CMS_DB);
  if (!core) {
    core = createCore({ db: env.CMS_DB, blobs: r2BlobStore(env.CMS_FILES) });
    cores.set(env.CMS_DB, core);
  }
  return core;
}

/** Only which site a customer's domain belongs to is remembered; its state is always read. */
async function siteIdByHost(core: Core, hostname: string): Promise<string | null> {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const hit = hostCache.get(host);
  if (hit && Date.now() - hit.at < HOST_CACHE_MS) return hit.id;
  const id = await core.siteIdForHostname(host);
  if (hostCache.size > 500) hostCache.clear();
  hostCache.set(host, { at: Date.now(), id });
  return id;
}

/**
 * The state of the site behind an address. If the database fails, what it said a moment ago is
 * used, so that pages already in the edge cache stay up through a short outage.
 */
async function stateOf(
  core: Core,
  host: string,
  slug: string | null,
  hostname: string,
): Promise<{ state: ServingState | null; stale: boolean }> {
  try {
    const id = slug ? null : await siteIdByHost(core, hostname);
    const state = slug
      ? await core.servingState({ slug })
      : id
        ? await core.servingState({ id })
        : null;
    if (state) {
      if (lastSeen.size > 1000) lastSeen.clear();
      lastSeen.set(host, { at: Date.now(), state });
    } else lastSeen.delete(host);
    return { state, stale: false };
  } catch (e) {
    const last = lastSeen.get(host);
    if (last && Date.now() - last.at < STALE_MS) return { state: last.state, stale: true };
    throw e;
  }
}

/** Addresses with non-Latin letters are stored the way people read them. */
function readable(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * A person or an AI crawler opening a page. Scripts, images, prefetches and pages shown inside a
 * frame (the dashboard preview) are not visits.
 */
function isPageVisit(request: Request, status: number, type: string | undefined): boolean {
  if (request.method !== 'GET' || (status !== 200 && status !== 304)) return false;
  const h = request.headers;
  const dest = h.get('sec-fetch-dest');
  if (dest && dest !== 'document') return false;
  if (/prefetch|prerender/i.test(`${h.get('sec-purpose')} ${h.get('purpose')}`)) return false;
  return /^text\/(html|markdown)/i.test(type ?? '');
}

export async function handleFetch(
  request: Request,
  env: Env,
  ctx?: { waitUntil(p: Promise<unknown>): void },
): Promise<Response> {
  const url = new URL(request.url);
  // Sign-in forms of a closed part are the only thing that is posted to a site.
  const circlePath = url.pathname === '/_circle' || url.pathname.startsWith('/_circle/');
  if (request.method !== 'GET' && request.method !== 'HEAD' && !circlePath) {
    return text(405, 'Method not allowed', { allow: 'GET, HEAD' });
  }
  const core = coreOf(env);
  const slug = slugFromHost(url.host, sitesDomainOf(env.SITES_DOMAIN));
  const toHttps = () => Response.redirect(`https://${url.host}${url.pathname}${url.search}`, 301);
  const sitesDomain = sitesDomainOf(env.SITES_DOMAIN);
  const mainSite = (env.SITE_URL || 'https://eolian.app').replace(/\/+$/, '');
  // The bare sites domain holds no site: whoever types it is looking for Eolian.
  if (url.hostname === sitesDomain || url.hostname === `www.${sitesDomain}`) {
    return Response.redirect(`${mainSite}${url.pathname === '/report' ? '/report' : '/'}`, 302);
  }
  if (slug && url.protocol === 'http:') return toHttps();
  const circle = (): CircleDeps => ({
    core,
    mail: slotMail(env),
    origin: mainSite,
    dashOrigin: env.DASH_URL?.replace(/\/+$/, ''),
    waitUntil: ctx && ((p) => ctx.waitUntil(p)),
  });
  /** A page as this request may see it: closed ones only for a signed-in member or the owner. */
  async function served(site: CircleSiteRef, opts: Parameters<Core['serve']>[2] = {}) {
    // Only a request that carries our cookie costs a look-up.
    const session = cookieToken(request) ? await viewerOf(core, site.id, request) : null;
    const res = await core.serve(site.id, url.pathname, { ...opts, viewer: session?.viewer });
    return res.locked
      ? {
          locked: await gate(circle(), site, request, res.status as 401 | 403, session),
          res,
        }
      : { locked: null, res };
  }
  // preview--<token>.<sites domain>: the open draft. Never cached, so publishing ends it at once.
  if (slug && isPreviewLabel(slug)) {
    const id = await core.siteIdForPreview(slug);
    if (!id) return text(404, 'This preview has ended: the draft was published or discarded.');
    if (circlePath) return handleCircle(circle(), await core.getSite(id), request);
    const { locked, res } = await served(await core.getSite(id), {
      ref: 'draft',
      ifNoneMatch: request.headers.get('if-none-match'),
    });
    return locked ?? respond(request, res);
  }
  // Not <slug>.<sites domain>: it may be a customer's own domain (active custom hostnames only).
  const { state: site, stale } = await stateOf(core, url.host, slug, url.hostname);
  // Different words for different causes, so a screenshot is enough to tell what is wrong.
  if (!site) return text(404, 'There is no site at this address.');
  if (url.protocol === 'http:') return toHttps();
  if (site.status === 'suspended') return text(404, 'This site is not available.');
  if (!site.liveCommitId) return text(404, 'This site has not been published yet.');
  if (site.expiresAt !== null && site.expiresAt <= Date.now()) {
    return text(410, 'This unclaimed site has expired.');
  }

  if (circlePath) return handleCircle(circle(), site, request);

  const ifNoneMatch = request.headers.get('if-none-match');
  const accept = request.headers.get('accept');
  const opts = {
    accept,
    baseUrl: `https://${url.host}/`,
    reportUrl: site.accountId === null ? `${mainSite}/report?site=${site.slug}` : undefined,
    // No site name in the link: who visited from which page is nobody's business.
    badgeUrl: site.accountId !== null && site.badge ? `${mainSite}/?ref=badge` : undefined,
  };
  // Decided before the cache is read: an answer from a closed place depends on who asks, so such
  // an address neither reads the cache nor fills it. Everything else is the same for everybody.
  const cache = asksForClosed(site.closedAreas, url.pathname) ? undefined : edgeCache();
  let res: Answer;
  if (cache) {
    const domain = sitesDomainOf(env.SITES_DOMAIN);
    const markdown = prefersMarkdown(accept);
    const now = Date.now();
    const key = await cacheKey(domain, site, url, markdown, now);
    res = await cached({
      cache,
      key,
      ttl: ttlFor(site, now),
      ifNoneMatch,
      render: () => core.serve(site.id, url.pathname, opts),
      stillCurrent: async () => {
        if (stale) return false;
        const fresh = await core.servingState({ id: site.id });
        return !!fresh && (await cacheKey(domain, fresh, url, markdown, now)).url === key.url;
      },
      waitUntil: ctx ? (p) => ctx.waitUntil(p) : undefined,
    });
  } else {
    const answer = await served(site, { ...opts, ifNoneMatch });
    if (answer.locked) return answer.locked;
    res = answer.res;
  }
  // The page served when nothing matched is a 404, so only real pages are listed.
  if (isPageVisit(request, res.status, res.headers['content-type'])) {
    const counted = core
      .recordPageView({
        siteId: site.id,
        path: pagePath(readable(url.pathname.slice(1)).replace(/\.md$/i, '')),
        host: url.host,
        search: url.search,
        referrer: request.headers.get('referer'),
        userAgent: request.headers.get('user-agent'),
        ip: request.headers.get('cf-connecting-ip'),
        country: request.headers.get('cf-ipcountry'),
      })
      // Statistics never break a page (e.g. before the cron has applied the migration).
      .catch(() => undefined);
    if (ctx) ctx.waitUntil(counted);
    else await counted;
  }
  return respond(request, res);
}

function respond(request: Request, res: Answer): Response {
  return new Response(request.method === 'HEAD' ? null : (res.body as BodyInit | null), {
    status: res.status,
    headers: res.headers,
  });
}

/**
 * Runs one background job and records how it went for the owner admin panel. Recording is best
 * effort and never changes the job's own outcome. Quiet runs only refresh the heartbeat.
 */
async function tracked<T>(
  core: Core,
  job: string,
  run: () => Promise<T>,
  notable: (r: T) => boolean,
  failed: string[],
): Promise<T | undefined> {
  try {
    const r = await run();
    await core.admin
      .recordJobRun(job, { ok: true, summary: r, notable: notable(r) })
      .catch(() => undefined);
    return r;
  } catch (e) {
    await core.admin
      .recordJobRun(job, { ok: false, error: e instanceof Error ? e.message : String(e) })
      .catch(() => undefined);
    console.error('job failed', job, e);
    failed.push(job);
    return undefined;
  }
}

/**
 * One run of the cron. `at` is the scheduled time: jobs that need not run every minute run on
 * their own minutes. Without it everything runs.
 *
 * A job that fails never keeps the others from running; the run as a whole fails at the end.
 */
export async function handleScheduled(
  env: Env,
  at?: number,
): Promise<{ purged: number; verified: unknown }> {
  await applyMigrations(env.CMS_DB);
  const minute = at === undefined ? null : Math.floor(at / 60_000);
  const due = (every: number, offset: number) => minute === null || minute % every === offset;
  const failed: string[] = [];
  const core = coreOf(env);
  const blobs = r2BlobStore(env.CMS_FILES);
  const purge = await tracked(
    core,
    'purge_expired_sites',
    () => purgeExpiredSites({ db: env.CMS_DB, blobs }),
    (r) => r.purged > 0,
    failed,
  );
  const purged = purge?.purged ?? 0;
  if (due(10, 3)) {
    await tracked(
      core,
      'collect_orphan_blobs',
      async () => (await collectOrphanBlobs({ db: env.CMS_DB, blobs })) ?? {},
      (r) =>
        Object.values(r as Record<string, unknown>).some((v) => typeof v === 'number' && v > 0),
      failed,
    );
  }
  await tracked(
    core,
    'recheck_domains',
    () => core.recheckDomains(dohTxt()),
    (r) => r.lapsed > 0 || r.expired > 0,
    failed,
  );
  await tracked(
    core,
    'abuse_scan',
    () => scanLive({ db: env.CMS_DB, blobs }),
    (r) => r.flagged > 0,
    failed,
  );
  if (due(10, 5)) {
    await tracked(
      core,
      'purge_transplants',
      async () => ({ closed: await core.transplant.purge() }),
      (r) => r.closed > 0,
      failed,
    );
  }
  if (due(60, 17)) {
    await tracked(
      core,
      'purge_auth_data',
      () => purgeAuthData({ db: env.CMS_DB }),
      () => false,
      failed,
    );
  }

  if (due(60, 27)) {
    await tracked(
      core,
      'purge_analytics',
      () => purgeAnalytics({ db: env.CMS_DB }),
      () => false,
      failed,
    );
  }

  // Spent sign-in links, ended sessions and access requests nobody answered.
  if (due(60, 38)) {
    await tracked(
      core,
      'purge_circle',
      async () => ({ removed: await core.circle.purge() }),
      (r) => r.removed > 0,
      failed,
    );
  }

  // Dead holds and visitors' old details go, with or without a mail key.
  if (due(60, 37)) {
    await tracked(
      core,
      'purge_bookings',
      async () => ({ removed: await core.purgeBookings() }),
      () => false,
      failed,
    );
  }
  // Old price requests and their photos go, with or without a mail key.
  if (due(60, 39)) {
    await tracked(
      core,
      'purge_quotes',
      async () => ({ removed: await core.purgeQuotes() }),
      () => false,
      failed,
    );
  }
  // Booking reminders go out when either mail provider is set up (same as on the main Worker).
  const mail = slotMail(env);
  if (mail) {
    await tracked(
      core,
      'booking_reminders',
      () =>
        sendReminders({
          core,
          ...mail,
          origin: (env.SITE_URL || 'https://eolian.app').replace(/\/+$/, ''),
        }),
      (r) => r.sent > 0,
      failed,
    );
  }

  // Quotes a client opened and left unanswered: the owner hears once.
  if (mail && due(60, 42)) {
    await tracked(
      core,
      'quote_reminders',
      () =>
        sendSilentReminders({
          core,
          ...mail,
          origin: (env.SITE_URL || 'https://eolian.app').replace(/\/+$/, ''),
        }),
      (r) => r.sent > 0,
      failed,
    );
  }

  if (mail) {
    await tracked(
      core,
      'ended_facts',
      () =>
        sendEndedMail({
          core,
          mailer: mail.mailer,
          origin: (env.SITE_URL || 'https://eolian.app').replace(/\/+$/, ''),
        }),
      (r) => r.sent > 0,
      failed,
    );
  }

  const http = env.LIVE_CHECK_MODE === 'http';
  const fetchLive = async (
    site: { id: string; slug: string },
    path: string,
  ): Promise<LiveResponse> => {
    if (http) {
      const r = await fetch(`https://${site.slug}.${sitesDomainOf(env.SITES_DOMAIN)}${path}`, {
        redirect: 'manual',
        headers: { 'user-agent': 'eolian-live-check' },
      });
      const contentType = r.headers.get('content-type');
      const body = path === '/' && /html/i.test(contentType ?? '') ? await r.text() : undefined;
      if (body === undefined) await r.body?.cancel();
      return { status: r.status, contentType, body };
    }
    const r = await core.serve(site.id, path);
    return {
      status: r.status,
      contentType: r.headers['content-type'],
      body: r.body ? new TextDecoder().decode(r.body) : undefined,
    };
  };
  const verified = await tracked(
    core,
    'live_check',
    () => verifyLive({ db: env.CMS_DB, core, fetchLive }),
    (r) => r.checked > 0,
    failed,
  );
  const backup = env.CMS_BACKUP;
  if (backup) {
    const deps = { db: env.CMS_DB, blobs, backup: r2BlobStore(backup) };
    if (due(5, 1)) {
      await tracked(
        core,
        'backup_files',
        () => copyBlobs(deps),
        (r) => r.copied > 0,
        failed,
      );
    }
    if (due(60, 47)) {
      await tracked(
        core,
        'backup_expire',
        () => expireBackups(deps),
        (r) => r.removed > 0,
        failed,
      );
      await tracked(
        core,
        'backup_database',
        async () => (await dumpDatabase(deps)) ?? {},
        (r) => 'day' in r,
        failed,
      );
    }
  }

  // Last, so that it sees how this run went.
  if (due(5, 4) && mail && env.ALERT_EMAIL) {
    await tracked(
      core,
      'alerts',
      () => raiseAlerts(env, core, mail.mailer),
      (r) => r.sent > 0,
      failed,
    );
  }
  if (failed.length) throw new Error(`Background jobs failed: ${failed.join(', ')}`);
  // Last: it is the one job that talks to outside services for every account, so whatever it uses
  // up or runs out of does not take the checks above with it.
  const connectors = readConnectorConfig(env);
  const vault = await createVault(env.EXTENSIONS_SECRET || undefined);
  if (vault && (connectors.google || connectors.telegram)) {
    await tracked(
      core,
      'connectors',
      () =>
        runConnectors({
          core,
          vault,
          dash: (env.DASH_URL || env.SITE_URL || 'https://eolian.app').replace(/\/+$/, ''),
          google: connectors.google,
          telegramToken: connectors.telegram?.token,
        }),
      (r) => r.sent > 0 || r.failed > 0,
      failed,
    );
  }

  return { purged, verified };
}

export default {
  fetch: (request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) =>
    handleFetch(request, env, ctx),
  async scheduled(
    controller: { scheduledTime?: number },
    env: Env,
    ctx: { waitUntil(p: Promise<unknown>): void },
  ) {
    ctx.waitUntil(handleScheduled(env, controller.scheduledTime));
  },
};
