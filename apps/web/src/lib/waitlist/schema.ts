/**
 * D1 schema. `migrations/0001_waitlist.sql` is the same SQL (a test keeps them in sync).
 * The Worker also runs it with IF NOT EXISTS on first use, so a freshly auto-provisioned
 * database works without a manual migration step.
 *
 * Data kept per subscriber is deliberately minimal: email, state, where the signup came
 * from, and the timestamps that prove consent. No IP address, no user agent.
 */
export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'unsubscribed')),
  source TEXT NOT NULL DEFAULT 'web',
  unsubscribe_token TEXT NOT NULL UNIQUE,
  confirm_token_hash TEXT,
  confirm_sent_at INTEGER,
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  unsubscribed_at INTEGER
)`,
  `CREATE INDEX IF NOT EXISTS subscribers_confirm_token ON subscribers (confirm_token_hash)`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL,
  window INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, window)
)`,
];
