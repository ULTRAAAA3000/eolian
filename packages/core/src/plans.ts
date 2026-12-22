import { CoreError } from './errors';
import type { Runtime, SqlDatabase } from './ports';

/**
 * Beta limits per account, usage accounting and the "I want Pro" list. There is no billing:
 * every account is on the free beta, and Pro is only a list of interested people.
 * Per-site limits (files, file size, live size) are DEFAULT_LIMITS in checks.
 */

export interface AccountLimits {
  sites: number;
  /** All stored bytes of the account's sites: live files, version history and drafts. */
  storageBytes: number;
  /** Form messages accepted per calendar month (UTC), across all sites. */
  formMessagesPerMonth: number;
}

export const BETA_LIMITS: AccountLimits = {
  sites: 5,
  storageBytes: 1024 * 1024 * 1024,
  formMessagesPerMonth: 500,
};

export const PRO_WISHES = [
  { id: 'sites', label: 'More sites' },
  { id: 'storage', label: 'More storage' },
  { id: 'forms', label: 'More form messages' },
  { id: 'domains', label: 'Custom domains' },
  { id: 'team', label: 'Access for a team or clients' },
  { id: 'ai', label: 'Image generation and other AI features' },
] as const;

const MAX_NOTE = 1000;

export interface AccountUsage {
  month: string;
  sites: number;
  storageBytes: number;
  formMessages: number;
  publishes: number;
  limits: AccountLimits;
}

export interface ProInterest {
  wishes: string[];
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProInterestRow extends ProInterest {
  accountId: string;
  email: string;
  usage: AccountUsage;
}

export const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);
const monthStart = (ms: number) => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

export const siteLimitMessage = (max: number) =>
  `The free beta allows ${max} sites per account and this account already has that many. Delete a site you no longer need, or join the Pro list in your account.`;

export function createPlans(db: SqlDatabase, rt: Runtime, limits: AccountLimits) {
  const count = async (sql: string, ...params: unknown[]) =>
    Number(
      (
        await db
          .prepare(sql)
          .bind(...params)
          .first<{ n: number }>()
      )?.n ?? 0,
    );

  const storedBytes = (accountId: string) =>
    count(
      `SELECT COALESCE(SUM(b.size), 0) AS n FROM blobs b JOIN sites s ON s.id = b.site_id
       WHERE s.account_id = ?`,
      accountId,
    );

  async function accountUsage(accountId: string): Promise<AccountUsage> {
    const now = rt.now();
    const month = monthOf(now);
    const [sites, storageBytes, formMessages, publishes] = await Promise.all([
      count(`SELECT COUNT(*) AS n FROM sites WHERE account_id = ?`, accountId),
      storedBytes(accountId),
      count(
        `SELECT forms AS n FROM usage_monthly WHERE account_id = ? AND month = ?`,
        accountId,
        month,
      ),
      count(
        `SELECT COUNT(*) AS n FROM commits c JOIN sites s ON s.id = c.site_id
         WHERE s.account_id = ? AND c.created_at >= ?`,
        accountId,
        monthStart(now),
      ),
    ]);
    return { month, sites, storageBytes, formMessages, publishes, limits };
  }

  /** Refuses new content once the account is full. Unowned sites only have their per-site caps. */
  async function assertStorageRoom(siteId: string, incoming: number): Promise<void> {
    if (incoming === 0) return;
    const site = await db
      .prepare(`SELECT account_id FROM sites WHERE id = ?`)
      .bind(siteId)
      .first<{ account_id: string | null }>();
    if (!site?.account_id) return;
    if ((await storedBytes(site.account_id)) + incoming > limits.storageBytes) {
      throw new CoreError(
        'limit',
        `This account has used its ${Math.round(limits.storageBytes / 1024 / 1024)} MB of beta storage (all sites, with version history). Delete a site you no longer need.`,
      );
    }
  }

  /**
   * Counts one form message against the owner's month, in one statement so that parallel
   * requests cannot pass the limit. The counter survives trimming and deletion of messages.
   */
  async function countFormMessage(
    siteId: string,
  ): Promise<{ accountId: string; month: string; used: number; limit: number } | null> {
    const site = await db
      .prepare(`SELECT account_id FROM sites WHERE id = ?`)
      .bind(siteId)
      .first<{ account_id: string | null }>();
    if (!site?.account_id) return null;
    const month = monthOf(rt.now());
    const row = await db
      .prepare(
        `INSERT INTO usage_monthly (account_id, month, forms) VALUES (?1, ?2, 1)
         ON CONFLICT (account_id, month) DO UPDATE SET forms = forms + 1 WHERE forms < ?3
         RETURNING forms`,
      )
      .bind(site.account_id, month, limits.formMessagesPerMonth)
      .first<{ forms: number }>();
    if (!row) throw new CoreError('limit', 'This site cannot receive more messages this month.');
    return {
      accountId: site.account_id,
      month,
      used: row.forms,
      limit: limits.formMessagesPerMonth,
    };
  }

  const parse = (r: {
    wishes: string;
    note: string;
    created_at: number;
    updated_at: number;
  }): ProInterest => ({
    wishes: r.wishes ? r.wishes.split(',') : [],
    note: r.note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });

  async function setProInterest(
    accountId: string,
    input: { wishes?: string[]; note?: string },
  ): Promise<void> {
    const wishes = PRO_WISHES.map((w) => w.id as string).filter((id) => input.wishes?.includes(id));
    const note = (input.note ?? '').trim().slice(0, MAX_NOTE);
    await db
      .prepare(
        `INSERT INTO pro_interest (account_id, wishes, note, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT (account_id) DO UPDATE SET wishes = ?2, note = ?3, updated_at = ?4`,
      )
      .bind(accountId, wishes.join(','), note, rt.now())
      .run();
  }

  async function getProInterest(accountId: string): Promise<ProInterest | null> {
    const r = await db
      .prepare(`SELECT * FROM pro_interest WHERE account_id = ?`)
      .bind(accountId)
      .first<Parameters<typeof parse>[0]>();
    return r ? parse(r) : null;
  }

  async function removeProInterest(accountId: string): Promise<void> {
    await db.prepare(`DELETE FROM pro_interest WHERE account_id = ?`).bind(accountId).run();
  }

  /** For the owner admin panel: who asked for Pro (oldest first) and what they use. */
  async function listProInterest(limit = 200): Promise<{ total: number; rows: ProInterestRow[] }> {
    const rows = (
      await db
        .prepare(
          `SELECT p.*, a.email FROM pro_interest p JOIN accounts a ON a.id = p.account_id
           ORDER BY p.created_at ASC, p.account_id LIMIT ?`,
        )
        .bind(limit)
        .all<Parameters<typeof parse>[0] & { account_id: string; email: string }>()
    ).results;
    return {
      total: await count(`SELECT COUNT(*) AS n FROM pro_interest`),
      rows: await Promise.all(
        rows.map(async (r) => ({
          ...parse(r),
          accountId: r.account_id,
          email: r.email,
          usage: await accountUsage(r.account_id),
        })),
      ),
    };
  }

  return {
    limits,
    accountUsage,
    assertStorageRoom,
    countFormMessage,
    setProInterest,
    getProInterest,
    removeProInterest,
    listProInterest,
  };
}
