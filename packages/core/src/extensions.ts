import { CoreError } from './errors';
import type { Runtime, SqlDatabase } from './ports';

/** What the dashboard may show about a connection. The key itself is never part of it. */
export interface ExtensionConnectionInfo {
  extensionId: string;
  meta: Record<string, unknown>;
  connectedAt: number;
  lastUsedAt: number | null;
}

interface Row {
  extension_id: string;
  secret_sealed: string;
  meta: string;
  connected_at: number;
  last_used_at: number | null;
}

const EXT_ID = /^[a-z][a-z0-9-]{1,30}$/;
const MAX_SEALED = 8_192;
const MAX_META = 4_096;

function parseMeta(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const info = (r: Row): ExtensionConnectionInfo => ({
  extensionId: r.extension_id,
  meta: parseMeta(r.meta),
  connectedAt: r.connected_at,
  lastUsedAt: r.last_used_at,
});

/**
 * Storage for extension connections. The core never sees a plain key: the web app seals
 * (encrypts) it first, so a leaked database dump alone does not expose third-party keys.
 */
export function createExtensions(db: SqlDatabase, rt: Runtime) {
  async function setExtensionConnection(
    accountId: string,
    extensionId: string,
    input: { sealed: string; meta?: Record<string, unknown> },
  ): Promise<void> {
    if (!EXT_ID.test(extensionId)) throw new CoreError('invalid', 'Unknown extension id.');
    if (!input.sealed || input.sealed.length > MAX_SEALED) {
      throw new CoreError('invalid', 'The connection secret is empty or too large.');
    }
    const meta = JSON.stringify(input.meta ?? {});
    if (meta.length > MAX_META) throw new CoreError('invalid', 'Connection details are too large.');
    await db
      .prepare(
        `INSERT INTO extension_connections (account_id, extension_id, secret_sealed, meta, connected_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (account_id, extension_id)
         DO UPDATE SET secret_sealed = ?3, meta = ?4, connected_at = ?5, last_used_at = NULL`,
      )
      .bind(accountId, extensionId, input.sealed, meta, rt.now())
      .run();
  }

  async function listExtensionConnections(accountId: string): Promise<ExtensionConnectionInfo[]> {
    const { results } = await db
      .prepare(
        `SELECT extension_id, secret_sealed, meta, connected_at, last_used_at
         FROM extension_connections WHERE account_id = ?1 ORDER BY connected_at`,
      )
      .bind(accountId)
      .all<Row>();
    return results.map(info);
  }

  /** The sealed secret plus details; stamps `last_used_at`. Null when not connected. */
  async function getExtensionConnection(
    accountId: string,
    extensionId: string,
  ): Promise<(ExtensionConnectionInfo & { sealed: string }) | null> {
    const row = await db
      .prepare(
        `SELECT extension_id, secret_sealed, meta, connected_at, last_used_at
         FROM extension_connections WHERE account_id = ?1 AND extension_id = ?2`,
      )
      .bind(accountId, extensionId)
      .first<Row>();
    if (!row) return null;
    await db
      .prepare(
        `UPDATE extension_connections SET last_used_at = ?3 WHERE account_id = ?1 AND extension_id = ?2`,
      )
      .bind(accountId, extensionId, rt.now())
      .run();
    return { ...info(row), sealed: row.secret_sealed };
  }

  async function removeExtensionConnection(
    accountId: string,
    extensionId: string,
  ): Promise<boolean> {
    const r = await db
      .prepare(`DELETE FROM extension_connections WHERE account_id = ?1 AND extension_id = ?2`)
      .bind(accountId, extensionId)
      .run();
    return (r.meta?.changes ?? 0) > 0;
  }

  return {
    setExtensionConnection,
    listExtensionConnections,
    getExtensionConnection,
    removeExtensionConnection,
  };
}
