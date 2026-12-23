/**
 * Watch is part of every published site with an owner, not an extension. Once a day it looks at
 * what a publish check cannot see: what broke afterwards. Plain code, no model is called.
 * It never changes a live site: a repair goes into the draft and the owner publishes it.
 */
import { endsAt } from '../canon/doc';
import type { CanonDoc } from '../canon/doc';
import { CoreError } from '../errors';
import type { CustomDomain } from '../domains';
import type { Runtime, SqlDatabase, SqlStatement } from '../ports';
import type { Report } from '../warden';
import { linksOf, unlink, type Page } from './scan';
import type { StoredIssue, WatchIssue, WatchNet } from './types';

export * from './types';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const CHECK_EVERY = DAY;
/** A dead link is only believed when it is still dead this much later. */
const CONFIRM_AFTER = 6 * HOUR;
/** The owner can ask for a fresh look this often. */
export const CHECK_NOW_MS = 10 * 60_000;
export const MAX_LINKS = 40;
const LINKS_AT_ONCE = 5;
/** The most files one write to a draft takes. */
const FILES_PER_WRITE = 100;
/** Links that already failed get at most this much of MAX_LINKS, so the others keep a turn. */
const MAX_KNOWN = 30;
/** No new link is asked after this long: slow servers must not hold up the cron or the screen. */
const LINKS_MS = 30_000;
const DOMAIN_WARN_DAYS = 30;
/** A little under a day, so that a letter never misses the look that comes a day later. */
const MAIL_EVERY = DAY - HOUR;
/** What went away is remembered this long: coming back is not news, and "fine" stays fine. */
const REMEMBER = 7 * DAY;

export interface WatchDeps {
  getSite(siteId: string): Promise<{
    id: string;
    slug: string;
    status: string;
    liveCommitId: string | null;
  }>;
  /** Pages of the live site: the files, and the pages built from lists. */
  livePages(siteId: string): Promise<{ pages: Page[]; files: Set<string> }>;
  listDomains(siteId: string): Promise<CustomDomain[]>;
  canon(siteId: string): Promise<CanonDoc | null>;
  /** Warden's report on the live site, or null when Warden is off. */
  warden(siteId: string): Promise<Report | null>;
  /** Paths of every page that is a file on the live site, however many there are. */
  pageFiles(siteId: string): Promise<string[]>;
  /** False when there are unpublished changes. A draft without any is cleared away. */
  startDraft(siteId: string): Promise<boolean>;
  readDraft(siteId: string, path: string): Promise<string>;
  writeDraft(siteId: string, ops: { path: string; content: Uint8Array }[]): Promise<unknown>;
}

export interface WatchOptions {
  /** Hosts that are Eolian's own: they are never fetched. A leading dot means any subdomain. */
  ownHosts: string[];
}

export interface WatchState {
  emails: boolean;
  checkedAt: number | null;
  /** The version that was looked at, so that a newer one is looked at again. */
  checkedCommit: string | null;
  issues: StoredIssue[];
}

interface IssueRow {
  key: string;
  body: string;
  seen: number;
  first_at: number;
  mailed_at: number | null;
  dismissed: number;
  gone_at: number | null;
}

/** What one part of a look found, and the keys it could not tell about this time. */
interface Found {
  issues: WatchIssue[];
  unsure?: string[];
}

/** `n` of the list, others each day, so that everything gets its turn. */
function turn<T>(list: T[], n: number, day: number): T[] {
  if (list.length <= n) return list;
  const from = (day * n) % list.length;
  return [...list.slice(from), ...list.slice(0, from)].slice(0, n);
}

/** An issue counts once it was seen twice (dead links) or straight away (everything else). */
const CONFIRMED = 2;

const date = (ms: number) =>
  new Date(ms).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
};

export const isOwnHost = (host: string, own: string[]) =>
  own.some((o) => (o.startsWith('.') ? host.endsWith(o) || host === o.slice(1) : host === o));

