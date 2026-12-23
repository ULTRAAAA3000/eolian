/** What the home page says about an account: each site's week, what waits, and what happened. */
import type { Core, Site } from '@eolian/core';

const DAY = 86_400_000;

export interface HomeSite {
  site: Site;
  /** Visitors per day for the last seven days, oldest first. */
  daily: { day: string; visitors: number }[];
  week: number;
  /** Visitors in the seven days before these. */
  before: number;
  /** Messages in the last seven days. */
  leads: number;
  /** The version that is live now. */
  head: { seq: number; message: string; by: string; at: number } | null;
  /** Messages from the last day. */
  fresh: number;
  /** Files that differ from the live site. */
  changes: number;
  waiting: boolean;
  /** Things Watch found that the owner has not dealt with. */
  broken: number;
  /** When something last happened to it. */
  touched: number;
}

export interface HomeEvent {
  siteId: string;
  siteName: string;
  kind: 'message' | 'waiting' | 'published';
  title: string;
  detail: string;
  by: string;
  at: number;
  href: string;
}

export interface Need {
  kind: 'approval' | 'watch' | 'messages' | 'draft';
  text: string;
  action: string;
  href: string;
}

export async function homeData(core: Core, accountId: string, sites: Site[], now = Date.now()) {
  const [waiting, broken] = await Promise.all([
    core.sitesAwaitingApproval(accountId),
    core.watchCounts(accountId),
  ]);
  const events: HomeEvent[] = [];
  const cards: HomeSite[] = await Promise.all(
    sites.map(async (site) => {
      const here = `/dashboard/${site.id}`;
      const [report, history, inbox, draft] = await Promise.all([
        core.analyticsReport(site.id, { days: 7 }),
        core.history(site.id, { limit: 3 }),
        core.listSubmissions(site.id, { limit: 20 }),
        core.draftStatus(site.id),
      ]);
      const about = { siteId: site.id, siteName: site.name };
      const who = (author: string) =>
        author === 'agent' ? 'Your agent' : author === 'user' ? 'You' : 'Eolian';
      for (const c of history.commits) {
        events.push({
          ...about,
          kind: 'published',
          title: `Published version ${c.seq}`,
          detail: c.message,
          by: who(c.author),
          at: c.createdAt,
          href: here,
        });
      }
      for (const m of inbox.submissions.slice(0, 3)) {
        const text = m.fields.message || Object.values(m.fields)[0] || 'An empty message';
        events.push({
          ...about,
          kind: 'message',
          title: `Message from ${m.fields.name || m.fields.email || m.form}`,
          detail: `“${text.slice(0, 120)}”`,
          by: 'Visitor',
          at: m.createdAt,
          href: `${here}/messages`,
        });
      }
      const request = waiting.has(site.id) ? await core.publishRequest(site.id) : null;
      if (request) {
        events.push({
          ...about,
          kind: 'waiting',
          title: 'Asks to publish',
          detail: request.message,
          by: 'Your agent',
          at: request.createdAt,
          href: `${here}/review`,
        });
      }
      const head = history.commits[0];
      return {
        site,
        daily: report.daily.map(({ day, visitors }) => ({ day, visitors })),
        week: report.visitors,
        before: report.previous.visitors,
        leads: report.leads,
        head: head
          ? { seq: head.seq, message: head.message, by: who(head.author), at: head.createdAt }
          : null,
        fresh: inbox.submissions.filter((m) => m.createdAt > now - DAY).length,
        changes: draft.changes.length,
        waiting: waiting.has(site.id),
        broken: broken.get(site.id) ?? 0,
        touched: Math.max(
          site.createdAt,
          history.commits[0]?.createdAt ?? 0,
          request?.createdAt ?? 0,
        ),
      };
    }),
  );
  // The site that waits for the owner leads, then a published one, then the one worked on last.
  cards.sort(
    (a, b) =>
      Number(b.waiting) - Number(a.waiting) ||
      Number(!!b.site.liveCommitId) - Number(!!a.site.liveCommitId) ||
      b.touched - a.touched,
  );
  events.sort((a, b) => b.at - a.at);
  return { cards, events: events.slice(0, 5), needs: needsOf(cards) };
}

/** Everything that waits for the owner, the most urgent first. */
export function needsOf(cards: HomeSite[]): Need[] {
  const at = (c: HomeSite) => `/dashboard/${c.site.id}`;
  const approvals: Need[] = cards
    .filter((c) => c.waiting)
    .map((c) => ({
      kind: 'approval',
      text: `Your agent asks to publish ${c.site.name}`,
      action: 'Review',
      href: `${at(c)}/review`,
    }));
  const messages: Need[] = cards
    .filter((c) => c.fresh > 0)
    .map((c) => ({
      kind: 'messages',
      text: `${c.fresh} new ${c.fresh === 1 ? 'message' : 'messages'} on ${c.site.name}`,
      action: 'Read',
      href: `${at(c)}/messages`,
    }));
  const drafts: Need[] = cards
    .filter((c) => !c.waiting && c.changes > 0 && c.site.liveCommitId)
    .map((c) => ({
      kind: 'draft',
      text: `${c.changes} ${c.changes === 1 ? 'change' : 'changes'} to publish on ${c.site.name}`,
      action: 'Review',
      href: `${at(c)}/review`,
    }));
  const watch: Need[] = cards
    .filter((c) => c.broken > 0)
    .map((c) => ({
      kind: 'watch',
      text: `${c.broken} ${c.broken === 1 ? 'thing needs' : 'things need'} a look on ${c.site.name}`,
      action: 'Look',
      href: `${at(c)}/watch`,
    }));
  return [...approvals, ...watch, ...messages, ...drafts];
}

/** How this week compares with the one before, such as `+18%`; nothing without a past week. */
export function trend(week: number, before: number): string | null {
  if (!before) return null;
  const change = Math.round(((week - before) / before) * 100);
  return `${change > 0 ? '+' : ''}${change}%`;
}

/** `2026-12-22` as `Tue`. */
export const weekday = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });

export function ago(at: number, now = Date.now()): string {
  const min = Math.max(1, Math.round((now - at) / 60_000));
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
  if (min < 48 * 60) return 'yesterday';
  return new Date(at).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}
