import { CoreError } from './errors';
import type { Runtime, SqlDatabase } from './ports';

/**
 * Connectors: what happens on a site reaches the owner's own Google Calendar, Google Sheets and
 * Telegram, and busy time in the calendar closes booking slots. The account connects a service
 * once (extension_connections, sealed); here are the choices per site, the ledger of what was
 * already sent, and the queries for what is still to send. The sending itself is web code.
 */

export interface ConnectorSettings {
  telegram: { bookings: boolean; quotes: boolean; messages: boolean; approvals: boolean };
  /** `person`: whose time the calendar's busy events close; empty means everybody's. */
  calendar: { busy: boolean; events: boolean; person: string };
  sheets: { enabled: boolean };
}
export type ConnectorId = keyof ConnectorSettings;

export const CONNECTOR_DEFAULTS: ConnectorSettings = {
  telegram: { bookings: true, quotes: true, messages: true, approvals: true },
  calendar: { busy: true, events: true, person: '' },
  sheets: { enabled: false },
};

export interface SavedConnector<K extends ConnectorId = ConnectorId> {
  config: ConnectorSettings[K];
  /** When the choice was last saved; older things are not sent afterwards. 0: never saved. */
  since: number;
  /** The spreadsheet made for the site, and when the calendar was last read. */
  externalId: string;
  syncedAt: number;
  /** The `since` for which existing bookings were last noted as already known. */
  seeded: number;
}

export interface PendingItem {
  /** "booking:<id>", "quote:<id>", "message:<id>" or "approval:<site>". */
  ref: string;
  /** What it looked like when sent; a different value means there is news. */
  state: string;
  /** What was sent before, or null. */
  sentState: string | null;
  data: Record<string, unknown>;
}

/**
 * A send that keeps failing is retried with a doubling pause (1, 2, 4 … 360 minutes) and given up
 * at this weight, after about three days. A refusal of the item itself weighs more.
 */
export const MAX_ATTEMPTS = 20;
export const REFUSED = 4;
const MAX_BUSY = 400;
const HOUR = 3_600_000;
const pause = (now: string) =>
  `c.at + 60000 * min(360, 1 << min(max(c.attempts - 1, 0), 9)) <= ${now}`;

