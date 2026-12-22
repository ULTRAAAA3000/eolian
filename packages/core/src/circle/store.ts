import { CoreError } from '../errors';
import { safeFile } from '../files';
import { sha256Hex } from '../hash';
import { contentTypeOf } from '../paths';
import type { BlobStore, Runtime, SqlDatabase } from '../ports';
import {
  CIRCLE_LIMITS,
  EMPTY_CIRCLE,
  sameCircle,
  tighteningOf,
  validateCircleConfig,
  type CircleConfig,
  type Viewer,
} from './config';

/**
 * People, sessions and private files of the closed part of a site. Secrets (sign-in links,
 * session cookies, unsubscribe links) are stored hashed only.
 */

const DAY = 86_400_000;
export const CIRCLE_TOKEN_MS = {
  enter: 30 * 60_000,
  request: DAY,
  owner: 5 * 60_000,
  ticket: 10 * 60_000,
} as const;
export const CIRCLE_SESSION_MS = 30 * DAY;
/** An access request nobody answered is forgotten after this. */
const REQUEST_KEEP_MS = 90 * DAY;

export type CircleTokenKind = keyof typeof CIRCLE_TOKEN_MS;

export interface CircleSite {
  config: CircleConfig;
  /** What an agent asked for beyond closing more; waits for the owner. */
  proposed: CircleConfig | null;
  updatedAt: number;
}

export interface CircleMember {
  id: string;
  email: string;
  name: string;
  groups: string[];
  /** Access ends at this moment; null: no end. */
  until: number | null;
  createdAt: number;
  /** First time they signed in; null until then. */
  confirmedAt: number | null;
  lastSeenAt: number | null;
  /** Wants mail about new material. */
  news: boolean;
}

export interface CircleRequest {
  email: string;
  name: string;
  note: string;
  createdAt: number;
}

export interface CircleFile {
  id: string;
  memberId: string;
  name: string;
  type: string;
  size: number;
  createdAt: number;
}

export interface CircleSession {
  kind: 'member' | 'owner';
  member: CircleMember | null;
  viewer: Viewer;
}

interface MemberRow {
  id: string;
  email: string;
  name: string;
  groups: string;
  until: number | null;
  created_at: number;
  confirmed_at: number | null;
  last_seen_at: number | null;
  news: number;
}

const toMember = (r: MemberRow): CircleMember => ({
  id: r.id,
  email: r.email,
  name: r.name,
  groups: JSON.parse(r.groups) as string[],
  until: r.until,
  createdAt: r.created_at,
  confirmedAt: r.confirmed_at,
  lastSeenAt: r.last_seen_at,
  news: r.news === 1,
});

