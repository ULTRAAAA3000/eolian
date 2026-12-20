import { ensureSchema, type D1Like } from './db';

/** Read models for the owner admin panel. Emails are shown in full: the panel is owner-only. */

export interface SubscriberRow {
  id: number;
  email: string;
  status: 'pending' | 'confirmed' | 'unsubscribed';
  source: string;
  createdAt: number;
  confirmSentAt: number | null;
  confirmedAt: number | null;
  unsubscribedAt: number | null;
}

const DAY = 24 * 60 * 60 * 1000;

export async function waitlistOverview(db: D1Like, now = Date.now(), days = 14) {
  await ensureSchema(db);
  const byStatus: Record<string, number> = { pending: 0, confirmed: 0, unsubscribed: 0 };
  for (const r of (
    await db
      .prepare(`SELECT status, COUNT(*) AS n FROM subscribers GROUP BY status`)
      .all<{ status: string; n: number }>()
  ).results) {
    byStatus[r.status] = Number(r.n);
  }
  const unsent =
    (
      await db
        .prepare(
          `SELECT COUNT(*) AS n FROM subscribers WHERE status = 'pending' AND confirm_sent_at IS NULL`,
        )
        .first<{ n: number }>()
    )?.n ?? 0;
  const rows = (
    await db
      .prepare(
        `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, COUNT(*) AS n
         FROM subscribers WHERE created_at >= ? GROUP BY day`,
      )
      .bind(now - days * DAY)
      .all<{ day: string; n: number }>()
  ).results;
  const map = new Map(rows.map((r) => [r.day, Number(r.n)]));
  const perDay = Array.from({ length: days }, (_, i) => {
    const day = new Date(now - (days - 1 - i) * DAY).toISOString().slice(0, 10);
    return { day, count: map.get(day) ?? 0 };
  });
  const bySource = (
    await db
      .prepare(
        `SELECT source, COUNT(*) AS n FROM subscribers GROUP BY source ORDER BY n DESC LIMIT 8`,
      )
      .all<{ source: string; n: number }>()
  ).results.map((r) => ({ source: r.source, count: Number(r.n) }));
  return { byStatus, unsent: Number(unsent), perDay, bySource };
}

export async function listSubscribers(
  db: D1Like,
  opts: { q?: string; status?: string; limit?: number; offset?: number } = {},
): Promise<{ rows: SubscriberRow[]; hasMore: boolean }> {
  await ensureSchema(db);
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const where: string[] = [];
  const args: unknown[] = [];
  if (opts.q?.trim()) {
    where.push(`email LIKE ? ESCAPE '\\'`);
    args.push(
      `%${opts.q
        .trim()
        .slice(0, 80)
        .replace(/[%_\\]/g, (c) => '\\' + c)}%`,
    );
  }
  if (opts.status && ['pending', 'confirmed', 'unsubscribed'].includes(opts.status)) {
    where.push('status = ?');
    args.push(opts.status);
  }
  const rows = (
    await db
      .prepare(
        `SELECT id, email, status, source, created_at, confirm_sent_at, confirmed_at, unsubscribed_at
         FROM subscribers ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...args, limit + 1, Math.max(opts.offset ?? 0, 0))
      .all<{
        id: number;
        email: string;
        status: SubscriberRow['status'];
        source: string;
        created_at: number;
        confirm_sent_at: number | null;
        confirmed_at: number | null;
        unsubscribed_at: number | null;
      }>()
  ).results;
  return {
    rows: rows.slice(0, limit).map((r) => ({
      id: r.id,
      email: r.email,
      status: r.status,
      source: r.source,
      createdAt: r.created_at,
      confirmSentAt: r.confirm_sent_at,
      confirmedAt: r.confirmed_at,
      unsubscribedAt: r.unsubscribed_at,
    })),
    hasMore: rows.length > limit,
  };
}
