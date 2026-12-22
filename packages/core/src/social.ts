import { isCollectionPath, parseCollection, publicItems, type Item } from './collections';
import { CoreError } from './errors';
import type { PagesConfig } from './pages-config';
import type { Runtime, SqlDatabase } from './ports';
import type { FileEntry } from './types';

/**
 * Announcing new blog posts on social networks. The core keeps the owner's choice and a ledger
 * of posts already dealt with, so nothing is ever posted twice; the web app does the posting
 * (it holds the Vane key). Settings are the owner's: no agent tool reads or writes them.
 */

export const DELAY_CHOICES = [10, 60, 180, 1440] as const;
export const DEFAULT_DELAY = 10;
/** More new posts than this in one publish is an import or a rename, not news. */
export const MAX_AT_ONCE = 3;
const MAX_CHANNELS = 20;

export interface AnnounceSettings {
  enabled: boolean;
  channelIds: string[];
  /** How long a post waits in Vane, where it can still be cancelled. */
  delayMinutes: number;
}

export type AnnounceStatus =
  /** Claimed, being handed to Vane. */
  | 'pending'
  | 'scheduled'
  /** Vane test mode: checked, nothing will be sent. */
  | 'test'
  | 'failed'
  /** Too many at once (MAX_AT_ONCE). */
  | 'skipped';

export interface Announcement {
  collection: string;
  itemId: string;
  title: string;
  status: AnnounceStatus;
  error: string | null;
  scheduledAt: number | null;
  createdAt: number;
}

export interface NewPost {
  collection: string;
  item: Item;
  /** Address of the post below the site root, e.g. "blog/hello". */
  path: string;
}

interface Row {
  collection: string;
  item_id: string;
  title: string;
  status: AnnounceStatus | 'seen';
  error: string | null;
  scheduled_at: number | null;
  created_at: number;
}

interface Files {
  listFiles(siteId: string, ref: 'live'): Promise<FileEntry[]>;
  readFile(siteId: string, path: string, ref: 'live'): Promise<Uint8Array>;
}

const titleOf = (item: Item): string =>
  String(typeof item.title === 'string' && item.title.trim() ? item.title : item.id).slice(0, 200);