export function createConnectors(db: SqlDatabase, rt: Runtime) {
  async function get<K extends ConnectorId>(siteId: string, id: K): Promise<SavedConnector<K>> {
    const r = await db
      .prepare(
        `SELECT config, since, external_id, synced_at, seeded FROM connector_settings
         WHERE site_id = ? AND connector = ?`,
      )
      .bind(siteId, id)
      .first<{
        config: string;
        since: number;
        external_id: string;
        synced_at: number;
        seeded: number;
      }>();
    return {
      config: {
        ...CONNECTOR_DEFAULTS[id],
        ...(r ? (JSON.parse(r.config) as object) : {}),
      } as ConnectorSettings[K],
      since: r?.since ?? 0,
      externalId: r?.external_id ?? '',
      syncedAt: r?.synced_at ?? 0,
      seeded: r?.seeded ?? 0,
    };
  }

  /** Changes the named choices only. Anything that is not a known choice is refused. */
  async function save<K extends ConnectorId>(
    siteId: string,
    id: K,
    changes: Record<string, unknown>,
  ): Promise<ConnectorSettings[K]> {
    if (!Object.hasOwn(CONNECTOR_DEFAULTS, id))
      throw new CoreError('invalid', 'Unknown connector.');
    const current = await get(siteId, id);
    const next: Record<string, unknown> = { ...current.config };
    const defaults = CONNECTOR_DEFAULTS[id] as Record<string, unknown>;
    for (const [key, value] of Object.entries(changes)) {
      if (!Object.hasOwn(defaults, key) || typeof value !== typeof defaults[key])
        throw new CoreError('invalid', `Unknown setting "${key}" for ${id}.`);
      next[key] = typeof value === 'string' ? value.slice(0, 60) : value;
    }
    // Only switching something on moves the mark: older things are then not sent in a flood.
    const gained = Object.entries(next).some(
      ([k, v]) => v === true && (current.config as Record<string, unknown>)[k] !== true,
    );
    await db
      .prepare(
        `INSERT INTO connector_settings (site_id, connector, config, since) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (site_id, connector) DO UPDATE SET config = ?3, since = ?4`,
      )
      .bind(siteId, id, JSON.stringify(next), gained ? rt.now() : current.since)
      .run();
    // Switched off means open again at once, also when the connection no longer works.
    if (id === 'calendar' && next.busy === false) await clearBusy(siteId);
    return next as unknown as ConnectorSettings[K];
  }

  async function mark(
    siteId: string,
    id: ConnectorId,
    field: 'external_id' | 'synced_at' | 'seeded',
    value: string | number,
  ): Promise<void> {
    await db
      .prepare(
        `INSERT INTO connector_settings (site_id, connector, config, since, ${field})
         VALUES (?1, ?2, '{}', 0, ?3)
         ON CONFLICT (site_id, connector) DO UPDATE SET ${field} = ?3`,
      )
      .bind(siteId, id, value)
      .run();
  }

  /** Replaces the busy times read from the owner's calendar; they close booking like time off. */
  async function replaceBusy(
    siteId: string,
    staffId: string,
    busy: { start: number; end: number }[],
  ): Promise<void> {
    const rows = busy
      .filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end) && b.end > b.start)
      .sort((a, b) => a.start - b.start)
      .slice(0, MAX_BUSY);
    await db.batch([
      db.prepare(`DELETE FROM slot_timeoff WHERE site_id = ? AND source = 'calendar'`).bind(siteId),
      ...rows.map((b) =>
        // Not written back if the calendar was disconnected while it was being read.
        db
          .prepare(
            `INSERT INTO slot_timeoff (id, site_id, staff_id, start_at, end_at, note, source)
             SELECT ?1,?2,?3,?4,?5,'','calendar' WHERE EXISTS (
               SELECT 1 FROM extension_connections e JOIN sites s ON s.account_id = e.account_id
               WHERE s.id = ?2 AND e.extension_id = 'google-calendar')`,
          )
          .bind(rt.id('off'), siteId, staffId, b.start, b.end),
      ),
    ]);
  }

  async function clearBusy(siteId: string) {
    await db
      .prepare(`DELETE FROM slot_timeoff WHERE site_id = ? AND source = 'calendar'`)
      .bind(siteId)
      .run();
  }

  /** The calendar stopped answering for good: nothing read from it keeps closing times. */
  async function clearAccountBusy(accountId: string) {
    await db
      .prepare(
        `DELETE FROM slot_timeoff WHERE source = 'calendar'
         AND site_id IN (SELECT id FROM sites WHERE account_id = ?)`,
      )
      .bind(accountId)
      .run();
  }

  /**
   * Bookings made before a service was switched on are noted as known, without sending them, so
   * a later move or cancellation is told as what it is.
   */
  async function seed(siteId: string, id: ConnectorId, before: number) {
    await db
      .prepare(
        `INSERT INTO connector_sent (site_id, connector, ref, state, attempts, at)
         SELECT site_id, ?2, 'booking:' || id, status || ':' || start_at || ':' || staff_id, 0, ?4
         FROM slot_bookings
         WHERE site_id = ?1 AND status = 'confirmed' AND created_at < ?3 AND end_at > ?4
         ON CONFLICT (site_id, connector, ref) DO UPDATE SET state = excluded.state, attempts = 0, tried = ''`,
      )
      .bind(siteId, id, before, rt.now())
      .run();
  }

  /** What has news for this connector: rows whose state differs from what was sent. */
  async function pending(
    siteId: string,
    id: ConnectorId,
    kind: 'booking' | 'quote' | 'message' | 'approval',
    since: number,
    limit = 10,
  ): Promise<PendingItem[]> {
    const now = rt.now();
    const join = (ref: string) =>
      `LEFT JOIN connector_sent c ON c.site_id = ?1 AND c.connector = ?2 AND c.ref = ${ref}`;
    // What failed before waits its turn; news about the same thing starts afresh.
    const due = (state: string) =>
      `(c.state IS NULL OR c.state != ${state}) AND (c.tried IS NULL OR c.tried != ${state}
         OR (c.attempts < ${MAX_ATTEMPTS} AND ${pause('?4')}))`;
    let sql: string;
    if (kind === 'booking') {
      const ref = `'booking:' || t.id`;
      const state = `t.status || ':' || t.start_at || ':' || t.staff_id`;
      // The calendar mirrors every visit still to come; messages and rows only tell news.
      const window = id === 'calendar' ? 't.end_at > ?4' : 't.updated_at >= ?3 AND ?4 > 0';
      sql = `SELECT ${ref} AS ref, ${state} AS state, c.state AS sent_state, t.service_name, t.staff_name,
               t.start_at, t.end_at, t.status, t.name, t.email, t.phone, t.note
             FROM slot_bookings t ${join(ref)}
             WHERE t.site_id = ?1 AND ${window} AND ?3 >= 0 AND ${due(state)}
               AND (t.status = 'confirmed' OR (t.status = 'cancelled'
                 AND (c.state LIKE 'confirmed:%' OR (?2 = 'calendar' AND c.state = ''))))
             ORDER BY t.updated_at LIMIT ?5`;
    } else if (kind === 'quote') {
      const ref = `'quote:' || t.id`;
      sql = `SELECT ${ref} AS ref, t.status AS state, c.state AS sent_state, t.number, t.status, t.job_name,
               t.size, t.unit, t.name, t.email, t.phone, t.description
             FROM quote_requests t ${join(ref)}
             WHERE t.site_id = ?1 AND t.updated_at >= ?3 AND ?4 > 0
               AND t.status IN ('new','accepted','declined') AND ${due('t.status')}
             ORDER BY t.updated_at LIMIT ?5`;
    } else if (kind === 'message') {
      const ref = `'message:' || t.id`;
      sql = `SELECT ${ref} AS ref, 'new' AS state, c.state AS sent_state, t.form, t.payload, t.created_at
             FROM form_submissions t ${join(ref)}
             WHERE t.site_id = ?1 AND t.created_at >= ?3 AND ?4 > 0 AND t.spam = 0 AND ${due(`'new'`)}
             ORDER BY t.created_at LIMIT ?5`;
    } else {
      const ref = `'approval:' || t.site_id`;
      const state = `'pending:' || t.created_at`;
      // One alert an hour, however often the agent asks again.
      sql = `SELECT ${ref} AS ref, ${state} AS state, c.state AS sent_state, t.message
             FROM publish_requests t ${join(ref)}
             WHERE t.site_id = ?1 AND t.created_at >= ?3 AND ?4 > 0 AND t.status = 'pending'
               AND (c.state IS NULL OR c.state = '' OR c.at <= ?4 - ${HOUR})
               AND ${due(state)} LIMIT ?5`;
    }
    const { results } = await db
      .prepare(sql)
      .bind(siteId, id, since, now, limit)
      .all<Record<string, unknown> & { ref: string; state: string; sent_state: string | null }>();
    return results.map(({ ref, state, sent_state, ...data }) => ({
      ref,
      state,
      sentState: sent_state,
      data,
    }));
  }

  /** Bookings that were in the calendar and have since been erased, with what was sent. */
  async function erased(siteId: string, limit = 20): Promise<{ ref: string; state: string }[]> {
    const { results } = await db
      .prepare(
        `SELECT c.ref, c.state FROM connector_sent c
         WHERE c.site_id = ?1 AND c.connector = 'calendar' AND c.ref LIKE 'booking:%'
           AND (c.tried = '' OR (c.attempts < ${MAX_ATTEMPTS} AND ${pause('?3')}))
           AND NOT EXISTS (SELECT 1 FROM slot_bookings b WHERE 'booking:' || b.id = c.ref)
         LIMIT ?2`,
      )
      .bind(siteId, limit, rt.now())
      .all<{ ref: string; state: string }>();
    return results;
  }

  async function sent(siteId: string, id: ConnectorId, ref: string, state: string) {
    await db
      .prepare(
        `INSERT INTO connector_sent (site_id, connector, ref, state, attempts, at) VALUES (?1,?2,?3,?4,0,?5)
         ON CONFLICT (site_id, connector, ref) DO UPDATE SET state = ?4, attempts = 0, at = ?5, tried = ''`,
      )
      .bind(siteId, id, ref, state, rt.now())
      .run();
  }

  /** A failed send keeps the old state, and counts against `tried`: the state it tried to tell. */
  async function failed(
    siteId: string,
    id: ConnectorId,
    ref: string,
    tried: string,
    weight: number,
  ) {
    await db
      .prepare(
        `INSERT INTO connector_sent (site_id, connector, ref, state, attempts, at, tried)
         VALUES (?1,?2,?3,'',?5,?4,?6)
         ON CONFLICT (site_id, connector, ref) DO UPDATE SET
           attempts = CASE WHEN tried = ?6 THEN attempts + ?5 ELSE ?5 END, at = ?4, tried = ?6`,
      )
      .bind(siteId, id, ref, rt.now(), weight, tried)
      .run();
  }

  async function forget(siteId: string, id: ConnectorId, ref: string) {
    await db
      .prepare(`DELETE FROM connector_sent WHERE site_id = ? AND connector = ? AND ref = ?`)
      .bind(siteId, id, ref)
      .run();
  }

  /** The other side lost what it was sent (a deleted calendar): send it all again. */
  async function reset(siteId: string, id: ConnectorId) {
    await db
      .prepare(`DELETE FROM connector_sent WHERE site_id = ? AND connector = ?`)
      .bind(siteId, id)
      .run();
  }

  /**
   * The account let a service go: what was read from it goes. The choices, and the record of what
   * was sent, stay, so that connecting again neither forgets them nor doubles anything.
   */
  async function disconnect(accountId: string, ids: ConnectorId[]) {
    const mine = `site_id IN (SELECT id FROM sites WHERE account_id = ?1)`;
    for (const id of ids) {
      await db
        .prepare(`UPDATE connector_settings SET synced_at = 0 WHERE connector = ?2 AND ${mine}`)
        .bind(accountId, id)
        .run();
      if (id === 'calendar') await clearAccountBusy(accountId);
    }
  }

  /** Takes the one turn to run, if nobody has it. Returns where the last run stopped. */
  async function claim(name: string, ms: number): Promise<{ cursor: string } | null> {
    const now = rt.now();
    return db
      .prepare(
        `INSERT INTO connector_runs (name, until) VALUES (?1, ?2)
         ON CONFLICT (name) DO UPDATE SET until = ?2 WHERE connector_runs.until <= ?3
         RETURNING cursor`,
      )
      .bind(name, now + ms, now)
      .first<{ cursor: string }>();
  }

  async function advance(name: string, cursor: string) {
    await db
      .prepare(`UPDATE connector_runs SET cursor = ? WHERE name = ?`)
      .bind(cursor, name)
      .run();
  }

  async function release(name: string) {
    await db.prepare(`UPDATE connector_runs SET until = 0 WHERE name = ?`).bind(name).run();
  }

  /** Accounts that connected one of these services. */
  async function accounts(extensionIds: string[]): Promise<string[]> {
    const marks = extensionIds.map(() => '?').join(',');
    const { results } = await db
      .prepare(
        `SELECT DISTINCT account_id FROM extension_connections WHERE extension_id IN (${marks})
         ORDER BY account_id`,
      )
      .bind(...extensionIds)
      .all<{ account_id: string }>();
    return results.map((r) => r.account_id);
  }

  // ---- Telegram: a one-time code ties a chat to the account that asked for it ----

  async function putLinkCode(accountId: string, codeHash: string, ttlMs: number) {
    await db.batch([
      db
        .prepare(`DELETE FROM connector_codes WHERE account_id = ? OR expires_at < ?`)
        .bind(accountId, rt.now()),
      db
        .prepare(`INSERT INTO connector_codes (code_hash, account_id, expires_at) VALUES (?,?,?)`)
        .bind(codeHash, accountId, rt.now() + ttlMs),
    ]);
  }

  async function takeLinkCode(codeHash: string): Promise<string | null> {
    const r = await db
      .prepare(
        `DELETE FROM connector_codes WHERE code_hash = ? AND expires_at > ? RETURNING account_id`,
      )
      .bind(codeHash, rt.now())
      .first<{ account_id: string }>();
    return r?.account_id ?? null;
  }

  return {
    get,
    save,
    mark,
    replaceBusy,
    pending,
    erased,
    sent,
    failed,
    forget,
    reset,
    seed,
    clearBusy,
    clearAccountBusy,
    claim,
    advance,
    release,
    disconnect,
    accounts,
    putLinkCode,
    takeLinkCode,
  };
}
export type Connectors = ReturnType<typeof createConnectors>;