export function createWatch(db: SqlDatabase, rt: Runtime, deps: WatchDeps) {
  const rows = async (siteId: string) =>
    (
      await db
        .prepare(
          `SELECT key, body, seen, first_at, mailed_at, dismissed, gone_at FROM watch_issues
           WHERE site_id = ? ORDER BY first_at, key`,
        )
        .bind(siteId)
        .all<IssueRow>()
    ).results;

  const toIssue = (r: IssueRow): StoredIssue => ({
    ...(JSON.parse(r.body) as WatchIssue),
    since: r.first_at,
    dismissed: r.dismissed === 1,
  });

  async function watchState(siteId: string): Promise<WatchState> {
    const site = await db
      .prepare(`SELECT emails, checked_at, checked_commit FROM watch_sites WHERE site_id = ?`)
      .bind(siteId)
      .first<{ emails: number; checked_at: number | null; checked_commit: string | null }>();
    return {
      emails: site ? site.emails === 1 : true,
      checkedAt: site?.checked_at ?? null,
      checkedCommit: site?.checked_commit ?? null,
      issues: (await rows(siteId)).filter((r) => r.seen >= CONFIRMED).map(toIssue),
    };
  }

  /**
   * How many things need the owner, per site of an account. A site published since the last
   * look is left out until it was looked at again: what was found may be repaired by now.
   */
  async function watchCounts(accountId: string): Promise<Map<string, number>> {
    const found = await db
      .prepare(
        `SELECT i.site_id AS id, COUNT(*) AS n FROM sites s
         JOIN watch_issues i ON i.site_id = s.id
         JOIN watch_sites w ON w.site_id = s.id AND w.checked_commit IS s.live_commit_id
         WHERE s.account_id = ? AND i.dismissed = 0 AND i.seen >= ${CONFIRMED}
         GROUP BY i.site_id`,
      )
      .bind(accountId)
      .all<{ id: string; n: number }>();
    return new Map(found.results.map((r) => [r.id, r.n]));
  }

  const ensure = (siteId: string) =>
    db
      .prepare(`INSERT OR IGNORE INTO watch_sites (site_id, next_at) VALUES (?, ?)`)
      .bind(siteId, rt.now())
      .run();

  async function setWatchEmails(siteId: string, on: boolean): Promise<void> {
    await ensure(siteId);
    await db
      .prepare(`UPDATE watch_sites SET emails = ? WHERE site_id = ?`)
      .bind(on ? 1 : 0, siteId)
      .run();
  }

  /** "This is fine": stays quiet for as long as the same thing is found. */
  async function dismissIssue(siteId: string, key: string, dismissed = true): Promise<void> {
    await db
      .prepare(`UPDATE watch_issues SET dismissed = ? WHERE site_id = ? AND key = ?`)
      .bind(dismissed ? 1 : 0, siteId, key)
      .run();
  }

  /** New sites and sites with a newer version get their turn. Run once an hour: it reads all. */
  async function enqueueWatch(): Promise<void> {
    await db
      .prepare(
        `INSERT OR IGNORE INTO watch_sites (site_id, next_at)
         SELECT id, ? FROM sites WHERE status = 'claimed' AND live_commit_id IS NOT NULL`,
      )
      .bind(rt.now())
      .run();
    await db
      .prepare(
        `UPDATE watch_sites SET next_at = ?1 WHERE next_at > ?1 AND checked_commit IS NOT NULL
         AND checked_commit IS NOT (SELECT live_commit_id FROM sites WHERE id = watch_sites.site_id)`,
      )
      .bind(rt.now())
      .run();
  }

  /**
   * Takes the next sites whose turn it is. Each is put off first, so a crash never loops; in one
   * statement, so that two runs of the cron that overlap never take the same site.
   */
  async function dueForWatch(limit: number): Promise<string[]> {
    const due = await db
      .prepare(
        `UPDATE watch_sites SET next_at = ?1 + ${CHECK_EVERY} WHERE next_at <= ?1 AND site_id IN
           (SELECT site_id FROM watch_sites WHERE next_at <= ?1 ORDER BY next_at LIMIT ?2)
         RETURNING site_id`,
      )
      .bind(rt.now(), limit)
      .all<{ site_id: string }>();
    return due.results.map((r) => r.site_id);
  }

  async function checkLinks(
    pages: Page[],
    before: Map<string, IssueRow>,
    net: WatchNet,
    own: string[],
    files: Set<string>,
  ): Promise<Found> {
    const where = new Map<string, string>();
    for (const page of pages) {
      for (const url of linksOf(page.html).links) {
        const host = hostOf(url);
        if (host && !isOwnHost(host, own) && !where.has(url)) where.set(url, page.path);
      }
    }
    // Links already under suspicion are looked at first, whatever the number on the site.
    const all = [...where.keys()];
    const known = (url: string) => (before.get(`link:${url}`)?.seen ?? 0) > 0;
    const started = rt.now();
    const day = Math.floor(started / DAY);
    const again = turn(all.filter(known), MAX_KNOWN, day);
    const asked = [
      ...again,
      ...turn(
        all.filter((url) => !known(url)),
        MAX_LINKS - again.length,
        day,
      ),
    ];
    const issues: WatchIssue[] = [];
    const reached = new Set(asked);
    const unsure = all.filter((url) => !reached.has(url)).map((url) => `link:${url}`);
    for (let i = 0; i < asked.length; i += LINKS_AT_ONCE) {
      if (rt.now() - started > LINKS_MS) {
        unsure.push(...asked.slice(i).map((url) => `link:${url}`));
        break;
      }
      await Promise.all(
        asked.slice(i, i + LINKS_AT_ONCE).map(async (url) => {
          const state = await net.link(url).catch(() => 'unknown' as const);
          if (state === 'unknown') unsure.push(`link:${url}`);
          if (state !== 'gone') return;
          const path = where.get(url)!;
          issues.push({
            key: `link:${url}`,
            kind: 'link',
            title: 'A link leads nowhere',
            detail: `${url} on ${path} no longer opens.`,
            path,
            // A page built from a list has no file of its own to repair.
            ...(files.has(path) ? { fix: { type: 'unlink', url } } : {}),
          });
        }),
      );
    }
    return { issues, unsure };
  }

  function checkForms(pages: Page[], slug: string, own: string[]): WatchIssue[] {
    const issues = new Map<string, WatchIssue>();
    for (const page of pages) {
      for (const action of linksOf(page.html).forms) {
        const host = hostOf(action);
        if (!host || !isOwnHost(host, own)) continue;
        const to = /^\/f\/([a-z0-9-]+)\//.exec(new URL(action).pathname)?.[1];
        if (!to || to === slug) continue;
        // The other site is part of the key: "fine" for one address says nothing about the next.
        const key = `form:${page.path}:${to}`;
        issues.set(key, {
          key,
          kind: 'form',
          title: 'A form sends to another site',
          detail: `The form on ${page.path} posts to the site "${to}", so you do not get what visitors write.`,
          path: page.path,
        });
      }
    }
    return [...issues.values()];
  }

  async function checkMail(siteId: string): Promise<WatchIssue[]> {
    const lost = await db
      .prepare(
        `SELECT COUNT(*) AS n, MAX(created_at) AS newest FROM form_submissions
         WHERE site_id = ?1 AND spam = 0 AND notified_at IS NULL AND created_at > ?2 AND created_at < ?3
           AND NOT EXISTS (SELECT 1 FROM form_settings WHERE site_id = ?1 AND notify_email = 0)`,
      )
      .bind(siteId, rt.now() - 7 * DAY, rt.now() - HOUR)
      .first<{ n: number; newest: number }>();
    if (!lost?.n) return [];
    return [
      {
        // A new week of losses is news again, also after "This is fine".
        key: `mail:${Math.floor(lost.newest / (7 * DAY))}`,
        kind: 'mail',
        title: 'Messages did not reach your inbox',
        detail: `${lost.n} ${lost.n === 1 ? 'message' : 'messages'} from the last 7 days could not be emailed to you. ${lost.n === 1 ? 'It waits' : 'They wait'} in the dashboard.`,
        screen: 'messages',
      },
    ];
  }

  async function checkDomains(siteId: string, before: string[], net: WatchNet): Promise<Found> {
    const issues: WatchIssue[] = [];
    const unsure: string[] = [];
    for (const d of await deps.listDomains(siteId)) {
      // A claim that never worked is the owner's to-do on the domain screen, not a breakage.
      if (d.status === 'failed' && d.verifiedAt === null && d.error?.includes('disappeared')) {
        issues.push({
          key: `domain:${d.hostname}:off`,
          kind: 'domain',
          title: `${d.hostname} no longer opens your site`,
          detail: `The TXT record that proves the domain is yours stayed away, so the domain was switched off. Put the record back where you manage ${d.hostname}, then check the domain again in the dashboard.`,
        });
      } else if (d.missingSince !== null) {
        issues.push({
          key: `domain:${d.hostname}`,
          kind: 'domain',
          title: `${d.hostname} is losing its connection`,
          detail: `The TXT record that proves the domain is yours is gone. Put it back where you manage ${d.hostname}, or the domain is switched off within 3 days.`,
        });
      }
      if (d.verifiedAt === null) continue;
      const ends = await net.domainExpiry(d.hostname).catch(() => null);
      if (ends === null) {
        // The registry did not answer: what it said last time still stands.
        unsure.push(...before.filter((key) => key.startsWith(`expiry:${d.hostname}:`)));
        continue;
      }
      if (ends - rt.now() > DOMAIN_WARN_DAYS * DAY) continue;
      const over = ends <= rt.now();
      issues.push({
        key: `expiry:${d.hostname}:${ends}`,
        kind: 'domain',
        title: over ? `The registration of ${d.hostname} ran out` : `${d.hostname} expires soon`,
        detail: `Its registration ${over ? 'ended' : 'ends'} on ${date(ends)}. If it does not renew by itself, renew it at the company you bought it from.`,
      });
    }
    return { issues, unsure };
  }

  /** Facts about to end. Ended ones are taken off the pages and reported by Canon itself. */
  async function checkFacts(siteId: string): Promise<WatchIssue[]> {
    const doc = await deps.canon(siteId);
    if (!doc) return [];
    const now = rt.now();
    const issues: WatchIssue[] = [];
    for (const fact of doc.facts) {
      const ends = endsAt(fact, doc.timezone);
      if (ends === null || ends <= now || ends - now > 3 * DAY) continue;
      issues.push({
        key: `fact:${fact.id}:${fact.until}`,
        kind: 'fact',
        title: `"${fact.label}" ends soon`,
        detail: `It holds until ${fact.until}, then it leaves your pages. Give it a new date or value if it goes on.`,
        screen: 'facts',
      });
    }
    return issues;
  }

  async function checkRules(siteId: string): Promise<WatchIssue[]> {
    const report = await deps.warden(siteId);
    return (report?.items ?? [])
      .filter((i) => i.state === 'violated' && !i.stale)
      .map((i) => ({
        key: `rules:${i.id}`,
        kind: 'rules',
        title: i.title,
        detail: `${i.detail} Warden only monitors: this is not legal advice.`,
        ...(i.paths[0] ? { path: i.paths[0] } : {}),
        screen: 'warden',
      }));
  }

  /**
   * Looks at one site and writes down what needs the owner. A part that fails keeps what it
   * said last time: not knowing is not the same as being fixed.
   */
  async function checkSite(siteId: string, net: WatchNet, opts: WatchOptions) {
    await ensure(siteId);
    const site = await deps.getSite(siteId);
    if (site.status !== 'claimed' || !site.liveCommitId) {
      await db.batch([
        db.prepare(`DELETE FROM watch_issues WHERE site_id = ?`).bind(siteId),
        db
          .prepare(
            `UPDATE watch_sites SET checked_at = NULL, checked_commit = NULL WHERE site_id = ?`,
          )
          .bind(siteId),
      ]);
      return { issues: [] as StoredIssue[] };
    }
    const before = new Map((await rows(siteId)).map((r) => [r.key, r]));
    const found: WatchIssue[] = [];
    const keep = new Set<string>();
    const failed: string[] = [];
    const part = async (prefixes: string[], run: () => Promise<Found>) => {
      try {
        const { issues, unsure = [] } = await run();
        found.push(...issues);
        for (const key of unsure) keep.add(key);
      } catch (e) {
        console.error('watch check failed', siteId, prefixes[0], e);
        failed.push(prefixes[0]!);
        for (const key of before.keys()) {
          if (prefixes.some((p) => key === p || key.startsWith(`${p}:`))) keep.add(key);
        }
      }
    };
    const own = [
      ...opts.ownHosts,
      ...(await deps.listDomains(siteId)).map((d) => d.hostname.toLowerCase()),
    ];
    let live: Awaited<ReturnType<WatchDeps['livePages']>> | null = null;
    const pages = async () => (live ??= await deps.livePages(siteId));
    await part(['link'], async () => {
      const { pages: list, files } = await pages();
      return checkLinks(list, before, net, own, files);
    });
    await part(['form'], async () => ({
      issues: checkForms((await pages()).pages, site.slug, own),
    }));
    await part(['mail'], async () => ({ issues: await checkMail(siteId) }));
    await part(['domain', 'expiry'], () => checkDomains(siteId, [...before.keys()], net));
    await part(['fact'], async () => ({ issues: await checkFacts(siteId) }));
    await part(['rules'], async () => ({ issues: await checkRules(siteId) }));

    const now = rt.now();
    const current = new Set(found.map((i) => i.key));
    let suspects = false;
    const statements: SqlStatement[] = [];
    for (const [key, old] of before) {
      if (current.has(key)) continue;
      const drop = db
        .prepare(`DELETE FROM watch_issues WHERE site_id = ? AND key = ?`)
        .bind(siteId, key);
      if (old.seen === 0) {
        if (now - (old.gone_at ?? 0) > REMEMBER) statements.push(drop);
      } else if (keep.has(key)) {
        continue;
      } else if (old.mailed_at !== null || old.dismissed === 1) {
        statements.push(
          db
            .prepare(`UPDATE watch_issues SET seen = 0, gone_at = ? WHERE site_id = ? AND key = ?`)
            .bind(now, siteId, key),
        );
      } else statements.push(drop);
    }
    for (const issue of found) {
      const old = before.get(issue.key);
      let seen = CONFIRMED;
      if (issue.kind === 'link') {
        if (!old || old.seen === 0) seen = 1;
        else if (old.seen < CONFIRMED && now - old.first_at < CONFIRM_AFTER) seen = 1;
        if (seen < CONFIRMED) suspects = true;
      }
      statements.push(
        db
          .prepare(
            `INSERT INTO watch_issues (site_id, key, body, seen, first_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (site_id, key) DO UPDATE SET body = ?3, seen = ?4, gone_at = NULL,
               first_at = CASE WHEN seen = 0 THEN ?5 ELSE first_at END`,
          )
          .bind(siteId, issue.key, JSON.stringify(issue), seen, now),
      );
    }
    statements.push(
      db
        .prepare(
          `UPDATE watch_sites SET checked_at = ?, checked_commit = ?, next_at = ? WHERE site_id = ?`,
        )
        .bind(now, site.liveCommitId, now + (suspects ? CONFIRM_AFTER : CHECK_EVERY), siteId),
    );
    await db.batch(statements);
    return { issues: (await watchState(siteId)).issues, failed };
  }

  /**
   * What the owner has not been told yet. Nothing when they switched the mail off, and at most
   * one letter a day for a site. Call `markWatchMailed` once it was sent.
   */
  async function watchNews(siteId: string): Promise<StoredIssue[]> {
    const site = await db
      .prepare(`SELECT emails, mailed_at FROM watch_sites WHERE site_id = ?`)
      .bind(siteId)
      .first<{ emails: number; mailed_at: number | null }>();
    if (!site || site.emails !== 1) return [];
    if (site.mailed_at !== null && rt.now() - site.mailed_at < MAIL_EVERY) return [];
    return (await rows(siteId))
      .filter((r) => r.seen >= CONFIRMED && r.dismissed === 0 && r.mailed_at === null)
      .map(toIssue);
  }

  async function markWatchMailed(siteId: string, keys: string[]): Promise<void> {
    const now = rt.now();
    await db.batch([
      db.prepare(`UPDATE watch_sites SET mailed_at = ? WHERE site_id = ?`).bind(now, siteId),
      ...keys.map((key) =>
        db
          .prepare(`UPDATE watch_issues SET mailed_at = ? WHERE site_id = ? AND key = ?`)
          .bind(now, siteId, key),
      ),
    ]);
  }

  /**
   * Writes the repair of one issue into a new draft. An open draft is left alone, so that
   * publishing the repair never publishes something else with it.
   */
  async function fixIssue(siteId: string, key: string): Promise<string[]> {
    const issue = (await watchState(siteId)).issues.find((i) => i.key === key);
    if (!issue?.fix) throw new CoreError('invalid', 'There is nothing Eolian can repair here.');
    if (!(await deps.startDraft(siteId)))
      throw new CoreError(
        'conflict',
        'There are unpublished changes. Publish or discard them first, then fix this.',
      );
    const ops: { path: string; content: Uint8Array }[] = [];
    for (const path of await deps.pageFiles(siteId)) {
      const changed = unlink(await deps.readDraft(siteId, path), issue.fix.url);
      if (changed !== null) ops.push({ path, content: new TextEncoder().encode(changed) });
    }
    if (!ops.length) throw new CoreError('invalid', 'The link is no longer on your pages.');
    for (let i = 0; i < ops.length; i += FILES_PER_WRITE)
      await deps.writeDraft(siteId, ops.slice(i, i + FILES_PER_WRITE));
    return ops.map((o) => o.path);
  }

  return {
    watchState,
    watchCounts,
    setWatchEmails,
    dismissIssue,
    enqueueWatch,
    dueForWatch,
    checkSite,
    watchNews,
    markWatchMailed,
    fixIssue,
  };
}
