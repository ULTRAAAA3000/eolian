import type { Runtime, SqlDatabase } from './ports';

/**
 * Visitor statistics without cookies. Pages are counted on the server when they are served, so
 * sites carry no analytics script and visitors get nothing stored in their browser.
 *
 * What is kept: daily totals per site (page, source, device, country). IP addresses and user
 * agents are never stored. To count a person once a day they are hashed together with a random
 * salt that lives for that day only; after the salt is deleted the hashes cannot be traced back.
 */

/** Totals older than this are deleted. 13 months, so a month can be compared with last year's. */
export const ANALYTICS_KEEP_DAYS = 400;

const MAX_PATH = 200;
const MAX_SOURCE = 100;
/** New source names one isolate accepts per site and day; referrers are visitor-controlled. */
const MAX_NEW_SOURCES = 200;
/** The same for page addresses: a single-page app answers 200 at any address. */
const MAX_NEW_PATHS = 500;

/** Crawlers of AI assistants and AI search. Their visits are reported apart from people. */
const AI_AGENTS =
  /(GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|PerplexityBot|Perplexity-User|Amazonbot|Bytespider|CCBot|meta-externalagent|DuckAssistBot|MistralAI-User)/i;

const BOTS =
  /bot\b|bot\/|crawl|spider|slurp|scrape|headless|lighthouse|pagespeed|preview|monitor|uptime|curl\/|wget\/|python|httpclient|okhttp|go-http|node-fetch|axios|facebookexternalhit|whatsapp|eolian-live-check/i;

/** One served page, as the host saw the request. */
export interface PageView {
  siteId: string;
  /** Path of the page served, e.g. "/about". */
  path: string;
  userAgent: string | null;
  /** Used only inside the daily hash, never stored. */
  ip: string | null;
  country?: string | null;
  referrer?: string | null;
  /** Query string of the address, for utm_source / ref. */
  search?: string | null;
  /** Hostname the page was served on: a referrer from it is a click inside the site. */
  host: string;
}

export interface Count {
  name: string;
  count: number;
}

export interface AnalyticsReport {
  days: number;
  /** First and last day included, YYYY-MM-DD (UTC). */
  from: string;
  to: string;
  views: number;
  /** Daily unique visitors, summed over the days. */
  visitors: number;
  /** Form messages received. */
  leads: number;
  /** The same numbers for the period of equal length just before. */
  previous: { views: number; visitors: number; leads: number };
  daily: { day: string; views: number; visitors: number; leads: number }[];
  pages: Count[];
  /** Where visitors came from ("" means typed in, a bookmark or an app that hides it). */
  sources: Count[];
  devices: Count[];
  countries: Count[];
  forms: Count[];
  /** Pages fetched by AI assistants and AI search crawlers, by crawler. */
  aiReaders: Count[];
}

const DAY_MS = 86_400_000;
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** "/", "/about" for about.html, "/blog" for blog/index.html. */
export function pagePath(file: string): string {
  const p = file.replace(/(^|\/)index\.html?$/i, '$1').replace(/\.html?$/i, '');
  return `/${p}`.replace(/(.)\/$/, '$1').slice(0, MAX_PATH);
}

export function deviceOf(userAgent: string): 'phone' | 'tablet' | 'computer' {
  if (/ipad|tablet|android(?!.*mobile)/i.test(userAgent)) return 'tablet';
  if (/mobi|iphone|ipod|android/i.test(userAgent)) return 'phone';
  return 'computer';
}

/** The site or campaign a visit came from, "" for direct, null for a click inside the site. */
export function sourceOf(
  referrer: string | null | undefined,
  search: string | null | undefined,
  host: string,
): string | null {
  const bare = (h: string) =>
    h
      .toLowerCase()
      .replace(/:\d+$/, '')
      .replace(/^www\./, '');
  let from = '';
  try {
    if (referrer) from = bare(new URL(referrer).host);
  } catch {
    // Not an address: treat as direct.
  }
  if (from && from === bare(host)) return null;
  const q = new URLSearchParams(search ?? '');
  const tag = (q.get('utm_source') ?? q.get('ref') ?? '').trim().toLowerCase();
  return (/^[a-z0-9][a-z0-9._ -]*$/.test(tag) ? tag : from).slice(0, MAX_SOURCE);
}

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

