import type { VanePost } from './client';

/**
 * The browser sends the wall-clock value of a datetime-local field plus its offset
 * (`Date.getTimezoneOffset()`, minutes, positive west of UTC). Returns unix seconds, or null.
 */
export function toScheduledAt(local: string, offsetMinutes: number): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  if (!Number.isFinite(offsetMinutes) || Math.abs(offsetMinutes) > 14 * 60) return null;
  const ms = Date.parse(`${local}:00Z`);
  if (Number.isNaN(ms)) return null;
  return Math.floor(ms / 1000) + Math.round(offsetMinutes) * 60;
}

export interface PostGroup {
  groupId: string;
  content: string;
  mediaUrl: string | null;
  scheduledAt: number;
  channels: {
    postId: string;
    name: string;
    platform: string;
    status: VanePost['status'];
    error: string | null;
    url: string | null;
  }[];
}

/** Vane returns one row per channel; the screen shows one card per post with its channels. */
export function groupPosts(posts: VanePost[]): PostGroup[] {
  const map = new Map<string, PostGroup>();
  for (const p of posts) {
    let g = map.get(p.groupId);
    if (!g) {
      g = {
        groupId: p.groupId,
        content: p.content,
        mediaUrl: p.mediaUrl,
        scheduledAt: p.scheduledAt,
        channels: [],
      };
      map.set(p.groupId, g);
    }
    g.channels.push({
      postId: p.id,
      name: p.channelName,
      platform: p.platform,
      status: p.status,
      error: p.error,
      url: p.url,
    });
  }
  return [...map.values()];
}

export const NETWORK_LABELS: Record<string, string> = {
  telegram: 'Telegram',
  bluesky: 'Bluesky',
  mastodon: 'Mastodon',
  discord: 'Discord',
  slack: 'Slack',
  devto: 'Dev.to',
  hashnode: 'Hashnode',
  linkedin: 'LinkedIn',
  threads: 'Threads',
  reddit: 'Reddit',
  facebook: 'Facebook',
  youtube: 'YouTube',
  instagram: 'Instagram',
  pinterest: 'Pinterest',
};
export const networkLabel = (p: string) => NETWORK_LABELS[p] ?? p;
