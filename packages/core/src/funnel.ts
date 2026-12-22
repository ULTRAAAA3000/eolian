import { dayOf } from './analytics';
import type { Runtime, SqlDatabase } from './ports';

/**
 * Where people drop between visiting eolian.app, signing up, making a site and publishing it.
 * Visits are counted like visits of published sites (analytics.ts: no cookies, no addresses kept);
 * the rest comes from accounts and from `funnel_sites` (schema.ts, filled by triggers).
 *
 * Every step is nested in the one before it, over the cohort that started in the period.
 */

/** Stands in for a site id in the visit totals. Real ids look like "site_...". */
export const HOME_SITE_ID = '_eolian';
/** The same for the sign-up page alone. */
export const SIGNUP_SITE_ID = '_eolian_signup';

const DAY_MS = 86_400_000;

export interface SiteSteps {
  made: number;
  published: number;
  /** Published and owned by an account (made by one, or claimed). */
  owned: number;
  /** Owned sites old enough to have had a second week (14 days). */
  dueWeek2: number;
  /** Of those, edited in days 8 to 14. */
  week2: number;
}

export interface FunnelReport {
  days: number;
  from: string;
  to: string;
  /** First day a visit was counted, null before the first one. */
  visitsSince: string | null;
  /** Daily unique visitors of eolian.app, summed over the days. */
  visitors: number;
  /** Of them, those who reached the sign-up page. */
  signupVisitors: number;
  /** Where visitors came from ("" means typed in, a bookmark or an app that hides it). */
  sources: { name: string; count: number }[];
  accounts: {
    made: number;
    /** Accounts made since visits are counted: the number to set against `visitors`. */
    madeSinceVisits: number;
    withSite: number;
    published: number;
    dueWeek2: number;
    week2: number;
  };
  /** Sites by how they started. An agent without an account makes them for 48 hours. */
  sites: { withAccount: SiteSteps; withoutAccount: SiteSteps };
}

export function createFunnel(db: SqlDatabase, rt: Runtime) {
  async function funnelReport(opts: { days?: number } = {}): Promise<FunnelReport> {
    const days = Math.min(Math.max(Math.trunc(opts.days ?? 30), 1), 365);
    const now = rt.now();
    const from = dayOf(now - (days - 1) * DAY_MS);
    const since = Date.parse(`${from}T00:00:00Z`);
    /** Anything started before this has had its whole second week. */
    const due = now - 14 * DAY_MS;

    const visits = await db
      .prepare(
        `SELECT
           (SELECT MIN(day) FROM analytics_daily WHERE site_id = ?1 AND kind = 'view') AS first,
           (SELECT SUM(visitors) FROM analytics_daily
              WHERE site_id = ?1 AND kind = 'view' AND day >= ?2) AS visitors`,
      )
      .bind(HOME_SITE_ID, from)
      .first<{ first: string | null; visitors: number | null }>();
    const visitsSince = visits?.first ?? null;
    // The sign-up page has totals of its own, so people are counted once a day there too.
    const signup = await db
      .prepare(`SELECT SUM(visitors) AS n FROM analytics_daily WHERE site_id = ? AND day >= ?`)
      .bind(SIGNUP_SITE_ID, from)
      .first<{ n: number | null }>();
    const sources = (
      await db
        .prepare(
          `SELECT source AS name, SUM(visitors) AS count FROM analytics_daily
           WHERE site_id = ? AND kind = 'view' AND day >= ? AND source != 'internal'
           GROUP BY source HAVING SUM(visitors) > 0 ORDER BY count DESC, name LIMIT 15`,
        )
        .bind(HOME_SITE_ID, from)
        .all<{ name: string; count: number }>()
    ).results;

    const countingFrom = Math.max(
      since,
      visitsSince ? Date.parse(`${visitsSince}T00:00:00Z`) : now + DAY_MS,
    );
    const a = await db
      .prepare(
        `WITH people AS (
           SELECT a.created_at AS at,
             EXISTS (SELECT 1 FROM funnel_sites f WHERE f.account_id = a.id) AS site,
             EXISTS (SELECT 1 FROM funnel_sites f
                       WHERE f.account_id = a.id AND f.published_at IS NOT NULL) AS published,
             EXISTS (SELECT 1 FROM funnel_sites f WHERE f.account_id = a.id
                       AND f.published_at IS NOT NULL AND f.week2_at IS NOT NULL) AS week2
           FROM accounts a WHERE a.created_at >= ?1
         )
         SELECT COUNT(*) AS made, SUM(at >= ?3) AS since_visits, SUM(site) AS with_site,
           SUM(published) AS published, SUM(published AND at <= ?2) AS due,
           SUM(week2 AND at <= ?2) AS week2
         FROM people`,
      )
      .bind(since, due, countingFrom)
      .first<Record<string, number | null>>();

    const rows = (
      await db
        .prepare(
          `SELECT no_account AS no_account, COUNT(*) AS made,
             SUM(published_at IS NOT NULL) AS published,
             SUM(published_at IS NOT NULL AND account_id IS NOT NULL) AS owned,
             SUM(published_at IS NOT NULL AND account_id IS NOT NULL AND created_at <= ?2) AS due,
             SUM(published_at IS NOT NULL AND account_id IS NOT NULL AND created_at <= ?2
                 AND week2_at IS NOT NULL) AS week2
           FROM funnel_sites WHERE created_at >= ?1 GROUP BY no_account`,
        )
        .bind(since, due)
        .all<Record<string, number | null>>()
    ).results;
    const steps = (noAccount: number): SiteSteps => {
      const r = rows.find((x) => Number(x.no_account) === noAccount);
      return {
        made: Number(r?.made ?? 0),
        published: Number(r?.published ?? 0),
        owned: Number(r?.owned ?? 0),
        dueWeek2: Number(r?.due ?? 0),
        week2: Number(r?.week2 ?? 0),
      };
    };

    return {
      days,
      from,
      to: dayOf(now),
      visitsSince,
      visitors: Number(visits?.visitors ?? 0),
      signupVisitors: Number(signup?.n ?? 0),
      sources,
      accounts: {
        made: Number(a?.made ?? 0),
        madeSinceVisits: Number(a?.since_visits ?? 0),
        withSite: Number(a?.with_site ?? 0),
        published: Number(a?.published ?? 0),
        dueWeek2: Number(a?.due ?? 0),
        week2: Number(a?.week2 ?? 0),
      },
      sites: { withAccount: steps(0), withoutAccount: steps(1) },
    };
  }

  return { funnelReport };
}