export function createSocial(
  db: SqlDatabase,
  rt: Runtime,
  files: Files,
  /** Addresses of the closed part: they are never announced. */
  closedOf: (siteId: string) => Promise<(path: string) => boolean> = async () => () => false,
) {
  /** Posts visitors can read right now: items of collections that have pages and a feed. */
  async function livePosts(siteId: string): Promise<NewPost[]> {
    const out: NewPost[] = [];
    const closed = await closedOf(siteId);
    const entries = (await files.listFiles(siteId, 'live'))
      .filter((f) => isCollectionPath(f.path))
      .sort((a, b) => a.path.localeCompare(b.path));
    for (const f of entries) {
      const doc = parseCollection(
        new TextDecoder().decode(await files.readFile(siteId, f.path, 'live')),
      );
      const pages = doc?.pages as PagesConfig | undefined;
      if (!doc || !pages?.feed || closed(f.path)) continue;
      const collection = f.path.slice('collections/'.length, -'.json'.length);
      for (const item of publicItems(doc.items)) {
        if (closed(`${pages.path}/${item.id}.html`)) continue;
        out.push({ collection, item, path: `${pages.path}/${item.id}` });
      }
    }
    return out;
  }

  async function announceSettings(siteId: string): Promise<AnnounceSettings> {
    const r = await db
      .prepare(`SELECT * FROM social_settings WHERE site_id = ?`)
      .bind(siteId)
      .first<{ enabled: number; channel_ids: string; delay_minutes: number }>();
    return r
      ? {
          enabled: r.enabled === 1,
          channelIds: JSON.parse(r.channel_ids) as string[],
          delayMinutes: r.delay_minutes,
        }
      : { enabled: false, channelIds: [], delayMinutes: DEFAULT_DELAY };
  }

  const record = (siteId: string, p: NewPost, status: Row['status']) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO social_announcements (site_id, collection, item_id, title, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(siteId, p.collection, p.item.id, titleOf(p.item), status, rt.now());

  async function saveAnnounceSettings(siteId: string, input: AnnounceSettings): Promise<void> {
    const channelIds = [...new Set(input.channelIds)].filter((c) => c && c.length <= 100);
    if (channelIds.length > MAX_CHANNELS) {
      throw new CoreError('limit', `Pick at most ${MAX_CHANNELS} channels.`);
    }
    if (input.enabled && channelIds.length === 0) {
      throw new CoreError('invalid', 'Pick at least one channel.');
    }
    if (!(DELAY_CHOICES as readonly number[]).includes(input.delayMinutes)) {
      throw new CoreError('invalid', 'Pick one of the offered waiting times.');
    }
    // Switching on starts from now: what is already published is not news.
    if (input.enabled && !(await announceSettings(siteId)).enabled) {
      for (const p of await livePosts(siteId)) await record(siteId, p, 'seen').run();
    }
    await db
      .prepare(
        `INSERT INTO social_settings (site_id, enabled, channel_ids, delay_minutes)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (site_id) DO UPDATE SET enabled = ?2, channel_ids = ?3, delay_minutes = ?4`,
      )
      .bind(siteId, input.enabled ? 1 : 0, JSON.stringify(channelIds), input.delayMinutes)
      .run();
  }

  /** Switch off for every site of an account (Vane was disconnected). */
  async function disableAnnouncements(accountId: string): Promise<void> {
    await db
      .prepare(
        `UPDATE social_settings SET enabled = 0
         WHERE site_id IN (SELECT id FROM sites WHERE account_id = ?)`,
      )
      .bind(accountId)
      .run();
  }

  /**
   * The posts that became public and have not been dealt with, each now marked as taken: two
   * publishes running at once cannot both get the same post. "announce": false opts a post out.
   */
  async function claimAnnouncements(siteId: string): Promise<NewPost[]> {
    if (!(await announceSettings(siteId)).enabled) return [];
    const known = new Set(
      (
        await db
          .prepare(`SELECT collection, item_id FROM social_announcements WHERE site_id = ?`)
          .bind(siteId)
          .all<{ collection: string; item_id: string }>()
      ).results.map((r) => `${r.collection}/${r.item_id}`),
    );
    const fresh = (await livePosts(siteId)).filter(
      (p) => p.item.announce !== false && !known.has(`${p.collection}/${p.item.id}`),
    );
    const status = fresh.length > MAX_AT_ONCE ? 'skipped' : 'pending';
    const claimed: NewPost[] = [];
    for (const p of fresh) {
      const r = await record(siteId, p, status).run();
      if (status === 'pending' && (r.meta?.changes ?? 0) === 1) claimed.push(p);
    }
    return claimed;
  }

  /** The owner asks again for a post that failed or was skipped. Null if it is gone or taken. */
  async function reclaimAnnouncement(
    siteId: string,
    collection: string,
    itemId: string,
  ): Promise<NewPost | null> {
    const post = (await livePosts(siteId)).find(
      (p) => p.collection === collection && p.item.id === itemId,
    );
    if (!post) return null;
    const r = await db
      .prepare(
        `UPDATE social_announcements SET status = 'pending', error = NULL, created_at = ?4
         WHERE site_id = ?1 AND collection = ?2 AND item_id = ?3 AND status IN ('failed', 'skipped')`,
      )
      .bind(siteId, collection, itemId, rt.now())
      .run();
    return (r.meta?.changes ?? 0) === 1 ? post : null;
  }

  async function finishAnnouncement(
    siteId: string,
    post: NewPost,
    result: { status: 'scheduled' | 'test' | 'failed'; scheduledAt?: number; error?: string },
  ): Promise<void> {
    await db
      .prepare(
        `UPDATE social_announcements SET status = ?4, scheduled_at = ?5, error = ?6
         WHERE site_id = ?1 AND collection = ?2 AND item_id = ?3`,
      )
      .bind(
        siteId,
        post.collection,
        post.item.id,
        result.status,
        result.scheduledAt ?? null,
        result.error?.slice(0, 400) ?? null,
      )
      .run();
  }

  async function listAnnouncements(siteId: string, limit = 10): Promise<Announcement[]> {
    const { results } = await db
      .prepare(
        `SELECT * FROM social_announcements WHERE site_id = ? AND status != 'seen'
         ORDER BY created_at DESC LIMIT ?`,
      )
      .bind(siteId, limit)
      .all<Row>();
    return results.map((r) => ({
      collection: r.collection,
      itemId: r.item_id,
      title: r.title,
      status: r.status as AnnounceStatus,
      error: r.error,
      scheduledAt: r.scheduled_at,
      createdAt: r.created_at,
    }));
  }

  return {
    announceSettings,
    saveAnnounceSettings,
    disableAnnouncements,
    claimAnnouncements,
    reclaimAnnouncement,
    finishAnnouncement,
    listAnnouncements,
  };
}
