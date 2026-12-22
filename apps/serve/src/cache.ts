/**
 * The edge cache for published pages and files. There is no purging: the key is made from
 * everything that can change an answer (core.servingState), read fresh for every request. So a
 * publish, a rollback, a suspension or a new cookie banner shows at once, and a cached answer
 * costs one database row instead of several queries and a file read.
 */
import { etagMatches, type ServingState } from '@eolian/core';

/** A new deploy may render pages differently, so it starts with an empty cache. */
const BUILD = typeof __SERVE_BUILD__ === 'string' ? __SERVE_BUILD__ : 'dev';

/** How long an entry may stay. The key decides what is current; this only limits leftovers. */
const TTL_SECONDS = 3600;
const MAX_BYTES = 25 * 1024 * 1024;

export interface EdgeCache {
  match(key: Request): Promise<Response | undefined>;
  put(key: Request, res: Response): Promise<void>;
}

export const edgeCache = (): EdgeCache | undefined =>
  (globalThis as { caches?: { default?: EdgeCache } }).caches?.default;

export interface Answer {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array | ArrayBuffer | ReadableStream | null;
}

/** Seconds an answer may be kept: facts of Canon end at a set moment. */
export function ttlFor(state: ServingState, now: number): number {
  if (state.canonRev === null || state.canonNextEnd === null) return TTL_SECONDS;
  const left = Math.floor((state.canonNextEnd - now) / 1000);
  // Past and not yet moved on by the background job: look again every minute.
  return left <= 0 ? 60 : Math.min(left, TTL_SECONDS);
}

async function sha(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
}

/**
 * The address an answer is kept under. It is on the sites domain whatever host was asked for
 * (a customer's own domain is not part of our zone), and no query string: tags like utm_source
 * do not change a page and must not get round the cache.
 */
export async function cacheKey(
  sitesDomain: string,
  state: ServingState,
  url: URL,
  markdown: boolean,
  now: number,
): Promise<Request> {
  const stamp = await sha(
    JSON.stringify([
      BUILD,
      state.id,
      state.name,
      state.accountId === null,
      state.liveCommitId,
      state.canonRev,
      state.canonNextEnd,
      // Without a mail key nobody moves next_end on, so a past one is read again each minute.
      state.canonNextEnd !== null && state.canonNextEnd <= now ? Math.floor(now / 60_000) : 0,
      state.headScripts,
      state.closedAreas,
      state.badge,
    ]),
  );
  return new Request(
    `https://${sitesDomain}/__edge/${stamp}/${markdown ? 'md' : 'as-is'}/${url.host}${url.pathname}`,
  );
}

/** Headers the cache itself would act on, kept aside while the answer is stored. */
const KEPT = ['cache-control', 'vary'] as const;

function fromCache(hit: Response, ifNoneMatch: string | null): Answer {
  const headers: Record<string, string> = {};
  hit.headers.forEach((v, k) => {
    if (
      !k.startsWith('x-eolian-') &&
      !k.startsWith('cf-') &&
      k !== 'age' &&
      k !== 'cache-control'
    ) {
      headers[k] = v;
    }
  });
  for (const name of KEPT) {
    const v = hit.headers.get(`x-eolian-${name}`);
    if (v) headers[name] = v;
  }
  const etag = headers.etag;
  if (etag && etagMatches(ifNoneMatch, etag)) {
    void hit.body?.cancel();
    return { status: 304, headers, body: null };
  }
  return { status: 200, headers, body: hit.body };
}

/** Only an answer that says it is for everyone may be kept: never a page made for one person. */
export function isShared(headers: Record<string, string>): boolean {
  const names = Object.keys(headers).map((n) => n.toLowerCase());
  const control = headers['cache-control'] ?? '';
  return (
    !names.includes('set-cookie') &&
    /\bpublic\b/i.test(control) &&
    !/\b(?:private|no-store|no-cache)\b/i.test(control)
  );
}

export async function cached(opts: {
  cache: EdgeCache;
  key: Request;
  ttl: number;
  ifNoneMatch: string | null;
  /** The full answer, without regard to If-None-Match. */
  render: () => Promise<Answer>;
  /** False when the site changed while the answer was made: it must not be kept. */
  stillCurrent: () => Promise<boolean>;
  waitUntil?: (p: Promise<unknown>) => void;
}): Promise<Answer> {
  // A cache that fails never fails a page.
  const hit = await opts.cache.match(opts.key).catch(() => undefined);
  if (hit) return fromCache(hit, opts.ifNoneMatch);

  const res = await opts.render();
  if (res.status !== 200 || !(res.body instanceof Uint8Array)) return res;
  if (res.body.byteLength <= MAX_BYTES && isShared(res.headers)) {
    const headers = new Headers(res.headers);
    for (const name of KEPT) {
      if (res.headers[name]) headers.set(`x-eolian-${name}`, res.headers[name]);
      headers.delete(name);
    }
    headers.set('cache-control', `public, max-age=${opts.ttl}`);
    const copy = new Response(res.body.slice(), { status: 200, headers });
    const store = opts
      .stillCurrent()
      .then((ok) => (ok ? opts.cache.put(opts.key, copy) : undefined))
      .catch(() => undefined);
    if (opts.waitUntil) opts.waitUntil(store);
    else await store;
  }
  const etag = res.headers.etag;
  return etag && etagMatches(opts.ifNoneMatch, etag)
    ? { status: 304, headers: res.headers, body: null }
    : res;
}
