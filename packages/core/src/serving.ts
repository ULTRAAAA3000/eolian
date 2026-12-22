import type { CircleArea } from './circle/config';
import type { SqlDatabase } from './ports';
import type { Site } from './types';

/**
 * Everything that can change what a published site answers, read in one query. The serving Worker
 * keeps rendered answers in the edge cache under a key made from this, so it never has to purge:
 * after a publish, rollback, suspension or a new cookie banner the key is simply a different one.
 */
export interface ServingState {
  id: string;
  slug: string;
  name: string;
  accountId: string | null;
  status: Site['status'];
  /** Whether the owner lets the "Made with Eolian" line show. */
  badge: boolean;
  liveCommitId: string | null;
  expiresAt: number | null;
  /** Canon revision and the next moment a fact ends; null for a site without Canon. */
  canonRev: number | null;
  canonNextEnd: number | null;
  /** Extension scripts put into pages. */
  headScripts: string;
  /** Closed places (Circle). They decide what public pages and lists leave out, too. */
  closedAreas: CircleArea[];
}

interface Row {
  id: string;
  slug: string;
  name: string;
  account_id: string | null;
  status: Site['status'];
  badge: number;
  live_commit_id: string | null;
  expires_at: number | null;
  canon_rev: number | null;
  canon_next_end: number | null;
  head_scripts: string | null;
  closed_areas: string | null;
}

export function createServing(db: SqlDatabase) {
  async function servingState(by: { slug: string } | { id: string }): Promise<ServingState | null> {
    const [column, value] = 'slug' in by ? ['slug', by.slug] : ['id', by.id];
    const read = (circle: boolean, badge: boolean) =>
      db
        .prepare(
          `SELECT s.id, s.slug, s.name, s.account_id, s.status, s.live_commit_id, s.expires_at,
           ${badge ? 's.badge' : '1 AS badge'},
           k.rev AS canon_rev, k.next_end AS canon_next_end,
           (SELECT group_concat(extension_id || '=' || src, '|') FROM
              (SELECT extension_id, src FROM site_head_scripts WHERE site_id = s.id
               ORDER BY created_at, extension_id)) AS head_scripts,
           ${circle ? `(SELECT json_extract(config, '$.areas') FROM circle_sites WHERE site_id = s.id)` : 'NULL'}
             AS closed_areas
         FROM sites s LEFT JOIN canon_sites k ON k.site_id = s.id WHERE s.${column} = ?`,
        )
        .bind(value)
        .first<Row>();
    // Between a deploy and its migrations a table or column may be missing: nothing was closed or
    // switched off yet then.
    let circle = true;
    let badge = true;
    let r: Row | null;
    for (;;) {
      try {
        r = await read(circle, badge);
        break;
      } catch (e) {
        if (circle && /no such table:?\s*circle_/i.test(String(e))) circle = false;
        else if (badge && /no such column:?\s*s\.badge/i.test(String(e))) badge = false;
        else throw e;
      }
    }
    return r
      ? {
          id: r.id,
          slug: r.slug,
          name: r.name,
          accountId: r.account_id,
          status: r.status,
          badge: r.badge !== 0,
          liveCommitId: r.live_commit_id,
          expiresAt: r.expires_at,
          canonRev: r.canon_rev,
          canonNextEnd: r.canon_next_end,
          headScripts: r.head_scripts ?? '',
          closedAreas: r.closed_areas ? (JSON.parse(r.closed_areas) as CircleArea[]) : [],
        }
      : null;
  }

  return { servingState };
}

/**
 * If-None-Match as browsers send it: a list, and weak ("W/") once the edge has compressed the
 * answer. An exact comparison would send the whole file again every time.
 */
export function etagMatches(ifNoneMatch: string | null | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const bare = (t: string) => t.trim().replace(/^W\//, '');
  return ifNoneMatch.split(',').some((t) => bare(t) === bare(etag));
}
