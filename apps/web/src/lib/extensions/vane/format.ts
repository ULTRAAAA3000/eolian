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
    channelId: string;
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
      channelId: p.channelId,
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

/** "+12%", "-5%", or null when there is nothing to compare with. */
export function change(now: number, before: number): { text: string; up: boolean } | null {
  if (before <= 0) return now > 0 ? { text: 'new', up: true } : null;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return { text: '0%', up: true };
  return { text: `${pct > 0 ? '+' : ''}${pct}%`, up: pct > 0 };
}

/** Bar heights (0..100) for a series, the tallest being 100. A zero stays a zero. */
export function barHeights(values: number[]): number[] {
  const max = Math.max(0, ...values);
  return values.map((v) => (max === 0 || v <= 0 ? 0 : Math.max(4, Math.round((v / max) * 100))));
}

export const compact = (n: number | null | undefined) =>
  n == null
    ? '–'
    : n >= 10_000
      ? `${Math.round(n / 1000)}k`
      : n >= 1000
        ? `${(n / 1000).toFixed(1)}k`
        : String(n);

/** The ?group= of an address, when it looks like an id; anything else means "all channels". */
export function groupParam(url: URL): string | undefined {
  const g = url.searchParams.get('group') ?? '';
  return /^[\w-]{1,64}$/.test(g) ? g : undefined;
}

/** True when the post goes (or went) to at least one channel of the group. */
export function inGroup(
  post: { channels: { channelId: string }[] },
  group: { channelIds: string[] },
): boolean {
  return post.channels.some((c) => group.channelIds.includes(c.channelId));
}
