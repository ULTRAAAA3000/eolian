import {
  applyMigrations,
  createCore,
  collectOrphanBlobs,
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
  type R2BucketLike,
  type Site,
  type SqlDatabase,
} from '@eolian/core';
import { sitesDomainOf, slugFromHost } from './host';
import { sendEndedMail } from '../../web/src/lib/canon/ended';
// The booking reminders: the same email code the main Worker uses.
import { sendReminders } from '../../web/src/lib/slot/notify';
// The closed part of a site: sign-in by email link, the member's page, private files.
import {
  cookieToken,
  gate,
  handleCircle,
  viewerOf,
  type CircleDeps,
} from '../../web/src/lib/circle/site';
import { slotMail, type SlotMailEnv } from '../../web/src/lib/slot/transport';
import { sendSilentReminders } from '../../web/src/lib/quote/notify';

export interface Env extends SlotMailEnv {
  CMS_DB: SqlDatabase;
  CMS_FILES: R2BucketLike;
  /** Overrides the built-in base domain of published sites (host.ts). Optional. */
  SITES_DOMAIN?: string;
  /** Origin of the main site, where the report page lives. Optional. */
  SITE_URL?: string;
  /** The dashboard's own address, for links in mail to the owner. Optional. */
  DASH_URL?: string;
  /** "http" makes the live check fetch the public URL; default checks in-process. */
  LIVE_CHECK_MODE?: string;
}

const SITE_CACHE_MS = 5_000;
const siteCache = new Map<string, { at: number; site: Site | null }>();

const text = (status: number, body: string, extra: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

function coreOf(env: Env): Core {
  return createCore({ db: env.CMS_DB, blobs: r2BlobStore(env.CMS_FILES) });
}

async function findSite(core: Core, slug: string): Promise<Site | null> {
  const hit = siteCache.get(slug);
  if (hit && Date.now() - hit.at < SITE_CACHE_MS) return hit.site;
  const site = await core.getSiteBySlug(slug);
  if (siteCache.size > 500) siteCache.clear();
  siteCache.set(slug, { at: Date.now(), site });
  return site;
}

async function findSiteByHost(core: Core, hostname: string): Promise<Site | null> {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const key = `host:${host}`;
  const hit = siteCache.get(key);
  if (hit && Date.now() - hit.at < SITE_CACHE_MS) return hit.site;
  const id = await core.siteIdForHostname(host);
  const site = id ? await core.getSite(id).catch(() => null) : null;
  if (siteCache.size > 500) siteCache.clear();
  siteCache.set(key, { at: Date.now(), site });
  return site;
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
    origin: (env.SITE_URL || 'https://eolian.app').replace(/\/+$/, ''),
    dashOrigin: env.DASH_URL?.replace(/\/+$/, ''),
    waitUntil: ctx && ((p) => ctx.waitUntil(p)),
  });
  /** A page as this request may see it: closed ones only for a signed-in member or the owner. */
  async function served(site: Site, opts: Parameters<Core['serve']>[2] = {}) {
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
  const site = slug ? await findSite(core, slug) : await findSiteByHost(core, url.hostname);
  // Different words for different causes, so a screenshot is enough to tell what is wrong.
  if (!site) return text(404, 'There is no site at this address.');
  if (url.protocol === 'http:') return toHttps();
  if (site.status === 'suspended') return text(404, 'This site is not available.');
  if (!site.liveCommitId) return text(404, 'This site has not been published yet.');
  if (site.expiresAt !== null && site.expiresAt <= Date.now()) {
    return text(410, 'This unclaimed site has expired.');
  }

  if (circlePath) return handleCircle(circle(), site, request);

  const { locked, res } = await served(site, {
    ifNoneMatch: request.headers.get('if-none-match'),
    accept: request.headers.get('accept'),
    baseUrl: `https://${url.host}/`,
    reportUrl:
      site.accountId === null
        ? `${(env.SITE_URL || 'https://eolian.app').replace(/\/+$/, '')}/report?site=${site.slug}`
        : undefined,
  });
  if (locked) return locked;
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

function respond(request: Request, res: Awaited<ReturnType<Core['serve']>>): Response {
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
  opts: { rethrow: boolean },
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
    if (opts.rethrow) throw e;
    return undefined;
  }
}

export async function handleScheduled(env: Env): Promise<{ purged: number; verified: unknown }> {
  await applyMigrations(env.CMS_DB);
  const core = coreOf(env);
  const blobs = r2BlobStore(env.CMS_FILES);
  const purge = await tracked(
    core,
    'purge_expired_sites',
    () => purgeExpiredSites({ db: env.CMS_DB, blobs }),
    (r) => r.purged > 0,
    { rethrow: true },
  );
  const purged = purge?.purged ?? 0;
  await tracked(
    core,
    'collect_orphan_blobs',
    async () => (await collectOrphanBlobs({ db: env.CMS_DB, blobs })) ?? {},
    (r) => Object.values(r as Record<string, unknown>).some((v) => typeof v === 'number' && v > 0),
    { rethrow: false },
  );
  await tracked(
    core,
    'recheck_domains',
    () => core.recheckDomains(dohTxt()),
    (r) => r.lapsed > 0 || r.expired > 0,
    { rethrow: false },
  );
  await tracked(
    core,
    'abuse_scan',
    () => scanLive({ db: env.CMS_DB, blobs }),
    (r) => r.flagged > 0,
    { rethrow: false },
  );
  await tracked(
    core,
    'purge_transplants',
    async () => ({ closed: await core.transplant.purge() }),
    (r) => r.closed > 0,
    { rethrow: false },
  );
  await tracked(
    core,
    'purge_auth_data',
    () => purgeAuthData({ db: env.CMS_DB }),
    () => false,
    {
      rethrow: false,
    },
  );

  await tracked(
    core,
    'purge_analytics',
    () => purgeAnalytics({ db: env.CMS_DB }),
    () => false,
    { rethrow: false },
  );

  await tracked(
    core,
    'purge_circle',
    async () => ({ removed: await core.circle.purge() }),
    (r) => r.removed > 0,
    { rethrow: false },
  );

  // Dead holds and visitors' old details go, with or without a mail key.
  await tracked(
    core,
    'purge_bookings',
    async () => ({ removed: await core.purgeBookings() }),
    () => false,
    { rethrow: false },
  );
  // Old price requests and their photos go, with or without a mail key.
  await tracked(
    core,
    'purge_quotes',
    async () => ({ removed: await core.purgeQuotes() }),
    () => false,
    { rethrow: false },
  );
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
      { rethrow: false },
    );
  }

  // Quotes a client opened and left unanswered: the owner hears once.
  if (mail) {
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
      { rethrow: false },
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
      { rethrow: false },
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
    { rethrow: true },
  );
  return { purged, verified };
}

export default {
  fetch: (request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) =>
    handleFetch(request, env, ctx),
  async scheduled(_controller: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(handleScheduled(env));
  },
};
