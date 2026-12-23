import { runChecks, hasBlockers, DEFAULT_LIMITS, type Finding, type Limits } from './checks';
import { createAccounts } from './accounts';
import { createAdminStore } from './admin';
import { createAdminDirectory } from './admin-directory';
import { createAdminOps } from './admin-ops';
import { createApprovals, needsApproval } from './approvals';
import { writeTar } from './archive';
import { createTransplants } from './transplant/store';
import { createDomains } from './domains';
import { createAnalytics } from './analytics';
import { createFunnel } from './funnel';
import type { RegionEdit } from './pages';
import { createCanon } from './canon/store';
import { createWatch } from './watch';
import { createWarden } from './warden/store';
import { reportOf, signalsOf, unreadable, wardenFindings } from './warden/run';
import { addLang, addToFooter, unlockZoom, withdrawPage } from './warden/fixes';
import { hasWithdrawal } from './warden/rules';
import type { DraftFix } from './warden/types';
import { fillFacts, hasBindings } from './canon/render';
import { isCurrent, type CanonDoc } from './canon/doc';
import { factLines, withBusinessFacts } from './canon/public';
import { factChanges } from './canon/edit';
import { createBooking } from './booking/store';
import { createQuote } from './quote/store';
import { circleFindings } from './circle/checks';
import { allowed, areaFor, PUBLIC_VIEWER, type CircleArea, type Viewer } from './circle/config';
import { askedPaths, closedAmong, privateHeaders, visibleCollection } from './circle/serve';
import { createCircle } from './circle/store';
import { isCollectionPath, parseCollection, publicItems } from './collections';
import { dynamicInput, dynamicSite, type DynamicPage } from './dynamic';
import { isTemplatePath } from './pages-config';
import { TemplateError } from './template';
import { createForms } from './forms';
import { languageOfPath, languagesOf, localizePage, translationStatus } from './i18n';
import {
  GENERATED_FILES,
  GEO_VERSION,
  MAX_CONVERT_BYTES,
  contentSignal,
  generatedFile,
  pageUrl as absoluteUrl,
  injectJsonLd,
  pageJsonLd,
  pageMarkdown,
  prefersMarkdown,
  readSiteInfo,
  type GeneratedFile,
  type SiteSource,
} from './geo';
import { deleteAccountData, deleteOwnedSite } from './maintenance';
import { createExtensions } from './extensions';
import { createHeadScripts, injectHeadScripts } from './head-scripts';
import { createOAuth } from './oauth';
import { createPages } from './pages';
import { createMedia, isImagePath } from './media';
import { safeFile } from './files';
import { BETA_LIMITS, createLimits, type AccountLimits } from './limits';
import { createPlans, siteLimitMessage } from './plans';
import { createPasswords } from './passwords';
import { createModeration } from './moderation';
import { injectReportBar } from './report-bar';
import { injectBadge } from './badge';
import { CoreError } from './errors';
import { blobKey, sha256Hex, shortHash } from './hash';
import { SHRINK_MAX_INPUT, isShrinkable, shrinkPicture } from './shrink';
import { candidates, validatePath, contentTypeOf } from './paths';
import { analyzeAbuse } from './checks/abuse';
import type { PreparedSite } from './import';
import { transliterate } from './translit';
import { createSocial } from './social';
import { createServing, etagMatches } from './serving';
import { systemRuntime, type CoreDeps, type Runtime, type SqlStatement } from './ports';
import type { Author, Commit, DraftOp, DraftStatus, FileEntry, Site } from './types';

const MAX_OPS_PER_WRITE = 100;
/** Commit messages of uploads start with this (apps/web/src/lib/import). */
export const IMPORT_PREFIX = 'Imported ';
const ANONYMOUS_TTL_MS = 48 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_MESSAGE = 200;
const MAX_BRIEF = 20_000;

type Ref = 'live' | 'draft';

interface SiteRow {
  id: string;
  account_id: string | null;
  slug: string;
  name: string;
  brief: string;
  status: Site['status'];
  publish_mode: Site['publishMode'];
  /** Missing between a deploy and migration 37. */
  badge?: number;
  live_commit_id: string | null;
  created_at: number;
  expires_at: number | null;
}
interface CommitRow {
  id: string;
  site_id: string;
  seq: number;
  parent_id: string | null;
  kind: Commit['kind'];
  restored_from: string | null;
  author: Author;
  message: string;
  created_at: number;
}
const toSite = (r: SiteRow): Site => ({
  id: r.id,
  accountId: r.account_id,
  slug: r.slug,
  name: r.name,
  brief: r.brief,
  status: r.status,
  publishMode: r.publish_mode,
  badge: r.badge !== 0,
  liveCommitId: r.live_commit_id,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
});
const toCommit = (r: CommitRow): Commit => ({
  id: r.id,
  siteId: r.site_id,
  seq: r.seq,
  parentId: r.parent_id,
  kind: r.kind,
  restoredFrom: r.restored_from,
  author: r.author,
  message: r.message,
  createdAt: r.created_at,
});

export function slugify(name: string): string {
  return transliterate(name).slice(0, 30).replace(/-+$/, '') || 'site';
}

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',');

/**
 * The CMS core. Every method takes a siteId: authorization (which sites a caller may touch)
 * belongs to the layer above (see tools.ts / docs/core-architecture.md).
 */