const EMAIL = /^[^@\s<>,;"'()\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/;

export function circleEmail(input: unknown): string {
  const e = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (!EMAIL.test(e)) throw new CoreError('invalid', 'That is not an email address.');
  return e;
}

const clean = (v: unknown, max: number) =>
  (typeof v === 'string' ? v : '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>\s]+/g, ' ')
    .trim()
    .slice(0, max);

const fileKey = (siteId: string, id: string) => `circle/${siteId}/${id}`;

/** Before the migration has run there is nothing to protect: no rule can have been saved. */
const noTable = (e: unknown) => /no such table:?\s*circle_/i.test(String(e));

export function createCircle(db: SqlDatabase, rt: Runtime, blobs: BlobStore) {
  const secret = () => {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  };
  const hashed = (t: string) => sha256Hex(new TextEncoder().encode(t));
  const looksLikeSecret = (t: unknown): t is string =>
    typeof t === 'string' && /^[0-9a-f]{48}$/.test(t);

  // ---- settings -------------------------------------------------------------------------

  async function get(siteId: string): Promise<CircleSite | null> {
    let r: { config: string; proposed: string | null; updated_at: number } | null;
    try {
      r = await db
        .prepare(`SELECT config, proposed, updated_at FROM circle_sites WHERE site_id = ?`)
        .bind(siteId)
        .first();
    } catch (e) {
      // Any other failure must not read as "nothing is closed".
      if (noTable(e)) return null;
      throw e;
    }
    if (!r) return null;
    return {
      config: JSON.parse(r.config) as CircleConfig,
      proposed: r.proposed ? (JSON.parse(r.proposed) as CircleConfig) : null,
      updatedAt: r.updated_at,
    };
  }

  /**
   * Saves only over the version that was read (`seen`; 0: there was none), so that a change made
   * meanwhile, such as a place just closed, is never undone unread. False when it was not.
   */
  async function write(
    siteId: string,
    config: CircleConfig,
    proposed: CircleConfig | null,
    seen: number,
  ): Promise<boolean> {
    const r = await db
      .prepare(
        `INSERT INTO circle_sites (site_id, config, proposed, updated_at)
         SELECT ?1, ?2, ?3, ?4
         WHERE ?5 = 0 OR EXISTS (SELECT 1 FROM circle_sites WHERE site_id = ?1)
         ON CONFLICT (site_id) DO UPDATE SET config = ?2, proposed = ?3,
           updated_at = MAX(?4, updated_at + 1) WHERE updated_at = ?5`,
      )
      .bind(siteId, JSON.stringify(config), proposed && JSON.stringify(proposed), rt.now(), seen)
      .run();
    return !!r.meta?.changes;
  }

  /** Members of groups that no longer exist are taken out of them. */
  async function dropGroups(siteId: string, config: CircleConfig) {
    const ids = config.groups.map((g) => g.id);
    for (const m of await listMembers(siteId)) {
      const left = m.groups.filter((g) => ids.includes(g));
      if (left.length !== m.groups.length)
        await db
          .prepare(`UPDATE circle_members SET groups = ?3 WHERE site_id = ?1 AND id = ?2`)
          .bind(siteId, m.id, JSON.stringify(left))
          .run();
    }
  }

  /**
   * The owner's own save. Drops an open proposal: it was made against the old settings. `seen` is
   * the `updatedAt` of the settings on the owner's screen (0: none yet): a form opened before an
   * agent closed a place must not open it again.
   */
  async function save(siteId: string, input: unknown, seen?: number): Promise<CircleConfig> {
    const site = await get(siteId);
    const config = validateCircleConfig(input, site?.config ?? EMPTY_CIRCLE);
    if (!(await write(siteId, config, null, seen ?? site?.updatedAt ?? 0)))
      throw new CoreError(
        'conflict',
        'These settings changed while you were editing. Reload the page and make your change again.',
      );
    await dropGroups(siteId, config);
    return config;
  }

  /**
   * An agent's change. Whatever only closes more applies at once; the rest (opening, removing,
   * the sign-in note, access requests) waits for the owner.
   */
  async function propose(
    siteId: string,
    input: unknown,
  ): Promise<{ config: CircleConfig; waiting: CircleConfig | null }> {
    for (let tries = 0; tries < 4; tries++) {
      const site = await get(siteId);
      const current = site?.config ?? EMPTY_CIRCLE;
      const wanted = validateCircleConfig(input, site?.proposed ?? current);
      const config = tighteningOf(current, wanted);
      const waiting = sameCircle(config, wanted) ? null : wanted;
      if (await write(siteId, config, waiting, site?.updatedAt ?? 0)) return { config, waiting };
    }
    throw new CoreError('conflict', 'The settings are being changed right now. Please try again.');
  }

  /** `seen` is the `updatedAt` of the proposal the owner was looking at. */
  async function resolveProposal(siteId: string, accept: boolean, seen: number): Promise<void> {
    const r = await db
      .prepare(
        accept
          ? `UPDATE circle_sites SET config = proposed, proposed = NULL, updated_at = MAX(?2, updated_at + 1)
             WHERE site_id = ?1 AND proposed IS NOT NULL AND updated_at = ?3`
          : `UPDATE circle_sites SET proposed = NULL, updated_at = MAX(?2, updated_at + 1)
             WHERE site_id = ?1 AND proposed IS NOT NULL AND updated_at = ?3`,
      )
      .bind(siteId, rt.now(), seen)
      .run();
    if (!r.meta?.changes)
      throw new CoreError('conflict', 'The proposal has changed. Please read it again.');
    const now = await get(siteId);
    if (accept && now) await dropGroups(siteId, now.config);
  }

  // ---- members --------------------------------------------------------------------------

  async function listMembers(siteId: string): Promise<CircleMember[]> {
    const { results } = await db
      .prepare(`SELECT * FROM circle_members WHERE site_id = ? ORDER BY created_at DESC, id`)
      .bind(siteId)
      .all<MemberRow>();
    return results.map(toMember);
  }

  async function memberByEmail(siteId: string, email: string): Promise<CircleMember | null> {
    const r = await db
      .prepare(`SELECT * FROM circle_members WHERE site_id = ? AND email = ?`)
      .bind(siteId, email)
      .first<MemberRow>();
    return r ? toMember(r) : null;
  }

  async function member(siteId: string, id: string): Promise<CircleMember | null> {
    const r = await db
      .prepare(`SELECT * FROM circle_members WHERE site_id = ? AND id = ?`)
      .bind(siteId, id)
      .first<MemberRow>();
    return r ? toMember(r) : null;
  }

  async function knownGroups(siteId: string, groups: unknown): Promise<string[]> {
    const known = (await get(siteId))?.config.groups ?? [];
    const asked = Array.isArray(groups) ? groups.map(String) : [];
    return known.filter((g) => asked.includes(g.id)).map((g) => g.id);
  }

  function validUntil(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0)
      throw new CoreError('invalid', 'That end date is not valid.');
    return n;
  }

  /** Adds a person, or changes the one with this email. Only the owner calls this. */
  async function addMember(
    siteId: string,
    input: { email: unknown; name?: unknown; groups?: unknown; until?: unknown },
  ): Promise<CircleMember> {
    const email = circleEmail(input.email);
    const name = clean(input.name, 80);
    const groups = await knownGroups(siteId, input.groups);
    const until = validUntil(input.until);
    const id = rt.id('mem');
    // The count is part of the insert, so parallel adds cannot pass the limit.
    await db
      .prepare(
        `INSERT INTO circle_members (id, site_id, email, name, groups, until, created_at, news)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, 1
         WHERE (SELECT COUNT(*) FROM circle_members WHERE site_id = ?2) < ?8
            OR EXISTS (SELECT 1 FROM circle_members WHERE site_id = ?2 AND email = ?3)
         ON CONFLICT (site_id, email) DO UPDATE SET
           name = CASE WHEN ?4 = '' THEN name ELSE ?4 END, groups = ?5, until = ?6`,
      )
      .bind(id, siteId, email, name, JSON.stringify(groups), until, rt.now(), CIRCLE_LIMITS.members)
      .run();
    const saved = await memberByEmail(siteId, email);
    if (!saved) throw new CoreError('limit', `At most ${CIRCLE_LIMITS.members} people per site.`);
    await db
      .prepare(`DELETE FROM circle_requests WHERE site_id = ? AND email = ?`)
      .bind(siteId, email)
      .run();
    return saved;
  }

  async function updateMember(
    siteId: string,
    id: string,
    change: { name?: unknown; groups?: unknown; until?: unknown },
  ): Promise<void> {
    const m = await member(siteId, id);
    if (!m) throw new CoreError('not_found', 'That person is not on the list.');
    await db
      .prepare(
        `UPDATE circle_members SET name = ?3, groups = ?4, until = ?5 WHERE site_id = ?1 AND id = ?2`,
      )
      .bind(
        siteId,
        id,
        change.name === undefined ? m.name : clean(change.name, 80),
        JSON.stringify(
          change.groups === undefined ? m.groups : await knownGroups(siteId, change.groups),
        ),
        change.until === undefined ? m.until : validUntil(change.until),
      )
      .run();
  }

  /** Everything about the person goes: sessions, links, files, requests. */
  async function removeMember(siteId: string, id: string): Promise<void> {
    const m = await member(siteId, id);
    if (!m) return;
    for (const f of await listFiles(siteId, id)) await blobs.delete(fileKey(siteId, f.id));
    await db.batch([
      db.prepare(`DELETE FROM circle_files WHERE site_id = ? AND member_id = ?`).bind(siteId, id),
      db
        .prepare(`DELETE FROM circle_sessions WHERE site_id = ? AND member_id = ?`)
        .bind(siteId, id),
      db.prepare(`DELETE FROM circle_tokens WHERE site_id = ? AND email = ?`).bind(siteId, m.email),
      db
        .prepare(`DELETE FROM circle_requests WHERE site_id = ? AND email = ?`)
        .bind(siteId, m.email),
      db.prepare(`DELETE FROM circle_members WHERE site_id = ? AND id = ?`).bind(siteId, id),
    ]);
  }

  async function setNews(siteId: string, id: string, news: boolean): Promise<void> {
    await db
      .prepare(`UPDATE circle_members SET news = ?3 WHERE site_id = ?1 AND id = ?2`)
      .bind(siteId, id, news ? 1 : 0)
      .run();
  }

  /**
   * A link in a news mail that turns news off, good for as long as the person is on the list. The
   * same in every mail (made from the person's random id, which only the owner sees), so the link
   * in an older mail keeps working.
   */
  async function newsKey(siteId: string, id: string): Promise<string> {
    const key = (await hashed(`news:${siteId}:${id}`)).slice(0, 48);
    await db
      .prepare(`UPDATE circle_members SET news_hash = ?3 WHERE site_id = ?1 AND id = ?2`)
      .bind(siteId, id, await hashed(key))
      .run();
    return key;
  }

  async function stopNews(siteId: string, key: string): Promise<boolean> {
    if (!looksLikeSecret(key)) return false;
    const r = await db
      .prepare(`UPDATE circle_members SET news = 0 WHERE site_id = ? AND news_hash = ?`)
      .bind(siteId, await hashed(key))
      .run();
    return !!r.meta?.changes;
  }

  // ---- one-time links ---------------------------------------------------------------------

  async function createToken(
    siteId: string,
    kind: CircleTokenKind,
    input: { email?: string; data?: Record<string, string> } = {},
  ): Promise<string> {
    const token = secret();
    await db
      .prepare(
        `INSERT INTO circle_tokens (hash, site_id, kind, email, data, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        await hashed(token),
        siteId,
        kind,
        input.email ?? '',
        JSON.stringify(input.data ?? {}),
        rt.now() + CIRCLE_TOKEN_MS[kind],
      )
      .run();
    return token;
  }

  /** Works once: reading it deletes it, in one statement. */
  async function takeToken(
    siteId: string,
    kinds: CircleTokenKind[],
    token: unknown,
  ): Promise<{ kind: CircleTokenKind; email: string; data: Record<string, string> } | null> {
    if (!looksLikeSecret(token)) return null;
    const r = await db
      .prepare(
        `DELETE FROM circle_tokens WHERE hash = ?1 AND site_id = ?2 AND expires_at > ?3
           AND kind IN (${kinds.map((_, i) => `?${i + 4}`).join(',')})
         RETURNING kind, email, data`,
      )
      .bind(await hashed(token), siteId, rt.now(), ...kinds)
      .first<{ kind: CircleTokenKind; email: string; data: string }>();
    return r && { kind: r.kind, email: r.email, data: JSON.parse(r.data) };
  }

  // ---- sessions ---------------------------------------------------------------------------

  async function createSession(siteId: string, memberId: string | null): Promise<string> {
    const token = secret();
    const now = rt.now();
    // The owner's look-around is short; a member stays signed in.
    const life = memberId ? CIRCLE_SESSION_MS : 3_600_000;
    await db
      .prepare(
        `INSERT INTO circle_sessions (hash, site_id, member_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(await hashed(token), siteId, memberId, now, now + life)
      .run();
    if (memberId)
      await db
        .prepare(
          `UPDATE circle_members SET confirmed_at = COALESCE(confirmed_at, ?3), last_seen_at = ?3
           WHERE site_id = ?1 AND id = ?2`,
        )
        .bind(siteId, memberId, now)
        .run();
    return token;
  }

  async function session(siteId: string, token: unknown): Promise<CircleSession | null> {
    if (!looksLikeSecret(token)) return null;
    const now = rt.now();
    const s = await db
      .prepare(
        `SELECT member_id FROM circle_sessions WHERE hash = ? AND site_id = ? AND expires_at > ?`,
      )
      .bind(await hashed(token), siteId, now)
      .first<{ member_id: string | null }>();
    if (!s) return null;
    if (s.member_id === null) return { kind: 'owner', member: null, viewer: { kind: 'owner' } };
    const m = await member(siteId, s.member_id);
    if (!m) return null;
    if (now - (m.lastSeenAt ?? 0) > 3_600_000)
      await db
        .prepare(`UPDATE circle_members SET last_seen_at = ?3 WHERE site_id = ?1 AND id = ?2`)
        .bind(siteId, m.id, now)
        .run();
    const current = m.until === null || m.until > now;
    return {
      kind: 'member',
      member: m,
      // Access that has ended is no access, though the person can still sign in and see why.
      viewer: current ? { kind: 'member', groups: new Set(m.groups) } : { kind: 'public' },
    };
  }

  async function endSession(siteId: string, token: unknown): Promise<void> {
    if (!looksLikeSecret(token)) return;
    await db
      .prepare(`DELETE FROM circle_sessions WHERE hash = ? AND site_id = ?`)
      .bind(await hashed(token), siteId)
      .run();
  }

  async function endAllSessions(siteId: string): Promise<void> {
    await db.batch([
      db.prepare(`DELETE FROM circle_sessions WHERE site_id = ?`).bind(siteId),
      db.prepare(`DELETE FROM circle_tokens WHERE site_id = ?`).bind(siteId),
    ]);
  }

  // ---- access requests --------------------------------------------------------------------

  /** Saved only after the visitor proved the address is theirs. */
  async function addRequest(
    siteId: string,
    input: { email: string; name?: unknown; note?: unknown },
  ): Promise<boolean> {
    const email = circleEmail(input.email);
    const r = await db
      .prepare(
        `INSERT INTO circle_requests (site_id, email, name, note, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5
         WHERE (SELECT COUNT(*) FROM circle_requests WHERE site_id = ?1) < ?6
         ON CONFLICT (site_id, email) DO UPDATE SET name = ?3, note = ?4`,
      )
      .bind(
        siteId,
        email,
        clean(input.name, 80),
        clean(input.note, 500),
        rt.now(),
        CIRCLE_LIMITS.requests,
      )
      .run();
    return !!r.meta?.changes;
  }

  async function listRequests(siteId: string): Promise<CircleRequest[]> {
    const { results } = await db
      .prepare(
        `SELECT email, name, note, created_at FROM circle_requests WHERE site_id = ? ORDER BY created_at`,
      )
      .bind(siteId)
      .all<{ email: string; name: string; note: string; created_at: number }>();
    return results.map((r) => ({
      email: r.email,
      name: r.name,
      note: r.note,
      createdAt: r.created_at,
    }));
  }

  async function removeRequest(siteId: string, email: string): Promise<void> {
    await db
      .prepare(`DELETE FROM circle_requests WHERE site_id = ? AND email = ?`)
      .bind(siteId, email)
      .run();
  }

  // ---- private files ----------------------------------------------------------------------

  async function listFiles(siteId: string, memberId?: string): Promise<CircleFile[]> {
    const { results } = await db
      .prepare(
        `SELECT id, member_id, name, type, size, created_at FROM circle_files
         WHERE site_id = ?1 AND (?2 IS NULL OR member_id = ?2) ORDER BY created_at DESC, id`,
      )
      .bind(siteId, memberId ?? null)
      .all<{
        id: string;
        member_id: string;
        name: string;
        type: string;
        size: number;
        created_at: number;
      }>();
    return results.map((r) => ({
      id: r.id,
      memberId: r.member_id,
      name: r.name,
      type: r.type,
      size: r.size,
      createdAt: r.created_at,
    }));
  }

  /** A file for one person. The same safety rules as files of a site. */
  async function addFile(
    siteId: string,
    memberId: string,
    input: { name: string; content: Uint8Array },
  ): Promise<CircleFile> {
    if (!(await member(siteId, memberId)))
      throw new CoreError('not_found', 'That person is not on the list.');
    // The name is shown and put into a header: no folders, quotes or control characters.
    const full = clean(input.name.split(/[\\/]/).pop(), 1000)
      .replace(/["%;]/g, '_')
      .replace(/^\.+/, '');
    // A long name keeps its ending, which says what the file is.
    const ending = /\.[a-z0-9]{1,8}$/i.exec(full)?.[0] ?? '';
    const name =
      (full.length > 120 ? full.slice(0, 120 - ending.length) + ending : full)
        // Half an emoji, left by the cut, could not be sent in a header.
        .replace(/\p{Cs}/gu, '') || 'file';
    const size = input.content.byteLength;
    if (!size) throw new CoreError('invalid', 'The file is empty.');
    if (size > CIRCLE_LIMITS.fileBytes) throw new CoreError('limit', 'A file can be at most 5 MB.');
    const bytes = safeFile(name, input.content);
    const id = rt.id('cf');
    await blobs.put(fileKey(siteId, id), bytes);
    const r = await db
      .prepare(
        `INSERT INTO circle_files (id, site_id, member_id, name, type, size, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
         WHERE (SELECT COUNT(*) FROM circle_files WHERE site_id = ?2 AND member_id = ?3) < ?8
           AND (SELECT COALESCE(SUM(size), 0) FROM circle_files WHERE site_id = ?2) + ?6 <= ?9`,
      )
      .bind(
        id,
        siteId,
        memberId,
        name,
        contentTypeOf(name),
        bytes.byteLength,
        rt.now(),
        CIRCLE_LIMITS.filesPerMember,
        CIRCLE_LIMITS.siteFileBytes,
      )
      .run();
    if (!r.meta?.changes) {
      await blobs.delete(fileKey(siteId, id));
      throw new CoreError(
        'limit',
        `Too many files: at most ${CIRCLE_LIMITS.filesPerMember} per person and 100 MB per site.`,
      );
    }
    return (await listFiles(siteId, memberId)).find((f) => f.id === id)!;
  }

  async function readFile(
    siteId: string,
    memberId: string,
    id: string,
  ): Promise<{ file: CircleFile; bytes: Uint8Array } | null> {
    const file = (await listFiles(siteId, memberId)).find((f) => f.id === id);
    const bytes = file && (await blobs.get(fileKey(siteId, file.id)));
    return file && bytes ? { file, bytes } : null;
  }

  async function removeFile(siteId: string, id: string): Promise<void> {
    const r = await db
      .prepare(`DELETE FROM circle_files WHERE site_id = ? AND id = ?`)
      .bind(siteId, id)
      .run();
    if (r.meta?.changes) await blobs.delete(fileKey(siteId, id));
  }

  // ---- retention --------------------------------------------------------------------------

  async function purge(): Promise<number> {
    const now = rt.now();
    const out = await db.batch([
      db.prepare(`DELETE FROM circle_tokens WHERE expires_at <= ?`).bind(now),
      db.prepare(`DELETE FROM circle_sessions WHERE expires_at <= ?`).bind(now),
      db.prepare(`DELETE FROM circle_requests WHERE created_at <= ?`).bind(now - REQUEST_KEEP_MS),
    ]);
    return out.reduce((n, r) => n + (r.meta?.changes ?? 0), 0);
  }

  return {
    get,
    save,
    propose,
    resolveProposal,
    listMembers,
    member,
    memberByEmail,
    addMember,
    updateMember,
    removeMember,
    setNews,
    newsKey,
    stopNews,
    createToken,
    takeToken,
    createSession,
    session,
    endSession,
    endAllSessions,
    addRequest,
    listRequests,
    removeRequest,
    listFiles,
    addFile,
    readFile,
    removeFile,
    purge,
  };
}

export type Circle = ReturnType<typeof createCircle>;