const UPSERT = `INSERT INTO analytics_daily (site_id, day, kind, path, source, device, country, views, visitors)`;
const ADD = `ON CONFLICT (site_id, day, kind, path, source, device, country)
  DO UPDATE SET views = views + excluded.views, visitors = visitors + excluded.visitors`;

/** Statement that counts one form message, for the batch that stores it. */
export function leadStatement(db: SqlDatabase, siteId: string, form: string, now: number) {
  return db
    .prepare(`${UPSERT} VALUES (?, ?, 'lead', ?, '', '', '', 1, 0) ${ADD}`)
    .bind(siteId, dayOf(now), form);
}

export function createAnalytics(db: SqlDatabase, rt: Runtime) {
  const salts = new Map<string, string>();
  const newSources = new Map<string, Set<string>>();
  const newPaths = new Map<string, Set<string>>();

  async function saltOf(day: string): Promise<string> {
    const cached = salts.get(day);
    if (cached) return cached;
    await db
      .prepare(`INSERT OR IGNORE INTO analytics_salts (day, salt) VALUES (?, ?)`)
      .bind(day, rt.id('salt'))
      .run();
    const row = await db
      .prepare(`SELECT salt FROM analytics_salts WHERE day = ?`)
      .bind(day)
      .first<{ salt: string }>();
    salts.clear();
    salts.set(day, row!.salt);
    return row!.salt;
  }

  /**
   * Both values come from the visitor and each new one is a new row in the shared database, so
   * past the cap they are counted together. The memory is per isolate: it bounds growth, it is
   * not an exact quota.
   */
  function capped(
    memory: Map<string, Set<string>>,
    max: number,
    other: string,
    siteId: string,
    day: string,
    value: string,
  ): string {
    if (!value) return value;
    const key = `${siteId}|${day}`;
    let seen = memory.get(key);
    if (!seen) {
      if (memory.size > 500) memory.clear();
      memory.set(key, (seen = new Set()));
    }
    if (seen.has(value)) return value;
    if (seen.size >= max) return other;
    seen.add(value);
    return value;
  }

  /** Counts a served page. Robots are left out, except AI crawlers, which are counted apart. */
  async function recordPageView(v: PageView): Promise<'person' | 'ai' | 'skipped'> {
    const ua = v.userAgent ?? '';
    const day = dayOf(rt.now());
    const path = capped(
      newPaths,
      MAX_NEW_PATHS,
      '(other)',
      v.siteId,
      day,
      v.path.slice(0, MAX_PATH),
    );
    const ai = AI_AGENTS.exec(ua)?.[1];
    if (ai) {
      await db
        .prepare(`${UPSERT} VALUES (?, ?, 'ai', ?, ?, '', '', 1, 0) ${ADD}`)
        .bind(v.siteId, day, path, ai)
        .run();
      return 'ai';
    }
    if (!ua || BOTS.test(ua)) return 'skipped';

    const hash = (await sha256Hex(`${await saltOf(day)}|${v.siteId}|${v.ip ?? ''}|${ua}`)).slice(
      0,
      32,
    );
    const from = sourceOf(v.referrer, v.search, v.host);
    const source =
      from === null
        ? 'internal'
        : capped(newSources, MAX_NEW_SOURCES, 'other', v.siteId, day, from);
    const country = /^[A-Z]{2}$/.test(v.country ?? '') && v.country !== 'XX' ? v.country! : '';
    // One transaction: the visitor is new only if the hash is not there yet.
    await db.batch([
      db
        .prepare(
          `${UPSERT} VALUES (?1, ?2, 'view', ?3, ?4, ?5, ?6, 1,
             NOT EXISTS (SELECT 1 FROM analytics_seen WHERE site_id = ?1 AND day = ?2 AND hash = ?7)) ${ADD}`,
        )
        .bind(v.siteId, day, path, source, deviceOf(ua), country, hash),
      db
        .prepare(`INSERT OR IGNORE INTO analytics_seen (site_id, day, hash) VALUES (?, ?, ?)`)
        .bind(v.siteId, day, hash),
    ]);
    return 'person';
  }

  async function analyticsReport(
    siteId: string,
    opts: { days?: number } = {},
  ): Promise<AnalyticsReport> {
    const days = Math.min(Math.max(Math.trunc(opts.days ?? 30), 1), 365);
    const now = rt.now();
    const to = dayOf(now);
    const from = dayOf(now - (days - 1) * DAY_MS);
    const previousFrom = dayOf(now - (2 * days - 1) * DAY_MS);

    const q = async <T>(sql: string, ...values: unknown[]) =>
      (
        await db
          .prepare(sql)
          .bind(siteId, ...values)
          .all<T>()
      ).results;
    const totals = `SUM(CASE WHEN kind = 'view' THEN views ELSE 0 END) AS views,
      SUM(visitors) AS visitors, SUM(CASE WHEN kind = 'lead' THEN views ELSE 0 END) AS leads`;
    type Totals = { views: number | null; visitors: number | null; leads: number | null };
    const numbers = (t?: Totals) => ({
      views: t?.views ?? 0,
      visitors: t?.visitors ?? 0,
      leads: t?.leads ?? 0,
    });
    /** Top rows of one column. `what` is a column name from this file, never input. */
    const top = (what: string, sum: string, kind: string, extra = '') =>
      q<Count>(
        `SELECT ${what} AS name, SUM(${sum}) AS count FROM analytics_daily
         WHERE site_id = ? AND day >= ? AND kind = ? ${extra}
         GROUP BY ${what} HAVING SUM(${sum}) > 0 ORDER BY count DESC, name LIMIT 10`,
        from,
        kind,
      );

    const [daily, previous, pages, sources, devices, countries, forms, aiReaders] =
      await Promise.all([
        q<Totals & { day: string }>(
          `SELECT day, ${totals} FROM analytics_daily WHERE site_id = ? AND day >= ? GROUP BY day`,
          from,
        ),
        q<Totals>(
          `SELECT ${totals} FROM analytics_daily WHERE site_id = ? AND day >= ? AND day < ?`,
          previousFrom,
          from,
        ),
        top('path', 'views', 'view'),
        top('source', 'visitors', 'view', `AND source != 'internal'`),
        top('device', 'visitors', 'view'),
        top('country', 'visitors', 'view', `AND country != ''`),
        top('path', 'views', 'lead'),
        top('source', 'views', 'ai'),
      ]);

    const byDay = new Map(daily.map((d) => [d.day, d]));
    const series = Array.from({ length: days }, (_, i) => {
      const day = dayOf(now - (days - 1 - i) * DAY_MS);
      return { day, ...numbers(byDay.get(day)) };
    });
    const sum = (key: 'views' | 'visitors' | 'leads') => series.reduce((n, d) => n + d[key], 0);

    return {
      days,
      from,
      to,
      views: sum('views'),
      visitors: sum('visitors'),
      leads: sum('leads'),
      previous: numbers(previous[0]),
      daily: series,
      pages,
      sources,
      devices,
      countries,
      forms,
      aiReaders,
    };
  }

  return { recordPageView, analyticsReport };
}

/** Daily cleanup: yesterday's salts and hashes, and totals past the retention period. */
export async function purgeAnalytics(deps: { db: SqlDatabase; now?: number }): Promise<void> {
  const now = deps.now ?? Date.now();
  const today = dayOf(now);
  await deps.db.batch([
    deps.db.prepare(`DELETE FROM analytics_salts WHERE day < ?`).bind(today),
    deps.db.prepare(`DELETE FROM analytics_seen WHERE day < ?`).bind(today),
    deps.db
      .prepare(`DELETE FROM analytics_daily WHERE day < ?`)
      .bind(dayOf(now - ANALYTICS_KEEP_DAYS * DAY_MS)),
    // The funnel (funnel.ts) is kept as long as the visit totals.
    deps.db
      .prepare(`DELETE FROM funnel_sites WHERE created_at < ?`)
      .bind(now - ANALYTICS_KEEP_DAYS * DAY_MS),
  ]);
}