export function createCore(
  deps: CoreDeps,
  limits: Limits = DEFAULT_LIMITS,
  accountLimits: Partial<AccountLimits> = {},
) {
  const { db, blobs } = deps;
  const rt: Runtime = deps.runtime ?? systemRuntime;

  const headScripts = createHeadScripts(db, rt);
  const circle = createCircle(db, rt, blobs);
  const areasOf = async (siteId: string): Promise<CircleArea[]> =>
    (await circle.get(siteId))?.config.areas ?? [];
  const approvals = createApprovals(db, rt);
  const warden = createWarden(db, rt);
  const domains = createDomains(db, rt);
  const canon = createCanon(db, rt, async (siteId) => {
    try {
      const json = new TextDecoder().decode(await readFile(siteId, 'site.json', 'draft'));
      const { lang } = JSON.parse(json) as { lang?: unknown };
      return typeof lang === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(lang) ? lang : '';
    } catch (e) {
      if (e instanceof CoreError || e instanceof SyntaxError) return '';
      throw e;
    }
  });
  const platformLimits = createLimits(db, rt, {
    ...BETA_LIMITS,
    pictureBytes: limits.maxFileBytes,
    siteBytes: limits.maxTotalBytes,
    ...accountLimits,
  });
  const plans = createPlans(db, rt, platformLimits);

  /** The per-site limits as set right now, for the publish checks and imports. */
  async function siteLimits(): Promise<Limits> {
    const now = await platformLimits.current();
    return {
      ...limits,
      maxPictureBytes: Math.max(now.pictureBytes, limits.maxFileBytes),
      maxTotalBytes: now.siteBytes,
    };
  }

  async function getSite(siteId: string): Promise<Site> {
    const r = await db.prepare(`SELECT * FROM sites WHERE id = ?`).bind(siteId).first<SiteRow>();
    if (!r) throw new CoreError('not_found', 'Site not found.');
    return toSite(r);
  }

  /** Owner only: callers check the session. Agents have no tool for it. */
  async function setBadge(siteId: string, shown: boolean): Promise<void> {
    await db
      .prepare(`UPDATE sites SET badge = ? WHERE id = ?`)
      .bind(shown ? 1 : 0, siteId)
      .run();
  }

  async function getSiteBySlug(slug: string): Promise<Site | null> {
    const r = await db.prepare(`SELECT * FROM sites WHERE slug = ?`).bind(slug).first<SiteRow>();
    return r ? toSite(r) : null;
  }

  async function createSite(input: { name: string; accountId?: string }): Promise<Site> {
    const name = (input.name ?? '').trim();
    if (!name || name.length > 80)
      throw new CoreError('invalid', 'Site name must be 1-80 characters.');
    const now = rt.now();
    const id = rt.id('site');
    const anonymous = !input.accountId;
    // A random suffix keeps slugs unique without a lookup loop and makes them unguessable.
    const slug = `${slugify(name)}-${rt.id('x').slice(-6)}`;
    const { sites: maxSites, unclaimedSitesPerHour } = await platformLimits.current();
    let inserted: { meta?: { changes?: number } };
    try {
      // The count is part of the insert, so parallel calls cannot pass the account's site limit.
      inserted = await db
        .prepare(
          `INSERT INTO sites (id, account_id, slug, name, status, created_at, expires_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
           WHERE CASE WHEN ?2 IS NULL
             THEN (SELECT COUNT(*) FROM sites
                   WHERE status = 'anonymous' AND expires_at IS NOT NULL AND expires_at > ?9) < ?10
             ELSE (SELECT COUNT(*) FROM sites WHERE account_id = ?2) < ?8 END`,
        )
        .bind(
          id,
          input.accountId ?? null,
          slug,
          name,
          anonymous ? 'anonymous' : 'claimed',
          now,
          anonymous ? now + ANONYMOUS_TTL_MS : null,
          maxSites,
          // Unclaimed sites made in the last hour are the ones that expire this late.
          now + ANONYMOUS_TTL_MS - HOUR_MS,
          unclaimedSitesPerHour,
        )
        .run();
    } catch {
      throw new CoreError('conflict', 'Could not allocate a site address, try again.');
    }
    if (inserted.meta?.changes === 0) {
      throw new CoreError(
        'limit',
        anonymous
          ? 'Too many new sites are being made without an account right now. Sign in, or try again in an hour.'
          : siteLimitMessage(maxSites),
      );
    }
    return getSite(id);
  }

  async function setBrief(siteId: string, brief: string): Promise<void> {
    if (typeof brief !== 'string' || brief.length > MAX_BRIEF) {
      throw new CoreError('invalid', `Brief must be text up to ${MAX_BRIEF} characters.`);
    }
    await getSite(siteId);
    await db.prepare(`UPDATE sites SET brief = ? WHERE id = ?`).bind(brief, siteId).run();
  }

  // ---- site tokens --------------------------------------------------------------------------

  const TOKEN_PREFIX = 'eol_';

  /** Mint a token for a site. The raw value is returned once and never stored. */
  async function issueSiteToken(siteId: string, label = '', ttlMs?: number): Promise<string> {
    await getSite(siteId);
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const token =
      TOKEN_PREFIX +
      btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    await db
      .prepare(
        `INSERT INTO site_tokens (id, site_id, token_hash, label, created_at, expires_at) VALUES (?,?,?,?,?,?)`,
      )
      .bind(
        rt.id('tok'),
        siteId,
        await sha256Hex(new TextEncoder().encode(token)),
        label.slice(0, 80),
        rt.now(),
        ttlMs ? rt.now() + ttlMs : null,
      )
      .run();
    return token;
  }

  /** The site a token authorises, or null for unknown/revoked tokens and suspended sites. */
  async function siteForToken(token: string): Promise<Site | null> {
    if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length > 100)
      return null;
    const hash = await sha256Hex(new TextEncoder().encode(token));
    const row = await db
      .prepare(
        `SELECT s.* FROM site_tokens t JOIN sites s ON s.id = t.site_id
         WHERE t.token_hash = ? AND t.revoked_at IS NULL
           AND (t.expires_at IS NULL OR t.expires_at > ?)`,
      )
      .bind(hash, rt.now())
      .first<SiteRow>();
    if (!row || row.status === 'suspended') return null;
    // Anonymous sites stop working once expired (cleanup removes them later).
    if (row.expires_at !== null && row.expires_at <= rt.now()) return null;
    // Record use at most once an hour: cheap, and enough for the dashboard's "last used".
    await db
      .prepare(
        `UPDATE site_tokens SET last_used_at = ?1 WHERE token_hash = ?2 AND (last_used_at IS NULL OR last_used_at < ?3)`,
      )
      .bind(rt.now(), hash, rt.now() - 3_600_000)
      .run();
    return toSite(row);
  }

  async function revokeSiteTokens(siteId: string): Promise<void> {
    await db
      .prepare(`UPDATE site_tokens SET revoked_at = ? WHERE site_id = ? AND revoked_at IS NULL`)
      .bind(rt.now(), siteId)
      .run();
  }

  // ---- manifests ----------------------------------------------------------------------------

  /** SQL producing (path, blob_hash, size) of the draft overlay applied on its base commit. */
  const DRAFT_MANIFEST_SQL = `
    SELECT path, blob_hash, size FROM draft_files WHERE site_id = ?1 AND blob_hash IS NOT NULL
    UNION ALL
    SELECT cf.path, cf.blob_hash, cf.size FROM commit_files cf
      WHERE cf.commit_id = (SELECT base_commit_id FROM drafts WHERE site_id = ?1)
        AND cf.path NOT IN (SELECT path FROM draft_files WHERE site_id = ?1)`;

  async function manifest(siteId: string, ref: Ref): Promise<FileEntry[]> {
    const rows =
      ref === 'draft'
        ? (
            await db
              .prepare(`SELECT * FROM (${DRAFT_MANIFEST_SQL}) ORDER BY path`)
              .bind(siteId)
              .all<{ path: string; blob_hash: string; size: number }>()
          ).results
        : (
            await db
              .prepare(
                `SELECT path, blob_hash, size FROM commit_files
                 WHERE commit_id = (SELECT live_commit_id FROM sites WHERE id = ?) ORDER BY path`,
              )
              .bind(siteId)
              .all<{ path: string; blob_hash: string; size: number }>()
          ).results;
    return rows.map((r) => ({ path: r.path, hash: r.blob_hash, size: r.size }));
  }

  /** Files of the live version, or of the open draft (falls back to live when there is none). */
  async function listFiles(siteId: string, ref: Ref = 'live'): Promise<FileEntry[]> {
    await getSite(siteId);
    if (ref === 'draft' && (await draftRow(siteId))) return manifest(siteId, 'draft');
    return manifest(siteId, 'live');
  }

  /** Look up a few paths in one query, honouring the draft overlay for ref = draft. */
  async function lookup(
    siteId: string,
    ref: Ref,
    paths: string[],
  ): Promise<Map<string, FileEntry>> {
    const out = new Map<string, FileEntry>();
    if (paths.length === 0) return out;
    const inList = placeholders(paths.length);
    type Row = { path: string; blob_hash: string | null; size: number };
    const draft = ref === 'draft' && (await draftRow(siteId));
    const tombstoned = new Set<string>();
    if (draft) {
      const rows = (
        await db
          .prepare(
            `SELECT path, blob_hash, size FROM draft_files WHERE site_id = ? AND path IN (${inList})`,
          )
          .bind(siteId, ...paths)
          .all<Row>()
      ).results;
      for (const r of rows) {
        if (r.blob_hash) out.set(r.path, { path: r.path, hash: r.blob_hash, size: r.size });
        else tombstoned.add(r.path);
      }
    }
    const baseId = draft
      ? draft.base_commit_id
      : ((
          await db
            .prepare(`SELECT live_commit_id AS c FROM sites WHERE id = ?`)
            .bind(siteId)
            .first<{ c: string | null }>()
        )?.c ?? null);
    if (baseId) {
      const rows = (
        await db
          .prepare(
            `SELECT path, blob_hash, size FROM commit_files WHERE commit_id = ? AND path IN (${inList})`,
          )
          .bind(baseId, ...paths)
          .all<Row>()
      ).results;
      for (const r of rows) {
        if (!out.has(r.path) && !tombstoned.has(r.path) && r.blob_hash) {
          out.set(r.path, { path: r.path, hash: r.blob_hash, size: r.size });
        }
      }
    }
    return out;
  }

  async function readBlob(siteId: string, hash: string): Promise<Uint8Array> {
    const b = await blobs.get(blobKey(siteId, hash));
    if (!b) throw new CoreError('conflict', `Stored content for ${hash.slice(0, 8)} is missing.`);
    return b;
  }

  async function readFile(siteId: string, path: string, ref: Ref = 'live'): Promise<Uint8Array> {
    const bad = validatePath(path);
    if (bad) throw new CoreError('invalid', bad);
    await getSite(siteId);
    const e = (await lookup(siteId, ref, [path])).get(path);
    if (!e) throw new CoreError('not_found', `No file at "${path}".`);
    return readBlob(siteId, e.hash);
  }

  // ---- drafts -------------------------------------------------------------------------------

  async function draftRow(siteId: string) {
    return db
      .prepare(`SELECT base_commit_id, rev FROM drafts WHERE site_id = ?`)
      .bind(siteId)
      .first<{ base_commit_id: string | null; rev: number }>();
  }

  /**
   * Unpublished storage is bounded: a draft may touch at most twice the site's file limit, and the
   * bytes stored for a site that no published version refers to (open draft plus overwritten or
   * discarded contents waiting for cleanup) are capped at three times the site size limit. Without
   * this, one token could fill the bucket with endless draft writes (docs/security-audit.md, F-02).
   */
  async function assertDraftRoom(
    siteId: string,
    ops: DraftOp[],
    incoming: number,
    siteBytes: number,
  ): Promise<void> {
    const paths = ops.map((o) => o.path);
    const total = await db
      .prepare(`SELECT COUNT(*) AS n FROM draft_files WHERE site_id = ?`)
      .bind(siteId)
      .first<{ n: number }>();
    if ((total?.n ?? 0) + paths.length > limits.maxFiles * 2) {
      throw new CoreError(
        'limit',
        'The draft changes too many files. Publish or discard it before adding more.',
      );
    }
    const stored = await db
      .prepare(
        `SELECT COALESCE(SUM(b.size), 0) AS n FROM blobs b
         WHERE b.site_id = ?1
           AND NOT EXISTS (SELECT 1 FROM commit_files f JOIN commits c ON c.id = f.commit_id
                           WHERE c.site_id = ?1 AND f.blob_hash = b.hash)`,
      )
      .bind(siteId)
      .first<{ n: number }>();
    if ((stored?.n ?? 0) + incoming > siteBytes * 3) {
      throw new CoreError(
        'limit',
        'Too much unpublished content is stored for this site. Publish or discard the draft and try again later.',
      );
    }
  }

  /** A site has room for so many pictures; replacing one of them always works. */
  async function assertPictureCount(siteId: string, ops: DraftOp[], max: number): Promise<void> {
    if (!ops.some((o) => 'content' in o && isImagePath(o.path))) return;
    const have = new Set((await listFiles(siteId, 'draft')).map((f) => f.path));
    const added = ops.filter((o) => 'content' in o && isImagePath(o.path) && !have.has(o.path));
    if (!added.length) return;
    const removed = ops.filter((o) => 'delete' in o && isImagePath(o.path) && have.has(o.path));
    const count = [...have].filter(isImagePath).length - removed.length + added.length;
    if (count > max) {
      throw new CoreError(
        'limit',
        `A site can have ${max} pictures. Remove some you no longer use before adding more.`,
      );
    }
  }

  /** Replaces heavy photos in `contents` by lighter ones, two at a time. */
  async function shrinkPictures(
    siteId: string,
    contents: Map<string, { bytes: Uint8Array; hash: string }>,
  ): Promise<void> {
    const images = deps.images;
    if (!images) return;
    const pictures = [...contents].filter(([path]) => isShrinkable(path));
    const one = async ([path, sent]: (typeof pictures)[number]) => {
      // The same photo gives the same stored file, so uploading a site again changes nothing
      // and no picture is encoded twice over.
      const known = await db
        .prepare(`SELECT stored_hash FROM picture_copies WHERE site_id = ?1 AND source_hash = ?2`)
        .bind(siteId, sent.hash)
        .first<{ stored_hash: string }>();
      if (known) {
        if (known.stored_hash === sent.hash) return;
        const stored = await blobs.get(blobKey(siteId, known.stored_hash));
        if (stored) {
          contents.set(path, { bytes: stored, hash: known.stored_hash });
          return;
        }
      }
      const smaller = await shrinkPicture(images, path, sent.bytes);
      if (!smaller) return;
      const bytes = safeFile(path, smaller);
      const hash = await sha256Hex(bytes);
      contents.set(path, { bytes, hash });
      const remember = db.prepare(
        `INSERT OR REPLACE INTO picture_copies (site_id, source_hash, stored_hash) VALUES (?1, ?2, ?3)`,
      );
      // The second row keeps the result from being encoded again when it comes back.
      await db.batch([remember.bind(siteId, sent.hash, hash), remember.bind(siteId, hash, hash)]);
    };
    for (let i = 0; i < pictures.length; i += 2)
      await Promise.all(pictures.slice(i, i + 2).map(one));
  }

  async function writeDraft(siteId: string, ops: DraftOp[]): Promise<{ rev: number }> {
    if (!Array.isArray(ops) || ops.length === 0)
      throw new CoreError('invalid', 'No changes given.');
    if (ops.length > MAX_OPS_PER_WRITE) {
      throw new CoreError(
        'limit',
        `At most ${MAX_OPS_PER_WRITE} files per call; split the change.`,
      );
    }
    const seen = new Set<string>();
    for (const op of ops) {
      const bad = validatePath(op.path);
      if (bad) throw new CoreError('invalid', `${op.path}: ${bad}`);
      if (seen.has(op.path)) throw new CoreError('invalid', `${op.path}: listed twice.`);
      seen.add(op.path);
    }
    const now = rt.now();
    const max = await platformLimits.current();
    const tooBig = (path: string, size: number, cap: number) => {
      if (size > cap) {
        throw new CoreError(
          'limit',
          isImagePath(path)
            ? `${path}: pictures can be up to ${+(cap / 1024 / 1024).toFixed(1)} MB.`
            : `${path}: ${size} bytes exceeds the ${cap} byte file limit.`,
        );
      }
    };
    const hardCap = (path: string) =>
      isImagePath(path) ? Math.max(max.pictureBytes, limits.maxFileBytes) : limits.maxFileBytes;
    // Judge every file before anything is stored (files.ts).
    const contents = new Map<string, { bytes: Uint8Array; hash: string }>();
    for (const op of ops) {
      if (!('content' in op)) continue;
      // A heavy photo may arrive: its size as stored is what has to fit.
      const shrinks = !!deps.images && isShrinkable(op.path);
      tooBig(
        op.path,
        op.content.byteLength,
        shrinks ? Math.max(SHRINK_MAX_INPUT, hardCap(op.path)) : hardCap(op.path),
      );
      const bytes = safeFile(op.path, op.content);
      contents.set(op.path, { bytes, hash: await sha256Hex(bytes) });
    }
    const site = await getSite(siteId);
    if (site.status === 'suspended') throw new CoreError('blocked', 'This site is suspended.');
    await shrinkPictures(siteId, contents);
    for (const [path, c] of contents) tooBig(path, c.bytes.byteLength, hardCap(path));

    // Only contents the site does not hold yet count: writing the same file again is free.
    const hashes = [...new Set([...contents.values()].map((c) => c.hash))];
    const held = new Set<string>();
    for (let i = 0; i < hashes.length; i += 90) {
      const part = hashes.slice(i, i + 90);
      const rows = await db
        .prepare(
          `SELECT hash FROM blobs WHERE site_id = ? AND hash IN (${placeholders(part.length)})`,
        )
        .bind(siteId, ...part)
        .all<{ hash: string }>();
      for (const r of rows.results) held.add(r.hash);
    }
    const fresh = new Map<string, number>();
    for (const [path, c] of contents) {
      if (held.has(c.hash)) continue;
      // A lowered picture limit applies to new pictures, not to ones already on the site.
      if (isImagePath(path)) tooBig(path, c.bytes.byteLength, max.pictureBytes);
      fresh.set(c.hash, c.bytes.byteLength);
    }
    const incoming = [...fresh.values()].reduce((n, size) => n + size, 0);
    await assertPictureCount(siteId, ops, max.picturesPerSite);
    await assertDraftRoom(siteId, ops, incoming, max.siteBytes);
    await plans.assertUploadRoom(siteId, incoming, max);

    // 1. Contents first (idempotent, content-addressed): a crash leaves harmless orphans.
    const prepared: { path: string; hash: string | null; size: number }[] = [];
    for (const op of ops) {
      if ('delete' in op) {
        prepared.push({ path: op.path, hash: null, size: 0 });
        continue;
      }
      const { bytes: content, hash } = contents.get(op.path)!;
      await blobs.put(blobKey(siteId, hash), content);
      prepared.push({ path: op.path, hash, size: content.byteLength });
    }

    // 2. Metadata in one transaction. A new draft counts its revisions from the current time, so a
    // draft that was discarded and started over never repeats a revision the owner has looked at.
    const st: SqlStatement[] = [
      db
        .prepare(
          `INSERT OR IGNORE INTO drafts (site_id, base_commit_id, rev, updated_at)
           SELECT id, live_commit_id, ?1, ?1 FROM sites WHERE id = ?2`,
        )
        .bind(now, siteId),
    ];
    for (const p of prepared) {
      if (p.hash) {
        st.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO blobs (site_id, hash, size, created_at) VALUES (?,?,?,?)`,
            )
            .bind(siteId, p.hash, p.size, now),
        );
      }
      st.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO draft_files (site_id, path, blob_hash, size) VALUES (?,?,?,?)`,
          )
          .bind(siteId, p.path, p.hash, p.size),
      );
    }
    st.push(
      db
        .prepare(`UPDATE drafts SET rev = rev + 1, updated_at = ? WHERE site_id = ?`)
        .bind(now, siteId),
    );
    await db.batch(st);
    const d = await draftRow(siteId);
    return { rev: d?.rev ?? 0 };
  }

  async function draftStatus(siteId: string): Promise<DraftStatus> {
    const site = await getSite(siteId);
    const d = await draftRow(siteId);
    if (!d) return { exists: false, rev: 0, stale: false, changes: [] };
    const rows = (
      await db
        .prepare(
          `SELECT df.path AS path, df.blob_hash AS new_hash, cf.blob_hash AS old_hash
           FROM draft_files df
           LEFT JOIN commit_files cf ON cf.commit_id = ?1 AND cf.path = df.path
           WHERE df.site_id = ?2 ORDER BY df.path`,
        )
        .bind(d.base_commit_id, siteId)
        .all<{ path: string; new_hash: string | null; old_hash: string | null }>()
    ).results;
    const changes: DraftStatus['changes'] = [];
    for (const r of rows) {
      if (!r.new_hash) {
        if (r.old_hash) changes.push({ path: r.path, change: 'deleted' });
      } else if (!r.old_hash) changes.push({ path: r.path, change: 'added' });
      else if (r.old_hash !== r.new_hash) changes.push({ path: r.path, change: 'modified' });
    }
    return { exists: true, rev: d.rev, stale: d.base_commit_id !== site.liveCommitId, changes };
  }

  /** Throw away the open draft. Contents stay in storage (shared by hash) until a GC pass. */
  async function discardDraft(siteId: string): Promise<void> {
    await getSite(siteId);
    await db.batch([
      db.prepare(`DELETE FROM draft_files WHERE site_id = ?`).bind(siteId),
      db.prepare(`DELETE FROM drafts WHERE site_id = ?`).bind(siteId),
      db
        .prepare(`DELETE FROM publish_requests WHERE site_id = ? AND status = 'pending'`)
        .bind(siteId),
    ]);
  }

  /** Re-apply the draft's changes on top of the current live version. */
  async function rebaseDraft(siteId: string): Promise<void> {
    const site = await getSite(siteId);
    if (!(await draftRow(siteId))) throw new CoreError('not_found', 'There is no open draft.');
    await db
      .prepare(
        `UPDATE drafts SET base_commit_id = ?, rev = rev + 1, updated_at = ? WHERE site_id = ?`,
      )
      .bind(site.liveCommitId, rt.now(), siteId)
      .run();
  }

  async function checkFilesOf(siteId: string, entries: FileEntry[]) {
    return entries.map((e) => ({
      path: e.path,
      size: e.size,
      bytes: () => readBlob(siteId, e.hash),
    }));
  }

  /** Run the publish checks against the draft (or live when there is no draft). */
  async function checkDraft(
    siteId: string,
    /** `owner`: judged as the owner's own publish. */
    opts: { owner?: boolean } = {},
  ): Promise<Finding[]> {
    const site = await getSite(siteId);
    const entries = await listFiles(siteId, 'draft');
    const findings = await runChecks(
      await checkFilesOf(siteId, entries),
      await siteLimits(),
      abuseContext(site),
      await complianceContext(siteId),
      await canonFor(siteId, opts.owner),
    );
    return [
      ...findings,
      ...(await closedFindings(siteId, entries, !!opts.owner)),
      ...(await guardFindings(siteId, entries)),
    ];
  }

  async function wardenSignals(siteId: string, entries: FileEntry[]) {
    const facts = await canon.canonView(siteId);
    return signalsOf(
      entries.map((e) => ({
        path: e.path,
        text: async () => new TextDecoder().decode(await readBlob(siteId, e.hash)),
      })),
      await headScripts.headScriptsOf(siteId),
      (html) => (facts ? fillFacts(html, facts.doc, { now: facts.now }) : html),
    );
  }

  /** Nothing is read unless the owner switched Warden on. */
  async function guardFindings(siteId: string, entries: FileEntry[]) {
    const state = await warden.getWarden(siteId);
    if (!state.enabled) return [];
    try {
      const report = reportOf(await wardenSignals(siteId, entries), state, rt.now());
      return wardenFindings(report, state.blockers);
    } catch (e) {
      // A monitor that breaks must not take publishing down with it.
      console.error('warden check failed', e);
      return [unreadable(state.blockers, 'it could not finish its check')];
    }
  }

  /** The pages visitors can open now, for Watch: files, and pages built from lists. */
  async function livePages(siteId: string) {
    const entries = await listFiles(siteId, 'live');
    const pages: { path: string; html: string }[] = [];
    const files = new Set<string>();
    const facts = await canon.canonView(siteId);
    // It runs from the cron, so a huge site is looked at only so far.
    let size = 0;
    const enough = () => pages.length >= 100 || size > 8_000_000;
    /** As visitors get it: a dated offer that ended is not on the page any more. */
    const add = (path: string, html: string) => {
      size += html.length;
      pages.push({ path, html: facts ? fillFacts(html, facts.doc, { now: facts.now }) : html });
    };
    for (const e of entries) {
      if (enough() || !/\.html?$/i.test(e.path) || isTemplatePath(e.path)) continue;
      files.add(e.path);
      add(e.path, new TextDecoder().decode(await readBlob(siteId, e.hash)));
    }
    for (const [path, page] of await builtPages(siteId, entries, undefined)) {
      if (enough() || !/\.html?$/i.test(path)) continue;
      try {
        add(path, await page.render());
      } catch (e) {
        if (!(e instanceof TemplateError)) throw e;
      }
    }
    return { pages, files };
  }

  /** The Warden screen: the draft when there is one, otherwise what is live. */
  async function wardenReport(siteId: string) {
    const state = await warden.getWarden(siteId);
    const entries = await listFiles(siteId, 'draft');
    const report = reportOf(await wardenSignals(siteId, entries), state, rt.now());
    return { state, report };
  }

  /**
   * Writes one of Warden's small fixes into the draft. Returns the changed paths.
   * `action` is where the withdrawal form posts, `lang` the language to name.
   */
  async function wardenFix(
    siteId: string,
    fix: DraftFix,
    input: { lang?: string; action?: string } = {},
  ): Promise<string[]> {
    const site = await getSite(siteId);
    const entries = await listFiles(siteId, 'draft');
    const have = new Set(entries.map((e) => e.path));
    const ops: { path: string; content: Uint8Array }[] = [];
    const encode = (s: string) => new TextEncoder().encode(s);
    let link = '';
    if (!['lang', 'zoom', 'withdraw'].includes(fix)) throw new CoreError('invalid', 'No such fix.');
    if (fix === 'lang' && !/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(input.lang ?? ''))
      throw new CoreError('invalid', 'Pick the language of the site, like en or cs.');
    if (fix === 'withdraw') {
      if (!input.action) throw new CoreError('invalid', 'Forms are not available here.');
      const signals = await wardenSignals(siteId, entries);
      const target = ['withdraw.html', 'withdraw-from-contract.html'].find((p) => !have.has(p));
      // Pressed twice, or made by the agent meanwhile.
      if (!target || hasWithdrawal(signals))
        throw new CoreError('conflict', 'The site already has a withdrawal page.');
      ops.push({ path: target, content: encode(withdrawPage(input.action, site.name)) });
      link = `<p><a href="/${target}" style="display:inline-block;padding:.6em 1em;border:1px solid currentColor;color:inherit;text-decoration:none">Withdraw from contract here</a></p>`;
    }
    const languages = languagesOf(
      have.has('site.json')
        ? new TextDecoder().decode(await readFile(siteId, 'site.json', 'draft'))
        : null,
    );
    for (const e of entries) {
      if (!/\.html?$/i.test(e.path)) continue;
      const html = new TextDecoder().decode(await readBlob(siteId, e.hash));
      const next =
        fix === 'lang'
          ? // A translated page sits in the folder of its language.
            addLang(
              html,
              ((l) => (l === languages.main ? input.lang! : l))(
                languageOfPath(e.path, languages).lang,
              ),
            )
          : fix === 'zoom'
            ? unlockZoom(html)
            : addToFooter(html, link);
      if (next !== null) ops.push({ path: e.path, content: encode(next) });
    }
    if (!ops.length) throw new CoreError('invalid', 'There is nothing to change.');
    for (let i = 0; i < ops.length; i += MAX_OPS_PER_WRITE)
      await writeDraft(siteId, ops.slice(i, i + MAX_OPS_PER_WRITE));
    await warden.wardenLog(siteId, `A fix was written into the draft: ${ops.length} files.`);
    return ops.map((o) => o.path);
  }

  async function closedFindings(siteId: string, draft: FileEntry[], owner: boolean) {
    const areas = await areasOf(siteId);
    if (!areas.length) return [];
    return circleFindings({
      areas,
      draft,
      live: await listFiles(siteId, 'live'),
      builtPaths: [...(await builtPages(siteId, draft, undefined)).keys()],
      read: (e) => readBlob(siteId, e.hash),
      owner,
    });
  }

  async function canonFor(siteId: string, owner = false) {
    const view = await canon.canonView(siteId);
    return view && { ...view, owner };
  }

  const complianceContext = async (siteId: string) => ({
    cookieBanner: (await headScripts.headScriptsOf(siteId)).some(
      (s) => s.extensionId === 'gladnod',
    ),
  });

  const abuseContext = (site: Site) => ({ anonymous: !site.accountId, slug: site.slug });

  // ---- commits ------------------------------------------------------------------------------

  /** A UNIQUE(site_id, seq) clash means another writer won the race: report it as a conflict. */
  async function batchOrConflict(statements: SqlStatement[]) {
    try {
      return await db.batch(statements);
    } catch (e) {
      if (/unique|constraint/i.test(String(e))) {
        throw new CoreError(
          'conflict',
          'The site changed while saving. Nothing was changed; try again.',
        );
      }
      throw e;
    }
  }

  function validMessage(message: string): string {
    const m = (message ?? '').trim();
    if (!m || m.length > MAX_MESSAGE) {
      throw new CoreError(
        'invalid',
        `Commit message must be 1-${MAX_MESSAGE} characters, in plain words.`,
      );
    }
    return m;
  }

  /** Everything that must hold before the draft can go live. */
  async function preflight(siteId: string, owner = false) {
    const site = await getSite(siteId);
    if (site.status === 'suspended') throw new CoreError('blocked', 'This site is suspended.');
    const d = await draftRow(siteId);
    if (!d) throw new CoreError('invalid', 'There is nothing to publish: no open draft.');
    if (d.base_commit_id !== site.liveCommitId) {
      throw new CoreError(
        'conflict',
        'The live version changed after this draft was started. Call draft rebase to apply the draft on top of it, or discard the draft.',
      );
    }
    const entries = await manifest(siteId, 'draft');
    if (entries.length === 0) throw new CoreError('invalid', 'The site would be empty.');
    const findings = await runChecks(
      await checkFilesOf(siteId, entries),
      await siteLimits(),
      abuseContext(site),
      await complianceContext(siteId),
      await canonFor(siteId, owner),
    );
    findings.push(...(await closedFindings(siteId, entries, owner)));
    findings.push(...(await guardFindings(siteId, entries)));
    if (hasBlockers(findings)) {
      throw new CoreError(
        'blocked',
        'Publishing is blocked by failed checks. Fix them in the draft and publish again.',
        findings,
      );
    }
    return { site, d, findings };
  }

  /**
   * Every version keeps its own list of files, so a script publishing in a loop would fill the
   * database that all sites share. The count is of the last 24 hours.
   */
  async function assertPublishRoom(siteId: string): Promise<void> {
    const { publishesPerSitePerDay: max } = await platformLimits.current();
    const row = await db
      .prepare(`SELECT COUNT(*) AS n FROM commits WHERE site_id = ? AND created_at > ?`)
      .bind(siteId, rt.now() - DAY_MS)
      .first<{ n: number }>();
    if ((row?.n ?? 0) >= max) {
      throw new CoreError(
        'limit',
        `This site got ${max} new versions in a day, which is the most. Try again later.`,
      );
    }
  }

  /** Ask the owner to publish the draft. It must pass the checks first. */
  async function requestPublish(siteId: string, input: { message: string }) {
    const message = validMessage(input.message);
    const { findings } = await preflight(siteId);
    const { notify } = await approvals.savePublishRequest(siteId, message);
    return { notify, warnings: findings };
  }

  /**
   * The owner's OK. `rev` is the draft revision the owner looked at: if the agent changed the
   * draft since, nothing is published and the owner is shown the new one.
   */
  async function approvePublish(siteId: string, rev: number) {
    const request = await approvals.publishRequest(siteId);
    if (request?.status !== 'pending')
      throw new CoreError('conflict', 'There is nothing waiting for your OK.');
    const published = await publish(siteId, {
      message: request.message,
      author: 'agent',
      approvedRev: rev,
    });
    return published;
  }

  /**
   * Publish the open draft: checks, then one transaction that creates the commit, its manifest
   * and moves the live pointer. If anything changed concurrently the pointer does not move.
   * An agent (the default author) is refused on sites that need the owner's OK.
   */
  async function publish(
    siteId: string,
    input: { message: string; author?: Author; approvedRev?: number },
  ): Promise<{ commit: Commit; warnings: Finding[] }> {
    const message = validMessage(input.message);
    const byOwner = input.author === 'user' || input.approvedRev !== undefined;
    const { site, d, findings } = await preflight(siteId, byOwner);
    await assertPublishRoom(siteId);
    if (input.approvedRev !== undefined) {
      if (d.rev !== input.approvedRev)
        throw new CoreError(
          'conflict',
          'The draft changed while you were looking at it. Check the new version and publish again.',
        );
    } else if ((input.author ?? 'agent') === 'agent' && needsApproval(site)) {
      throw new CoreError('blocked', 'The owner has to approve this before it goes live.');
    }

    const id = rt.id('c');
    const now = rt.now();
    const ok = `EXISTS (SELECT 1 FROM commits WHERE id = ?)`;
    const results = await batchOrConflict([
      db
        .prepare(
          `INSERT INTO commits (id, site_id, seq, parent_id, kind, author, message, created_at)
           SELECT ?1, id, commit_seq + 1, live_commit_id, 'publish', ?2, ?3, ?4 FROM sites
           WHERE id = ?5 AND live_commit_id IS ?6
             AND EXISTS (SELECT 1 FROM drafts WHERE site_id = ?5 AND rev = ?7)`,
        )
        .bind(id, input.author ?? 'agent', message, now, siteId, site.liveCommitId, d.rev),
      db
        .prepare(
          `INSERT INTO commit_files (commit_id, path, blob_hash, size)
           SELECT ?1, path, blob_hash, size FROM (${DRAFT_MANIFEST_SQL.replaceAll('?1', '?2')}) WHERE ${ok.replace('?', '?1')}`,
        )
        .bind(id, siteId),
      db
        .prepare(
          `UPDATE sites SET live_commit_id = ?1, commit_seq = commit_seq + 1 WHERE id = ?2 AND ${ok.replace('?', '?1')}`,
        )
        .bind(id, siteId),
      db
        .prepare(`DELETE FROM draft_files WHERE site_id = ?2 AND ${ok.replace('?', '?1')}`)
        .bind(id, siteId),
      db
        .prepare(`DELETE FROM drafts WHERE site_id = ?2 AND ${ok.replace('?', '?1')}`)
        .bind(id, siteId),
    ]);
    // D1 also counts what triggers changed, so one new version can be more than one change.
    if ((results[0]?.meta?.changes ?? 0) < 1) {
      throw new CoreError(
        'conflict',
        'The site or its draft changed while publishing. Nothing was published; try again.',
      );
    }
    const row = await db.prepare(`SELECT * FROM commits WHERE id = ?`).bind(id).first<CommitRow>();
    // Whatever an agent was waiting to publish is now live (approved, or published by the owner).
    await approvals.markPublished(siteId, row!.seq);
    try {
      deps.onPublished?.(siteId);
    } catch {
      // The publish happened; a failing listener must not report otherwise.
    }
    return { commit: toCommit(row!), warnings: findings };
  }

  async function history(
    siteId: string,
    opts: { limit?: number; beforeSeq?: number } = {},
  ): Promise<{ commits: (Commit & { isLive: boolean })[]; hasMore: boolean }> {
    const site = await getSite(siteId);
    const limit = Math.min(Math.max(opts.limit ?? 20, 1), 50);
    const rows = (
      await db
        .prepare(`SELECT * FROM commits WHERE site_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`)
        .bind(siteId, opts.beforeSeq ?? Number.MAX_SAFE_INTEGER, limit + 1)
        .all<CommitRow>()
    ).results;
    return {
      commits: rows
        .slice(0, limit)
        .map((r) => ({ ...toCommit(r), isLive: r.id === site.liveCommitId })),
      hasMore: rows.length > limit,
    };
  }

  /**
   * Restore an earlier version. Creates a new commit with the old manifest (no file is copied),
   * so history stays linear and a rollback can itself be rolled back.
   */
  async function rollback(
    siteId: string,
    input: { toCommitId: string; message?: string; author?: Author },
  ): Promise<Commit> {
    const site = await getSite(siteId);
    if (site.status === 'suspended') throw new CoreError('blocked', 'This site is suspended.');
    const target = await db
      .prepare(`SELECT * FROM commits WHERE id = ? AND site_id = ?`)
      .bind(input.toCommitId, siteId)
      .first<CommitRow>();
    if (!target) throw new CoreError('not_found', 'No such version on this site.');
    if (target.id === site.liveCommitId)
      throw new CoreError('invalid', 'That version is already live.');
    if ((input.author ?? 'agent') === 'agent' && needsApproval(site)) {
      throw new CoreError(
        'blocked',
        'Only the owner can restore a version of this site: it is one button in the dashboard, under Versions.',
      );
    }
    const byAgent = (input.author ?? 'agent') === 'agent';
    const view = byAgent ? await canon.canonView(siteId) : null;
    const guard = byAgent ? await warden.getWarden(siteId) : null;
    if (view || (guard?.enabled && guard.blockers.length)) {
      const { results } = await db
        .prepare(`SELECT path, blob_hash, size FROM commit_files WHERE commit_id = ?`)
        .bind(target.id)
        .all<{ path: string; blob_hash: string; size: number }>();
      const old = results.map((r) => ({ path: r.path, hash: r.blob_hash, size: r.size }));
      const broken = view
        ? (
            await runChecks(await checkFilesOf(siteId, old), await siteLimits(), {}, {}, view)
          ).filter((f) => f.level === 'block' && (f.code === 'C-018' || f.code === 'C-019'))
        : [];
      broken.push(...(await guardFindings(siteId, old)).filter((f) => f.level === 'block'));
      if (broken.length) {
        throw new CoreError(
          'blocked',
          "That version breaks the owner's rules. Only the owner can restore it, in the dashboard.",
          broken,
        );
      }
    }
    // The automatic rollback after a failed live check must always be able to run.
    if (input.author !== 'system') await assertPublishRoom(siteId);
    const message = validMessage(input.message ?? `Restored version ${target.seq}`);
    const id = rt.id('c');
    const now = rt.now();
    const ok = `EXISTS (SELECT 1 FROM commits WHERE id = ?1)`;
    const results = await batchOrConflict([
      db
        .prepare(
          `INSERT INTO commits (id, site_id, seq, parent_id, kind, restored_from, author, message, created_at, verify_state)
           SELECT ?1, id, commit_seq + 1, live_commit_id, 'rollback', ?2, ?3, ?4, ?5, 'ok' FROM sites
           WHERE id = ?6 AND live_commit_id IS ?7`,
        )
        .bind(id, target.id, input.author ?? 'agent', message, now, siteId, site.liveCommitId),
      db
        .prepare(
          `INSERT INTO commit_files (commit_id, path, blob_hash, size)
           SELECT ?1, path, blob_hash, size FROM commit_files WHERE commit_id = ?2 AND ${ok}`,
        )
        .bind(id, target.id),
      db
        .prepare(
          `UPDATE sites SET live_commit_id = ?1, commit_seq = commit_seq + 1 WHERE id = ?2 AND ${ok}`,
        )
        .bind(id, siteId),
    ]);
    // D1 counts rows changed by triggers too (funnel, schema.ts), so "it happened" is not "exactly 1".
    if ((results[0]?.meta?.changes ?? 0) < 1) {
      throw new CoreError(
        'conflict',
        'The live version changed while restoring. Nothing was changed; try again.',
      );
    }
    const row = await db.prepare(`SELECT * FROM commits WHERE id = ?`).bind(id).first<CommitRow>();
    return toCommit(row!);
  }

  // ---- serving ------------------------------------------------------------------------------

  const isPageAddress = (path: string) => !path.slice(path.lastIndexOf('/') + 1).includes('.');

  /** What the generators (llms.txt, JSON-LD, Markdown) need to read one version of a site. */
  function siteSource(
    siteId: string,
    entries: FileEntry[],
    siteName: string,
    baseUrl: string,
    built: Map<string, DynamicPage> = new Map(),
    facts: { doc: CanonDoc; now: number } | null = null,
    /** Who the result is for, when parts of the site are closed. */
    closed: { areas: CircleArea[]; viewer: Viewer } | null = null,
  ): SiteSource {
    const byPath = new Map(entries.map((e) => [e.path, e]));
    const cache = new Map<string, Promise<string>>();
    /** A stored file as visitors get it. */
    const shown = (path: string, raw: string) => {
      const text =
        closed && isCollectionPath(path)
          ? visibleCollection(raw, closed.areas, closed.viewer)
          : raw;
      if (!facts) return text;
      if (path === 'site.json') return withBusinessFacts(text || null, facts.doc, facts.now);
      return /\.html?$/i.test(path) ? fillFacts(text, facts.doc, { now: facts.now }) : text;
    };
    return {
      siteName,
      baseUrl,
      paths: [
        ...entries.map((e) => e.path),
        ...built.keys(),
        // Facts are told through site.json's business data, also when the site has none.
        ...(facts && !byPath.has('site.json') ? ['site.json'] : []),
      ],
      ...(facts ? { facts: factLines(facts.doc, facts.now) } : {}),
      read(path) {
        let text = cache.get(path);
        if (!text) {
          const e = byPath.get(path);
          const page = built.get(path);
          text = e
            ? readBlob(siteId, e.hash).then((b) => new TextDecoder().decode(b))
            : page
              ? page.render()
              : Promise.resolve('');
          text = text.then((t) => shown(path, t));
          cache.set(path, text);
        }
        return text;
      },
    };
  }

  /** The pages collections add to a version of the site (dynamic.ts). */
  async function builtPages(
    siteId: string,
    entries: FileEntry[],
    baseUrl: string | undefined,
    closed: { areas: CircleArea[]; viewer: Viewer } | null = null,
  ): Promise<Map<string, DynamicPage>> {
    if (!entries.some((e) => isCollectionPath(e.path))) return new Map();
    const { name } = await getSite(siteId);
    const source = siteSource(siteId, entries, name, baseUrl ?? '', new Map(), null, closed);
    const { pages } = await dynamicSite({ ...source, baseUrl });
    if (closed)
      for (const path of pages.keys())
        if (!allowed(closed.areas, path, closed.viewer)) pages.delete(path);
    return pages;
  }

  /** Changes whenever anything a generated answer is built from changes. */
  const versionOf = (entries: FileEntry[], baseUrl: string, pages: boolean) =>
    shortHash(
      `${GEO_VERSION}|${baseUrl}|` +
        entries
          .filter(
            (e) =>
              e.path === 'site.json' ||
              e.path.startsWith('collections/') ||
              /\.html?$/i.test(e.path),
          )
          // Without `pages`, only which pages exist matters: language links point at them.
          .map((e) => (!pages && /\.html?$/i.test(e.path) ? e.path : `${e.path}:${e.hash}`))
          .join('|'),
    );

  /**
   * A draft preview is a public address that no publish check has looked at yet, so a page that
   * could not be published is not shown there either. Claimed sites keep their sign-in forms.
   */
  async function refusedInPreview(
    siteId: string,
    contentType: string,
    body: Uint8Array,
  ): Promise<boolean> {
    if (!/^(?:text\/html|image\/svg)/i.test(contentType)) return false;
    const site = await getSite(siteId);
    const { blockers } = await analyzeAbuse(
      [{ path: 'page.html', size: body.length, bytes: async () => body }],
      { anonymous: !site.accountId },
    );
    return blockers.length > 0;
  }

  async function serve(
    siteId: string,
    requestPath: string,
    opts: Parameters<typeof serveFile>[2] = {},
  ): ReturnType<typeof serveFile> {
    const res = await serveFile(siteId, requestPath, opts);
    if (
      opts.ref !== 'draft' ||
      !res.body ||
      !(await refusedInPreview(siteId, res.headers['content-type'] ?? '', res.body))
    ) {
      return res;
    }
    return {
      status: 404,
      headers: { ...res.headers, 'content-type': 'text/plain; charset=utf-8' },
      body: new TextEncoder().encode(
        'This page cannot be previewed: it did not pass the safety checks. Run draft_check to see why.',
      ),
    };
  }

  async function serveFile(
    siteId: string,
    requestPath: string,
    opts: {
      ref?: Ref;
      ifNoneMatch?: string | null;
      /** The request's Accept header: Markdown is served to clients that ask for it. */
      accept?: string | null;
      /** Public address of the site root, ending with "/". Enables the files made for AI. */
      baseUrl?: string;
      /** Puts a "report abuse" line into pages (for unclaimed sites). */
      reportUrl?: string;
      /** Puts the "Made with Eolian" line into pages, linking here. */
      badgeUrl?: string;
      /** A signed-in member or the owner. Without it, closed parts of the site are not served. */
      viewer?: Viewer;
    } = {},
  ): Promise<{
    status: 200 | 304 | 401 | 403 | 404;
    headers: Record<string, string>;
    body: Uint8Array | null;
    /** A closed page the viewer may not see: the host shows the sign-in page in its place. */
    locked?: boolean;
  }> {
    const ref = opts.ref ?? 'live';
    const preview = ref === 'draft';
    const base: Record<string, string> = {
      'x-content-type-options': 'nosniff',
      // A preview address is a secret: it must not travel to other sites in the Referer header.
      'referrer-policy': preview ? 'no-referrer' : 'strict-origin-when-cross-origin',
      ...(preview ? { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' } : {}),
    };
    const caching: Record<string, string> = preview
      ? {}
      : { 'cache-control': 'public, max-age=0, s-maxage=300, must-revalidate' };
    /** Set once the request turns out to be for a closed page this viewer may see. */
    let personal = false;
    const answer = async (
      etag: string,
      headers: Record<string, string>,
      body: () => Promise<Uint8Array>,
    ) => {
      if (personal) {
        const own = privateHeaders({ ...base, ...headers });
        return { status: 200 as const, headers: own, body: await body() };
      }
      const all = { ...base, ...headers, etag, ...caching };
      if (etagMatches(opts.ifNoneMatch, etag))
        return { status: 304 as const, headers: all, body: null };
      return { status: 200 as const, headers: all, body: await body() };
    };
    const encode = (text: string) => new TextEncoder().encode(text);

    // Templates are the source of pages, not pages.
    let cands = candidates(requestPath).filter(
      (c) => validatePath(c) === null && !isTemplatePath(c),
    );
    // Closed parts are decided by the stored path, before and whatever is looked up.
    const areas = await areasOf(siteId);
    const viewer = opts.viewer ?? PUBLIC_VIEWER;
    const asked = areas.length ? closedAmong(areas, askedPaths(cands)) : [];
    if (asked.some((p) => !allowed(areas, p, viewer))) {
      return {
        status: viewer.kind === 'member' ? 403 : 401,
        headers: privateHeaders({ ...base, 'content-type': 'text/plain; charset=utf-8' }),
        body: new TextEncoder().encode('This page is for members.'),
        locked: true,
      };
    }
    personal = asked.length > 0;
    // Public pages are the same for everybody: only a closed one is built for the person.
    const closed = areas.length ? { areas, viewer: personal ? viewer : PUBLIC_VIEWER } : null;
    const visible = (e: FileEntry) => !closed || allowed(areas, e.path, closed.viewer);
    const rulesTag = areas.length ? `-k${shortHash(JSON.stringify(areas))}` : '';
    const found = await lookup(siteId, ref, [...cands, '404.html']);
    let hit = cands.map((c) => found.get(c)).find(Boolean);
    let markdown = false;

    // No file at this address: it may be a page built from a collection.
    let built: Map<string, DynamicPage> | null = null;
    let inputs: FileEntry[] = [];
    const findBuilt = async (paths: string[]): Promise<FileEntry | undefined> => {
      if (!built) {
        inputs = (await listFiles(siteId, ref)).filter(visible);
        built = await builtPages(siteId, inputs, opts.baseUrl, closed);
      }
      const path = paths.find((c) => built!.has(c));
      if (!path) return undefined;
      const version = shortHash(
        inputs
          .filter((e) => dynamicInput(e.path))
          .map((e) => `${e.path}:${e.hash}`)
          .join('|') + `|${opts.baseUrl ?? ''}|${path}${rulesTag}`,
      );
      return { path, hash: `p-${version}`, size: 0 };
    };
    const bytesOf = async (e: FileEntry) =>
      built?.has(e.path) && e.hash.startsWith('p-')
        ? new TextEncoder().encode(await built.get(e.path)!.render())
        : readBlob(siteId, e.hash);
    if (!hit) hit = await findBuilt(cands);
    // A single-page app draws its own pages. A missing script or image stays a 404.
    if (!hit && isPageAddress(requestPath) && (await hasFallback(siteId, ref))) {
      hit = (await lookup(siteId, ref, ['index.html'])).get('index.html');
    }

    // "/about.md" is the Markdown form of "/about.html", unless the site has its own file.
    const first = cands[0];
    if (!hit && opts.baseUrl && first?.endsWith('.md')) {
      const stem = first.slice(0, -3);
      cands = [`${stem}.html`, `${stem}/index.html`].filter((c) => validatePath(c) === null);
      const pages = await lookup(siteId, ref, cands);
      hit = cands.map((c) => pages.get(c)).find(Boolean) ?? (await findBuilt(cands));
      markdown = !!hit;
    }

    const generated = !hit && opts.baseUrl && GENERATED_FILES.find((f) => f === first);
    // Facts change what a page says without a publish, so they are part of its cache tag too.
    const known =
      generated || (hit ? contentTypeOf(hit.path).startsWith('text/html') : found.has('404.html'))
        ? await canon.getCanon(siteId)
        : null;
    const now = rt.now();
    const facts =
      known && (known.doc.facts.length || known.doc.removed) ? { doc: known.doc, now } : null;
    const stamp =
      rulesTag +
      (facts
        ? `-c${known!.rev}.${[...facts.doc.facts, ...(facts.doc.removed ?? []).map((r) => r.fact)].filter((f) => !isCurrent(f, facts.doc.timezone, now)).length}`
        : '');
    const site = () => getSite(siteId);
    if (hit || generated) {
      const isPage = !!hit && contentTypeOf(hit.path).startsWith('text/html');
      if (isPage && opts.baseUrl && prefersMarkdown(opts.accept)) markdown = true;
      if (!generated && !isPage) {
        // Items marked "draft" stay out of the public JSON too.
        const collection = isCollectionPath(hit!.path);
        const filtered = !preview && collection;
        return answer(
          `"${hit!.hash.slice(0, 32)}${filtered ? '-public' : ''}${collection ? rulesTag : ''}"`,
          {
            'content-type': contentTypeOf(hit!.path),
            // Fonts are only loaded across origins with this, and the dashboard shows a site in
            // a sandboxed frame, which counts as another origin.
            ...(contentTypeOf(hit!.path).startsWith('font/')
              ? { 'access-control-allow-origin': '*' }
              : {}),
          },
          async () => {
            const stored = await bytesOf(hit!);
            let raw = stored;
            if (collection && closed) {
              const text = new TextDecoder().decode(stored);
              const seen = visibleCollection(text, areas, closed.viewer);
              if (seen !== text) raw = encode(seen);
            }
            if (!filtered) return raw;
            const doc = parseCollection(new TextDecoder().decode(raw));
            if (!doc || publicItems(doc.items).length === doc.items.length) return raw;
            return encode(JSON.stringify({ ...doc, items: publicItems(doc.items) }, null, 2));
          },
        );
      }

      const entries = opts.baseUrl ? (await listFiles(siteId, ref)).filter(visible) : [];
      const all = opts.baseUrl
        ? (built ?? (await builtPages(siteId, entries, opts.baseUrl, closed)))
        : new Map();
      const source = async () =>
        siteSource(siteId, entries, (await site()).name, opts.baseUrl!, all, facts, closed);

      if (generated) {
        const name = generated as GeneratedFile;
        // No files yet (an unpublished draft): nothing to describe.
        if (entries.length) {
          return answer(
            `"g-${versionOf(entries, opts.baseUrl!, true)}-${name.length}${stamp}"`,
            { 'content-type': contentTypeOf(name) },
            async () => encode(await generatedFile(await source(), name)),
          );
        }
      } else if (markdown && hit!.size <= MAX_CONVERT_BYTES) {
        const info = readSiteInfo(
          await (async () => {
            const e = entries.find((x) => x.path === 'site.json');
            return e ? new TextDecoder().decode(await readBlob(siteId, e.hash)) : null;
          })(),
          '',
        );
        const signal = contentSignal(info.ai);
        const res = await answer(
          `"${hit!.hash.slice(0, 32)}-md-${versionOf(entries, opts.baseUrl!, false)}${stamp}"`,
          {
            'content-type': 'text/markdown; charset=utf-8',
            vary: 'Accept',
            ...(signal ? { 'content-signal': signal } : {}),
          },
          async () => {
            const raw = new TextDecoder().decode(await bytesOf(hit!));
            const html = facts ? fillFacts(raw, facts.doc, { now }) : raw;
            return encode(await pageMarkdown(await source(), hit!.path, html));
          },
        );
        return res;
      } else {
        // Extension scripts (cookie banner, ...) and structured data go into pages when they are
        // served. Both change the body, so they change the etag too: a visitor's cached copy must
        // not hide a new banner.
        const scripts = await headScripts.headScriptsOf(siteId);
        const extra = [
          scripts.length
            ? shortHash(scripts.map((x) => `${x.extensionId}=${x.src}`).join('|'))
            : '',
          opts.baseUrl ? versionOf(entries, opts.baseUrl, false) : '',
          opts.reportUrl ? shortHash(opts.reportUrl) : '',
          opts.badgeUrl ? `b${shortHash(opts.badgeUrl)}` : '',
        ].filter(Boolean);
        return answer(
          `"${hit!.hash.slice(0, 32)}${extra.map((x) => `-${x}`).join('')}${stamp}"`,
          {
            'content-type': contentTypeOf(hit!.path),
            ...(opts.baseUrl ? { vary: 'Accept' } : {}),
          },
          async () => {
            const raw = await bytesOf(hit!);
            if (
              raw.length > 5_000_000 ||
              (!scripts.length && !opts.baseUrl && !opts.reportUrl && !opts.badgeUrl && !facts)
            ) {
              return raw;
            }
            const stored = new TextDecoder().decode(raw);
            let html = facts ? fillFacts(stored, facts.doc, { now }) : stored;
            const filled = html !== stored;
            let ld = '';
            let localized = html;
            if (opts.baseUrl) {
              const src = await source();
              ld = await pageJsonLd(src, hit!.path, html);
              const languages = languagesOf(await src.read('site.json'));
              localized = localizePage(html, hit!.path, new Set(src.paths), languages, (p) =>
                absoluteUrl(p, opts.baseUrl!),
              );
            }
            const lines = opts.reportUrl || opts.badgeUrl;
            if (!filled && !ld && localized === html && !scripts.length && !lines) return raw;
            html = localized;
            if (ld) html = injectJsonLd(html, ld);
            if (scripts.length) html = injectHeadScripts(html, scripts);
            if (opts.reportUrl) html = injectReportBar(html, opts.reportUrl);
            if (opts.badgeUrl) html = injectBadge(html, opts.badgeUrl);
            return encode(html);
          },
        );
      }
    }
    const nf = found.get('404.html');
    if (nf) {
      // The error page is a page like any other: it must not be a way around the report line.
      let body = await readBlob(siteId, nf.hash);
      if (facts) {
        const text = new TextDecoder().decode(body);
        if (hasBindings(text)) body = encode(fillFacts(text, facts.doc, { now }));
      }
      if (opts.reportUrl) {
        body = new TextEncoder().encode(
          injectReportBar(new TextDecoder().decode(body), opts.reportUrl),
        );
      }
      if (opts.badgeUrl) {
        body = encode(injectBadge(new TextDecoder().decode(body), opts.badgeUrl));
      }
      return {
        status: 404,
        headers: {
          ...base,
          'content-type': contentTypeOf('404.html'),
          'cache-control': 'no-store',
        },
        body,
      };
    }
    return {
      status: 404,
      headers: {
        ...base,
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
      },
      body: new TextEncoder().encode('Not found'),
    };
  }

  // ---- export / import ------------------------------------------------------------------------

  /**
   * The live version as a tar archive, with the pages built from collections written out as
   * plain files. `baseUrl` gives the RSS feed and canonical links their full address.
   */
  async function exportSite(
    siteId: string,
    opts: { baseUrl?: string } = {},
  ): Promise<{ tar: Uint8Array; files: number }> {
    const site = await getSite(siteId);
    if (!site.liveCommitId) throw new CoreError('invalid', 'Nothing is published yet.');
    const entries = await listFiles(siteId, 'live');
    const files = [];
    const known = await canon.getCanon(siteId);
    const shown = (path: string, content: Uint8Array) => {
      if (!known || !/\.html?$/i.test(path) || isTemplatePath(path)) return content;
      const text = new TextDecoder().decode(content);
      return hasBindings(text)
        ? new TextEncoder().encode(fillFacts(text, known.doc, { now: rt.now() }))
        : content;
    };
    for (const e of entries)
      files.push({ path: e.path, content: shown(e.path, await readBlob(siteId, e.hash)) });
    for (const page of (await builtPages(siteId, entries, opts.baseUrl)).values()) {
      const content = new TextEncoder().encode(await page.render());
      files.push({ path: page.path, content: shown(page.path, content) });
    }
    return { tar: writeTar(files, Math.floor(rt.now() / 1000)), files: files.length };
  }

  /**
   * Replaces the whole site with the given files and publishes the result. It goes through the
   * same draft + checks + atomic publish as an agent edit; on a failed check nothing changes.
   */
  async function importFiles(
    siteId: string,
    files: { path: string; content: Uint8Array }[],
    input: {
      message: string;
      author?: Author;
      /** Live files that stay when the upload does not bring its own version of them. */
      keep?: (path: string) => boolean;
    },
  ): Promise<{ commit: Commit; warnings: Finding[] }> {
    if (files.length === 0) throw new CoreError('invalid', 'The archive has no usable files.');
    if (files.length > limits.maxFiles)
      throw new CoreError('limit', `More than ${limits.maxFiles} files.`);
    const site = await getSite(siteId);
    if (site.status === 'suspended') throw new CoreError('blocked', 'This site is suspended.');
    if ((await draftStatus(siteId)).exists) {
      throw new CoreError(
        'conflict',
        'There is an open draft. Publish or discard it before importing.',
      );
    }
    try {
      await stageFiles(site, files, input.keep);
      return await publish(siteId, input);
    } catch (e) {
      await discardDraft(siteId);
      throw e;
    }
  }

  /** Writes the files into a fresh draft as the whole new content of the site. */
  async function stageFiles(
    site: Site,
    files: { path: string; content: Uint8Array }[],
    keepLive?: (path: string) => boolean,
  ): Promise<void> {
    const keep = new Set(files.map((f) => f.path));
    const ops: DraftOp[] = files.map((f) => ({ path: f.path, content: f.content }));
    if (site.liveCommitId) {
      for (const e of await listFiles(site.id, 'live')) {
        if (!keep.has(e.path) && !keepLive?.(e.path)) ops.push({ path: e.path, delete: true });
      }
    }
    for (let i = 0; i < ops.length; i += MAX_OPS_PER_WRITE) {
      await writeDraft(site.id, ops.slice(i, i + MAX_OPS_PER_WRITE));
    }
  }

  const madeHere = (path: string) => isCollectionPath(path) || isTemplatePath(path);

  /**
   * Publishes an uploaded site (see import.ts) over the current one. Files come from the upload,
   * but what was made on Eolian and is not in it stays: collections, their templates and site.json.
   *
   * An agent's upload to a site that needs the owner's OK stops at the draft and asks for it:
   * `commit` is then null and `notify` says whether the owner should be told.
   */
  async function importSite(
    siteId: string,
    prepared: PreparedSite,
    input: { message: string; author?: Author },
  ): Promise<{ commit: Commit | null; warnings: Finding[]; notify?: boolean }> {
    let files = prepared.files;
    const live = prepared.generatedSiteJson
      ? (await lookup(siteId, 'live', ['site.json'])).get('site.json')
      : undefined;
    if (live) {
      // A published site.json passed the checks, so it is a JSON object.
      const json = JSON.parse(
        new TextDecoder().decode(await readBlob(siteId, live.hash)),
      ) as Record<string, unknown>;
      if (prepared.spa) json.fallback = 'index.html';
      else delete json.fallback;
      const content = new TextEncoder().encode(`${JSON.stringify(json, null, 2)}\n`);
      files = files.map((f) => (f.path === 'site.json' ? { path: f.path, content } : f));
    }
    const site = await getSite(siteId);
    if ((input.author ?? 'agent') !== 'agent' || !needsApproval(site)) {
      return importFiles(siteId, files, { ...input, keep: madeHere });
    }
    if (site.status === 'suspended') throw new CoreError('blocked', 'This site is suspended.');
    if ((await draftStatus(siteId)).exists) {
      // A newer upload replaces one the owner has not answered yet; other drafts are left alone.
      const waiting = await approvals.publishRequest(siteId);
      if (waiting?.status !== 'pending' || !waiting.message.startsWith(IMPORT_PREFIX)) {
        throw new CoreError(
          'conflict',
          'There is an open draft. Publish or discard it before importing.',
        );
      }
      await discardDraft(siteId);
    }
    try {
      await stageFiles(site, files, madeHere);
      const asked = await requestPublish(siteId, input);
      return { commit: null, ...asked };
    } catch (e) {
      await discardDraft(siteId);
      throw e;
    }
  }

  /** True when site.json asks for index.html at unknown page addresses (single-page apps). */
  async function hasFallback(siteId: string, ref: Ref): Promise<boolean> {
    const e = (await lookup(siteId, ref, ['site.json'])).get('site.json');
    if (!e || e.size > 100_000) return false;
    try {
      const json = JSON.parse(new TextDecoder().decode(await readBlob(siteId, e.hash)));
      return (json as { fallback?: unknown } | null)?.fallback === 'index.html';
    } catch {
      return false;
    }
  }

  const accounts = createAccounts(
    db,
    rt,
    getSite,
    async () => (await platformLimits.current()).sites,
  );
  const passwords = createPasswords(db, rt, accounts);

  return {
    ...accounts,
    ...passwords,
    ...createOAuth(db, rt),
    ...createForms(db, rt, plans),
    ...createAnalytics(db, rt),
    ...createBooking(db, rt, canon.getCanon),
    ...createQuote(db, rt, blobs, canon.getCanon),
    ...canon,
    ...createWatch(db, rt, {
      getSite,
      livePages,
      listDomains: domains.listDomains,
      canon: async (siteId) => (await canon.getCanon(siteId))?.doc ?? null,
      warden: async (siteId) => {
        const state = await warden.getWarden(siteId);
        if (!state.enabled) return null;
        const entries = await listFiles(siteId, 'live');
        return reportOf(await wardenSignals(siteId, entries), state, rt.now());
      },
      pageFiles: async (siteId) =>
        (await listFiles(siteId, 'live'))
          .map((e) => e.path)
          .filter((p) => /\.html?$/i.test(p) && !isTemplatePath(p)),
      startDraft: async (siteId) => {
        const draft = await draftStatus(siteId);
        if (draft.changes.length) return false;
        // Nothing in it, and it may start from an older version than the live one.
        if (draft.exists) await discardDraft(siteId);
        return true;
      },
      readDraft: async (siteId, path) =>
        new TextDecoder().decode(await readFile(siteId, path, 'draft')),
      writeDraft,
    }),
    ...warden,
    wardenReport,
    wardenFix,
    /**
     * What the owner's edit of a page means for the facts: a bound place they retyped is a new
     * value of the fact. Read before the edit is saved, applied by the caller after it.
     */
    async factChangesOf(siteId: string, path: string, edits: RegionEdit[]) {
      const known = await canon.getCanon(siteId);
      if (!known?.doc.facts.length) return [];
      const html = new TextDecoder().decode(await readFile(siteId, path, 'draft'));
      const facts = factChanges(html, edits, known.doc, rt.now());
      // Refused before the draft is touched, not after.
      if (facts.length) await canon.checkFacts(siteId, facts);
      return facts;
    },
    ...domains,
    ...createServing(db),
    transplant: createTransplants(db, rt, blobs),
    ...createExtensions(db, rt),
    circle,
    ...createSocial(db, rt, { listFiles, readFile }, async (siteId) => {
      const areas = await areasOf(siteId);
      return (path) => !!areaFor(areas, path);
    }),
    ...headScripts,
    ...approvals,
    requestPublish,
    approvePublish,
    ...createPages({
      listFiles,
      readFile,
      writeDraft,
      // The editor shows current values; element numbering must stay that of the file.
      async present(siteId, html) {
        const known = hasBindings(html) ? await canon.getCanon(siteId) : null;
        return known
          ? fillFacts(html, known.doc, { now: rt.now(), keepExpired: true, keepShape: true })
          : html;
      },
    }),
    ...createMedia({ listFiles, readFile, writeDraft }),
    admin: {
      ...createAdminStore(db, rt),
      ...createAdminDirectory(db, rt),
      ...createAdminOps(db, rt),
      ...createFunnel(db, rt),
    },
    moderation: createModeration(db, rt),
    exportSite,
    importFiles,
    importSite,
    deleteAccount: (accountId: string) => deleteAccountData({ db, blobs }, accountId),
    deleteSite: (accountId: string, siteId: string) =>
      deleteOwnedSite({ db, blobs }, accountId, siteId),
    createSite,
    plans,
    limits: platformLimits,
    siteLimits,
    getSite,
    setBadge,
    getSiteBySlug,
    setBrief,
    issueSiteToken,
    siteForToken,
    revokeSiteTokens,
    listFiles,
    readFile,
    writeDraft,
    draftStatus,
    discardDraft,
    rebaseDraft,
    checkDraft,
    publish,
    history,
    rollback,
    serve,
    /** What is translated, behind or missing in the draft. */
    translations: async (siteId: string) => {
      const paths = (await listFiles(siteId, 'draft')).map((f) => f.path);
      return translationStatus(paths, async (p) =>
        new TextDecoder().decode(await readFile(siteId, p, 'draft')),
      );
    },
  };
}

export type Core = ReturnType<typeof createCore>;
