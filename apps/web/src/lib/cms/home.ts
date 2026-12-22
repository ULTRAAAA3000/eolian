/** What the home page says about an account: each site's week, what waits, and what happened. */
import type { Core, Site } from '@eolian/core';

const DAY = 86_400_000;

export interface HomeSite {
  site: Site;
  /** Visitors per day for the last seven days, oldest first. */
  daily: number[];
  week: number;
  /** Messages from the last day. */
  fresh: number;
  /** Files that differ from the live site. */
  changes: number;
  waiting: boolean;
  /** When something last happened to it. */
  touched: number;
}

export interface HomeEvent {
  siteId: string;
  siteName: string;
  kind: 'message' | 'waiting' | 'published';
  title: string;
  by: string;
  at: number;
  href: string;
}

export interface Need {
  kind: 'approval' | 'messages' | 'draft';
  text: string;
  action: string;
  href: string;
}

export async function homeData(core: Core, accountId: string, sites: Site[], now = Date.now()) {
  const waiting = await core.sitesAwaitingApproval(accountId);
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
      for (const c of history.commits) {
        events.push({
          ...about,
          kind: 'published',
          title: c.message,
          by: c.author === 'agent' ? 'Your agent' : c.author === 'user' ? 'You' : 'Eolian',
          at: c.createdAt,
          href: here,
        });
      }
      for (const m of inbox.submissions.slice(0, 3)) {
        const text = m.fields.message || Object.values(m.fields)[0] || 'An empty message';
        events.push({
          ...about,
          kind: 'message',
          title: `“${text.slice(0, 120)}”`,
          by: m.fields.name || m.fields.email || m.form,
          at: m.createdAt,
          href: `${here}/messages`,
        });
      }
      const request = waiting.has(site.id) ? await core.publishRequest(site.id) : null;
      if (request) {
        events.push({
          ...about,
          kind: 'waiting',
          title: request.message,
          by: 'Your agent',
          at: request.createdAt,
          href: `${here}/review`,
        });
      }
      const daily = report.daily.map((d) => d.visitors);
      return {
        site,
        daily,
        week: daily.reduce((n, v) => n + v, 0),
        fresh: inbox.submissions.filter((m) => m.createdAt > now - DAY).length,
        changes: draft.changes.length,
        waiting: waiting.has(site.id),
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
  return { cards, events: events.slice(0, 4), needs: needsOf(cards) };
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
      text: `Unpublished changes on ${c.site.name}`,
      action: 'Look',
      href: `${at(c)}/review`,
    }));
  return [...approvals, ...messages, ...drafts];
}

/** Points of a small area chart in a `width` × `height` box; a quiet week is a flat floor. */
export function sparkline(values: number[], width: number, height: number): string {
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  return values
    .map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 6)).toFixed(1)}`)
    .join(' ');
}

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
