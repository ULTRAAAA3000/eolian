/**
 * Watch is part of every published site with an owner, not an extension. Once a day it looks at
 * what a publish check cannot see: what broke afterwards. Plain code, no model is called.
 * It never changes a live site: a repair goes into the draft and the owner publishes it.
 */
import { endsAt } from '../canon/doc';
import type { CanonDoc } from '../canon/doc';
import { CoreError } from '../errors';
import type { CustomDomain } from '../domains';
import type { Runtime, SqlDatabase } from '../ports';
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
const DOMAIN_WARN_DAYS = 30;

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
  hasDraft(siteId: string): Promise<boolean>;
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
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
};

const isOwnHost = (host: string, own: string[]) =>
  own.some((o) => (o.startsWith('.') ? host.endsWith(o) || host === o.slice(1) : host === o));

export function createWatch(db: SqlDatabase, rt: Runtime, deps: WatchDeps) {
  const rows = async (siteId: string) =>
    (
      await db
        .prepare(
          `SELECT key, body, seen, first_at, mailed_at, dismissed FROM watch_issues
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

  /** Takes the next sites whose turn it is. Each is put off first, so a crash never loops. */
  async function dueForWatch(limit: number): Promise<string[]> {
    const due = await db
      .prepare(`SELECT site_id FROM watch_sites WHERE next_at <= ? ORDER BY next_at LIMIT ?`)
      .bind(rt.now(), limit)
      .all<{ site_id: string }>();
    const ids = due.results.map((r) => r.site_id);
    for (const id of ids) {
      await db
        .prepare(`UPDATE watch_sites SET next_at = ? WHERE site_id = ?`)
        .bind(rt.now() + CHECK_EVERY, id)
        .run();
    }
    return ids;
  }

  async function checkLinks(
    pages: Page[],
    before: Map<string, IssueRow>,
    net: WatchNet,
    own: string[],
    files: Set<string>,
  ): Promise<{ issues: WatchIssue[]; unsure: string[] }> {
    const where = new Map<string, string>();
    for (const page of pages) {
      for (const url of linksOf(page.html).links) {
        const host = hostOf(url);
        if (host && !isOwnHost(host, own) && !where.has(url)) where.set(url, page.path);
      }
    }
    // Links already under suspicion are looked at first, whatever the number on the site.
    const known = (url: string) => (before.has(`link:${url}`) ? 0 : 1);
    const all = [...where.keys()].sort((a, b) => known(a) - known(b));
    const asked = all.slice(0, MAX_LINKS);
    const issues: WatchIssue[] = [];
    const unsure = all.slice(MAX_LINKS).map((url) => `link:${url}`);
    for (let i = 0; i < asked.length; i += LINKS_AT_ONCE) {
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
        issues.set(`form:${page.path}`, {
          key: `form:${page.path}`,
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
        `SELECT COUNT(*) AS n FROM form_submissions
         WHERE site_id = ?1 AND spam = 0 AND notified_at IS NULL AND created_at > ?2 AND created_at < ?3
           AND NOT EXISTS (SELECT 1 FROM form_settings WHERE site_id = ?1 AND notify_email = 0)`,
      )
      .bind(siteId, rt.now() - 7 * DAY, rt.now() - HOUR)
      .first<{ n: number }>();
    if (!lost?.n) return [];
    return [
      {
        key: 'mail',
        kind: 'mail',
        title: 'Messages did not reach your inbox',
        detail: `${lost.n} ${lost.n === 1 ? 'message' : 'messages'} from the last 7 days could not be emailed to you. ${lost.n === 1 ? 'It waits' : 'They wait'} in the dashboard.`,
        screen: 'messages',
      },
    ];
  }

  async function checkDomains(siteId: string, net: WatchNet): Promise<WatchIssue[]> {
    const issues: WatchIssue[] = [];
    for (const d of await deps.listDomains(siteId)) {
      // A claim that never worked is the owner's to-do on the domain screen, not a breakage.
      if (d.missingSince !== null || (d.status === 'failed' && d.error?.includes('disappeared'))) {
        issues.push({
          key: `domain:${d.hostname}`,
          kind: 'domain',
          title: `${d.hostname} is losing its connection`,
          detail: `The TXT record that proves the domain is yours is gone. Put it back where you manage ${d.hostname}.`,
        });
      }
      if (d.verifiedAt === null) continue;
      const ends = await net.domainExpiry(d.hostname).catch(() => null);
      if (ends === null || ends - rt.now() > DOMAIN_WARN_DAYS * DAY) continue;
      issues.push({
        key: `expiry:${d.hostname}:${ends}`,
        kind: 'domain',
        title: `${d.hostname} is about to expire`,
        detail: `Its registration ends on ${date(ends)}. Renew it at the company you bought it from.`,
      });
    }
    return issues;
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
        db.prepare(`UPDATE watch_sites SET checked_at = NULL WHERE site_id = ?`).bind(siteId),
      ]);
      return { issues: [] as StoredIssue[] };
    }
    const before = new Map((await rows(siteId)).map((r) => [r.key, r]));
    const found: WatchIssue[] = [];
    const keep = new Set<string>();
    const failed: string[] = [];
    const part = async (prefixes: string[], run: () => Promise<WatchIssue[]>) => {
      try {
        found.push(...(await run()));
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
      const { issues, unsure } = await checkLinks(list, before, net, own, files);
      for (const key of unsure) if (before.has(key)) keep.add(key);
      return issues;
    });
    await part(['form'], async () => checkForms((await pages()).pages, site.slug, own));
    await part(['mail'], () => checkMail(siteId));
    await part(['domain', 'expiry'], () => checkDomains(siteId, net));
    await part(['fact'], () => checkFacts(siteId));
    await part(['rules'], () => checkRules(siteId));

    const now = rt.now();
    const current = new Set([...found.map((i) => i.key), ...keep]);
    let suspects = false;
    const statements = [...before.keys()]
      .filter((key) => !current.has(key))
      .map((key) =>
        db.prepare(`DELETE FROM watch_issues WHERE site_id = ? AND key = ?`).bind(siteId, key),
      );
    for (const issue of found) {
      const old = before.get(issue.key);
      let seen = CONFIRMED;
      if (issue.kind === 'link') {
        if (!old) seen = 1;
        else if (old.seen < CONFIRMED && now - old.first_at < CONFIRM_AFTER) seen = 1;
        if (seen < CONFIRMED) suspects = true;
      }
      statements.push(
        db
          .prepare(
            `INSERT INTO watch_issues (site_id, key, body, seen, first_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (site_id, key) DO UPDATE SET body = ?3, seen = ?4`,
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
    if (site.mailed_at !== null && rt.now() - site.mailed_at < DAY) return [];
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
    if (await deps.hasDraft(siteId))
      throw new CoreError(
        'conflict',
        'There are unpublished changes. Publish or discard them first, then fix this.',
      );
    const { files } = await deps.livePages(siteId);
    const ops: { path: string; content: Uint8Array }[] = [];
    for (const path of files) {
      const changed = unlink(await deps.readDraft(siteId, path), issue.fix.url);
      if (changed !== null) ops.push({ path, content: new TextEncoder().encode(changed) });
    }
    if (!ops.length) throw new CoreError('invalid', 'The link is no longer on your pages.');
    await deps.writeDraft(siteId, ops);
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
