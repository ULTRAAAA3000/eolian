import { summaryOf, type Core, type NewPost, type Site } from '@eolian/core';
import { getSecret } from '../flow';
import type { Vault } from '../vault';
import { VaneApiError, VaneClient } from './client';

/**
 * Hands new blog posts to Vane as scheduled posts. Called after a publish (cms/runtime.ts) and
 * from the "Try again" button. A call that failed is never repeated by itself: Vane may have
 * accepted it, and a double post is worse than a missing one.
 */
export interface AnnounceDeps {
  core: Core;
  vault: Vault;
  /** Public origin of Eolian, for sites served under /s/<slug>/. */
  origin: string;
  sitesDomain?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

/** Bluesky's limit is 300, the smallest of the networks Vane posts text to. */
const MAX_TEXT = 300;

export const siteUrl = (d: Pick<AnnounceDeps, 'origin' | 'sitesDomain'>, slug: string) =>
  d.sitesDomain ? `https://${slug}.${d.sitesDomain}/` : `${d.origin}/s/${slug}/`;

/** Cuts at a word and counts whole characters, so an emoji is never split. */
function clip(text: string, max: number): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  if (chars.length <= max) return chars.join('');
  if (max < 2) return '';
  const cut = chars.slice(0, max - 1).join('');
  return `${cut.replace(/\s+\S*$/, '') || cut}…`;
}

/** Title, a line of summary if there is room, and the link. */
export function announcementText(post: NewPost, url: string): string {
  const room = MAX_TEXT - [...url].length - 2;
  const title = clip(
    String(typeof post.item.title === 'string' && post.item.title ? post.item.title : post.item.id),
    Math.max(room, 20),
  );
  const left = room - [...title].length - 2;
  const summary = left >= 40 ? clip(summaryOf(post.item), left) : '';
  return [title, summary, url].filter(Boolean).join('\n\n');
}

/** The post's picture as a full https address, when it is a kind every network takes. */
export function announcementImage(post: NewPost, base: string): string | undefined {
  const raw = post.item.image ?? post.item.cover;
  if (typeof raw !== 'string' || !raw) return undefined;
  try {
    const url = new URL(raw, base);
    return url.protocol === 'https:' && /\.(jpe?g|png|webp)$/i.test(url.pathname)
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

async function send(d: AnnounceDeps, site: Site, posts: NewPost[]): Promise<void> {
  const settings = await d.core.announceSettings(site.id);
  const conn = site.accountId
    ? await getSecret({ core: d.core, vault: d.vault }, site.accountId, 'vane')
    : null;
  const client = conn ? new VaneClient(conn.secret, d.fetch ?? fetch) : null;
  const base = siteUrl(d, site.slug);
  for (const post of posts) {
    if (!client) {
      await d.core.finishAnnouncement(site.id, post, {
        status: 'failed',
        error: 'Vane is not connected.',
      });
      continue;
    }
    const scheduledAt = Math.floor((d.now ?? Date.now)() / 1000) + settings.delayMinutes * 60;
    try {
      const r = await client.createPost({
        content: announcementText(post, `${base}${post.path}`),
        channelIds: settings.channelIds,
        scheduledAt,
        mediaUrl: announcementImage(post, base),
      });
      await d.core.finishAnnouncement(site.id, post, {
        status: r.test ? 'test' : 'scheduled',
        scheduledAt,
      });
    } catch (e) {
      await d.core.finishAnnouncement(site.id, post, {
        status: 'failed',
        error: e instanceof VaneApiError ? e.message : 'Something went wrong.',
      });
      if (!(e instanceof VaneApiError)) throw e;
    }
  }
}

export async function announcePublished(d: AnnounceDeps, siteId: string): Promise<void> {
  const site = await d.core.getSite(siteId);
  if (!site.accountId || site.status === 'suspended') return;
  const posts = await d.core.claimAnnouncements(siteId);
  if (posts.length) await send(d, site, posts);
}

export async function retryAnnouncement(
  d: AnnounceDeps,
  siteId: string,
  collection: string,
  itemId: string,
): Promise<boolean> {
  const site = await d.core.getSite(siteId);
  if (site.status === 'suspended' || !(await d.core.announceSettings(siteId)).enabled) return false;
  const post = await d.core.reclaimAnnouncement(siteId, collection, itemId);
  if (!post) return false;
  await send(d, site, [post]);
  return true;
}
