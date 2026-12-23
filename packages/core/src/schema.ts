import type { SqlDatabase } from './ports';

const DAY_MS = 86_400_000;

/**
 * Append-only list of migrations. Never edit an applied one: add a new entry.
 * Applied by `applyMigrations` (tracked in `schema_migrations`), so a fresh D1 database,
 * a test database and a local SQLite file all end up identical.
 */
export const MIGRATIONS: { id: number; name: string; statements: string[] }[] = [
  {
    id: 1,
    name: 'core',
    statements: [
      `CREATE TABLE sites (
        id TEXT PRIMARY KEY,
        account_id TEXT,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        brief TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'anonymous' CHECK (status IN ('anonymous','claimed','suspended')),
        live_commit_id TEXT,
        commit_seq INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        expires_at INTEGER
      )`,
      `CREATE INDEX sites_account ON sites (account_id)`,
      // One row per version. Rollbacks are commits too (kind = 'rollback'), so history stays linear.
      `CREATE TABLE commits (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites (id),
        seq INTEGER NOT NULL,
        parent_id TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('publish','rollback')),
        restored_from TEXT,
        author TEXT NOT NULL CHECK (author IN ('agent','user','system')),
        message TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (site_id, seq)
      )`,
      // The manifest of a commit: path -> blob. A snapshot of the whole site.
      `CREATE TABLE commit_files (
        commit_id TEXT NOT NULL REFERENCES commits (id),
        path TEXT NOT NULL,
        blob_hash TEXT NOT NULL,
        size INTEGER NOT NULL,
        PRIMARY KEY (commit_id, path)
      ) WITHOUT ROWID`,
      // Blobs are scoped per site on purpose: no cross-tenant dedup (hash-probing oracle).
      `CREATE TABLE blobs (
        site_id TEXT NOT NULL REFERENCES sites (id),
        hash TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (site_id, hash)
      ) WITHOUT ROWID`,
      // At most one open draft per site. Overlay model: only changed paths live in draft_files.
      `CREATE TABLE drafts (
        site_id TEXT PRIMARY KEY REFERENCES sites (id),
        base_commit_id TEXT,
        rev INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      )`,
      // blob_hash NULL = the path is deleted in the draft.
      `CREATE TABLE draft_files (
        site_id TEXT NOT NULL REFERENCES sites (id),
        path TEXT NOT NULL,
        blob_hash TEXT,
        size INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (site_id, path)
      ) WITHOUT ROWID`,
    ],
  },
  {
    id: 2,
    name: 'site_tokens',
    statements: [
      // Bearer secrets that authorise one site (anonymous publishing, per-client agent access).
      // Only the SHA-256 of the token is stored; the raw token is shown once.
      `CREATE TABLE site_tokens (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites (id),
        token_hash TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked_at INTEGER
      )`,
      `CREATE INDEX site_tokens_site ON site_tokens (site_id)`,
    ],
  },
  {
    id: 3,
    name: 'commit_verification',
    statements: [
      // Post-publish live check (spec 8.1): NULL = not checked yet, 'ok', or 'failed' after 3 tries.
      `ALTER TABLE commits ADD COLUMN verify_state TEXT CHECK (verify_state IN ('ok','failed'))`,
      `ALTER TABLE commits ADD COLUMN verify_attempts INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE commits ADD COLUMN verify_error TEXT`,
      `CREATE INDEX commits_unverified ON commits (created_at) WHERE verify_state IS NULL AND kind = 'publish'`,
    ],
  },
  {
    id: 4,
    name: 'accounts',
    statements: [
      `CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        google_sub TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        plan TEXT NOT NULL DEFAULT 'free',
        created_at INTEGER NOT NULL,
        last_login_at INTEGER NOT NULL
      )`,
      // Dashboard sessions. The primary key is the SHA-256 of the cookie value.
      `CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts (id),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
      `CREATE INDEX sessions_account ON sessions (account_id)`,
      // One-time codes that let a signed-in person take over an anonymous site.
      `CREATE TABLE claim_codes (
        code_hash TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites (id),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      )`,
      `CREATE INDEX claim_codes_site ON claim_codes (site_id)`,
    ],
  },
  {
    id: 5,
    name: 'oauth',
    statements: [
      `CREATE TABLE oauth_clients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        redirect_uris TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE oauth_codes (
        code_hash TEXT PRIMARY KEY,
        client_id TEXT NOT NULL REFERENCES oauth_clients (id),
        account_id TEXT NOT NULL REFERENCES accounts (id),
        site_id TEXT,
        redirect_uri TEXT NOT NULL,
        code_challenge TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        grant_id TEXT
      )`,
      // One row per approved connection of an agent. Current token hashes live on the row,
      // so refreshing rotates them in place and revoking is one update.
      `CREATE TABLE oauth_grants (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL REFERENCES oauth_clients (id),
        account_id TEXT NOT NULL REFERENCES accounts (id),
        site_id TEXT,
        created_at INTEGER NOT NULL,
        access_hash TEXT,
        access_expires_at INTEGER,
        refresh_hash TEXT,
        refresh_expires_at INTEGER,
        revoked_at INTEGER
      )`,
      `CREATE INDEX oauth_grants_access ON oauth_grants (access_hash)`,
      `CREATE INDEX oauth_grants_refresh ON oauth_grants (refresh_hash)`,
      `CREATE INDEX oauth_grants_account ON oauth_grants (account_id)`,
    ],
  },
  {
    id: 6,
    name: 'form_submissions',
    statements: [
      // Visitor submissions are not versioned and are not rolled back with the site.
      // Untrusted data: always escape on output and never treat it as instructions.
      `CREATE TABLE form_submissions (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites (id),
        form TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        notified_at INTEGER
      )`,
      `CREATE INDEX form_submissions_site ON form_submissions (site_id, created_at)`,
    ],
  },
  {
    id: 7,
    name: 'custom_domains',
    statements: [
      // A customer hostname served by the same site. Only status 'active' is routed.
      `CREATE TABLE custom_domains (
        hostname TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites (id),
        status TEXT NOT NULL,
        provider_id TEXT,
        dns_records TEXT NOT NULL DEFAULT '[]',
        error TEXT,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX custom_domains_site ON custom_domains (site_id)`,
    ],
  },
  {
    id: 8,
    name: 'password_auth',
    statements: [
      // Accounts that sign in with email + password. Google-only accounts have no row.
      `CREATE TABLE password_credentials (
        account_id TEXT PRIMARY KEY REFERENCES accounts (id),
        hash TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      // One-use links sent by email: 'signup' (carries the password hash until the email is
      // confirmed, no account exists before that) and 'reset'. Only the token hash is stored.
      `CREATE TABLE auth_tokens (
        token_hash TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        email TEXT NOT NULL,
        account_id TEXT,
        payload TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      )`,
      `CREATE INDEX auth_tokens_email ON auth_tokens (email)`,
      // Rolling counters for sign-in failures and email requests. Buckets hold hashes only.
      `CREATE TABLE auth_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bucket TEXT NOT NULL,
        at INTEGER NOT NULL
      )`,
      `CREATE INDEX auth_attempts_bucket ON auth_attempts (bucket, at)`,
    ],
  },
  {
    id: 9,
    name: 'admin',
    statements: [
      // Owner admin panel (docs/admin.md). Separate from customer sessions.
      `CREATE TABLE admin_sessions (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        ip_hash TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT ''
      )`,
      // Append-only from the panel. No raw IPs: a keyed hash is enough to spot patterns.
      `CREATE TABLE admin_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT '',
        ip_hash TEXT NOT NULL DEFAULT ''
      )`,
      `CREATE INDEX admin_audit_at ON admin_audit (at)`,
      // Throttle counters and one-time-use markers (TOTP codes).
      `CREATE TABLE admin_attempts (
        key TEXT NOT NULL,
        window INTEGER NOT NULL,
        count INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (key, window)
      ) WITHOUT ROWID`,
      `ALTER TABLE accounts ADD COLUMN blocked_at INTEGER`,
      `ALTER TABLE accounts ADD COLUMN blocked_reason TEXT`,
    ],
  },
  {
    id: 10,
    name: 'admin_operations',
    statements: [
      // One row per background job: when it last ran and how it is doing (admin panel, stage 3).
      `CREATE TABLE job_state (
        job TEXT PRIMARY KEY,
        last_run_at INTEGER NOT NULL,
        last_ok INTEGER NOT NULL,
        last_summary TEXT NOT NULL DEFAULT '',
        last_error TEXT,
        runs INTEGER NOT NULL DEFAULT 0,
        failures INTEGER NOT NULL DEFAULT 0,
        last_failure_at INTEGER
      )`,
      // Only failures and runs that did something: a cron that runs every minute must not
      // fill the database with "nothing to do".
      `CREATE TABLE job_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job TEXT NOT NULL,
        at INTEGER NOT NULL,
        ok INTEGER NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        error TEXT
      )`,
      `CREATE INDEX job_events_at ON job_events (at)`,
      // Site Doctor usage. Public domain names only: no client address, no user agent.
      `CREATE TABLE doctor_scans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        outcome TEXT NOT NULL,
        domain TEXT,
        grade TEXT,
        score INTEGER
      )`,
      `CREATE INDEX doctor_scans_at ON doctor_scans (at)`,
      // Agent tool calls, counted per day and tool.
      `CREATE TABLE mcp_usage (
        day TEXT NOT NULL,
        tool TEXT NOT NULL,
        calls INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, tool)
      ) WITHOUT ROWID`,
    ],
  },
  {
    id: 11,
    name: 'extension_connections',
    statements: [
      // Dashboard extensions (Vane, Gladnod, ...): one connection per account and extension.
      // `secret_sealed` is opaque to the core: the web app encrypts the key before it gets here.
      `CREATE TABLE extension_connections (
        account_id TEXT NOT NULL,
        extension_id TEXT NOT NULL,
        secret_sealed TEXT NOT NULL,
        meta TEXT NOT NULL DEFAULT '{}',
        connected_at INTEGER NOT NULL,
        last_used_at INTEGER,
        PRIMARY KEY (account_id, extension_id)
      ) WITHOUT ROWID`,
    ],
  },
  {
    id: 12,
    name: 'site_head_scripts',
    statements: [
      // Scripts an extension (cookie banner, ...) has the platform load first in the head of a site's pages.
      `CREATE TABLE site_head_scripts (
        site_id TEXT NOT NULL,
        extension_id TEXT NOT NULL,
        src TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (site_id, extension_id)
      ) WITHOUT ROWID`,
    ],
  },
  {
    id: 13,
    name: 'moderation',
    statements: [
      // Reports from the public (docs/moderation.md). No foreign key: a report outlives its site.
      `CREATE TABLE abuse_reports (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        site_slug TEXT NOT NULL,
        category TEXT NOT NULL,
        details TEXT NOT NULL,
        reporter_email TEXT,
        page_url TEXT,
        ip_hash TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
        resolved_at INTEGER
      )`,
      `CREATE INDEX abuse_reports_status ON abuse_reports (status, created_at)`,
      `CREATE INDEX abuse_reports_site ON abuse_reports (site_id)`,
      // Automatic review queue: at most one entry per site, about its live version.
      `CREATE TABLE abuse_flags (
        site_id TEXT PRIMARY KEY,
        commit_id TEXT NOT NULL,
        score INTEGER NOT NULL,
        signals TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','cleared','actioned')),
        reviewed_at INTEGER
      )`,
      `ALTER TABLE commits ADD COLUMN abuse_scanned_at INTEGER`,
      `CREATE INDEX commits_abuse_unscanned ON commits (created_at) WHERE abuse_scanned_at IS NULL`,
      `ALTER TABLE sites ADD COLUMN suspended_reason TEXT`,
      `ALTER TABLE sites ADD COLUMN suspended_at INTEGER`,
    ],
  },
  {
    id: 14,
    name: 'publish_approval',
    statements: [
      // 'ask' (default): on a claimed site an agent cannot change live without the owner's OK.
      `ALTER TABLE sites ADD COLUMN publish_mode TEXT NOT NULL DEFAULT 'ask' CHECK (publish_mode IN ('ask','auto'))`,
      // Capability behind the temporary preview address. It lives and dies with the draft.
      `ALTER TABLE drafts ADD COLUMN preview_token TEXT`,
      `CREATE UNIQUE INDEX drafts_preview ON drafts (preview_token)`,
      // The latest request of an agent to publish, one per site, with the owner's answer.
      `CREATE TABLE publish_requests (
        site_id TEXT PRIMARY KEY REFERENCES sites (id),
        message TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','rejected','published')),
        note TEXT NOT NULL DEFAULT '',
        commit_seq INTEGER,
        created_at INTEGER NOT NULL,
        decided_at INTEGER,
        notified_at INTEGER
      )`,
    ],
  },
  {
    id: 16,
    name: 'beta_usage',
    statements: [
      `CREATE TABLE usage_monthly (
        account_id TEXT NOT NULL,
        month TEXT NOT NULL,
        forms INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (account_id, month)
      ) WITHOUT ROWID`,
      `CREATE TABLE pro_interest (
        account_id TEXT PRIMARY KEY,
        wishes TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    ],
  },
  {
    // Custom domains need a TXT proof. The key becomes (hostname, site): several sites may claim
    // a name, only one can be verified.
    id: 17,
    name: 'domain_verification',
    statements: [
      `CREATE TABLE custom_domains_v2 (
        hostname TEXT NOT NULL,
        site_id TEXT NOT NULL REFERENCES sites (id),
        status TEXT NOT NULL CHECK (status IN ('pending','active','failed')),
        provider_id TEXT,
        dns_records TEXT NOT NULL DEFAULT '[]',
        error TEXT,
        created_at INTEGER NOT NULL,
        verify_token TEXT NOT NULL DEFAULT (lower(hex(randomblob(10)))),
        verified_at INTEGER,
        checked_at INTEGER NOT NULL DEFAULT 0,
        missing_since INTEGER,
        PRIMARY KEY (hostname, site_id)
      ) WITHOUT ROWID`,
      `CREATE TABLE domain_releases (provider_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL) WITHOUT ROWID`,
      // Rows from before have no proof: they stop being served and get 72 hours to add it.
      `INSERT INTO domain_releases (provider_id, created_at)
       SELECT provider_id, strftime('%s','now') * 1000 FROM custom_domains WHERE provider_id IS NOT NULL`,
      `INSERT INTO custom_domains_v2 (hostname, site_id, status, dns_records, created_at, verify_token)
       SELECT hostname, site_id, 'pending', '[]', strftime('%s','now') * 1000, lower(hex(randomblob(10)))
       FROM custom_domains`,
      `DROP TABLE custom_domains`,
      `ALTER TABLE custom_domains_v2 RENAME TO custom_domains`,
      `CREATE INDEX custom_domains_site ON custom_domains (site_id)`,
      `CREATE UNIQUE INDEX custom_domains_verified ON custom_domains (hostname) WHERE verified_at IS NOT NULL`,
    ],
  },
  {
    // Ids are what applyMigrations tracks; the gaps belong to branches that were open at once.
    id: 19,
    name: 'form_spam_and_notifications',
    statements: [
      `ALTER TABLE form_submissions ADD COLUMN spam INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE form_submissions ADD COLUMN spam_reason TEXT`,
      // Set by the owner only: a webhook chosen by an agent could copy visitors' messages away.
      `CREATE TABLE form_settings (
        site_id TEXT PRIMARY KEY,
        notify_email INTEGER NOT NULL DEFAULT 1,
        webhook_url TEXT,
        blocked_words TEXT NOT NULL DEFAULT ''
      ) WITHOUT ROWID`,
    ],
  },
  {
    id: 20,
    name: 'analytics',
    statements: [
      // Cookieless visitor statistics (analytics.ts). kind: 'view' | 'ai' | 'lead'.
      `CREATE TABLE analytics_daily (
        site_id TEXT NOT NULL,
        day TEXT NOT NULL,
        kind TEXT NOT NULL,
        path TEXT NOT NULL,
        source TEXT NOT NULL,
        device TEXT NOT NULL,
        country TEXT NOT NULL,
        views INTEGER NOT NULL,
        visitors INTEGER NOT NULL,
        PRIMARY KEY (site_id, day, kind, path, source, device, country)
      ) WITHOUT ROWID`,
      // Today's visitors, as salted hashes. Salt and hashes are deleted the next day.
      `CREATE TABLE analytics_seen (
        site_id TEXT NOT NULL,
        day TEXT NOT NULL,
        hash TEXT NOT NULL,
        PRIMARY KEY (site_id, day, hash)
      ) WITHOUT ROWID`,
      `CREATE TABLE analytics_salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL) WITHOUT ROWID`,
      // Messages already received count as leads from the day they arrived.
      `INSERT INTO analytics_daily
        SELECT site_id, strftime('%Y-%m-%d', created_at / 1000, 'unixepoch'), 'lead', form, '', '', '', COUNT(*), 0
        FROM form_submissions GROUP BY 1, 2, 4`,
    ],
  },
  {
    // 17 is taken by the custom domains work.
    id: 18,
    name: 'social_announcements',
    statements: [
      // Set by the owner only: an agent that could switch this on would post in the owner's name.
      `CREATE TABLE social_settings (
        site_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        channel_ids TEXT NOT NULL DEFAULT '[]',
        delay_minutes INTEGER NOT NULL DEFAULT 10
      ) WITHOUT ROWID`,
      `CREATE TABLE social_announcements (
        site_id TEXT NOT NULL,
        collection TEXT NOT NULL,
        item_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        scheduled_at INTEGER,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (site_id, collection, item_id)
      ) WITHOUT ROWID`,
    ],
  },
  {
    id: 21,
    name: 'site_token_expiry',
    // Upload keys handed to agents work for an hour; NULL = no expiry, as before.
    statements: [`ALTER TABLE site_tokens ADD COLUMN expires_at INTEGER`],
  },
  {
    id: 22,
    name: 'cloud_builds',
    statements: [
      // Jobs outlive their site's deletion on purpose: they are what the monthly limits count.
      `CREATE TABLE build_jobs (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        site_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued','running','done','awaiting_approval','failed')),
        author TEXT NOT NULL,
        message TEXT NOT NULL,
        subdir TEXT NOT NULL DEFAULT '',
        strip_scripts INTEGER NOT NULL DEFAULT 0,
        log TEXT NOT NULL DEFAULT '',
        error TEXT,
        version INTEGER,
        created_at INTEGER NOT NULL,
        started_at INTEGER,
        finished_at INTEGER
      )`,
      `CREATE INDEX build_jobs_site ON build_jobs (site_id, created_at)`,
      `CREATE INDEX build_jobs_account ON build_jobs (account_id, created_at)`,
      `CREATE TABLE build_worker (id INTEGER PRIMARY KEY, seen_at INTEGER NOT NULL)`,
    ],
  },
  {
    // 23 is left to a branch that was open at the same time.
    id: 24,
    name: 'transplant',
    statements: [
      // Who has proven control of which host (transplant/verify.ts).
      `CREATE TABLE transplant_proofs (
        account_id TEXT NOT NULL,
        host TEXT NOT NULL,
        token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (account_id, host)
      ) WITHOUT ROWID`,
      // Rows outlive their site: they are what the monthly limits count.
      `CREATE TABLE transplant_jobs (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        site_id TEXT NOT NULL,
        start_url TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('rendering','assets','building','done','failed','cancelled')),
        data TEXT NOT NULL,
        lease_until INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX transplant_jobs_account ON transplant_jobs (account_id, created_at)`,
    ],
  },
  {
    // 23 is left to work that was open at the same time.
    id: 25,
    name: 'slot_booking',
    statements: [
      // enabled is the owner's switch: an agent can prepare the settings but not turn booking on.
      `CREATE TABLE slot_sites (
        site_id TEXT PRIMARY KEY,
        config TEXT NOT NULL,
        proposed TEXT,
        enabled INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
      `CREATE TABLE slot_timeoff (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        staff_id TEXT NOT NULL,
        start_at INTEGER NOT NULL,
        end_at INTEGER NOT NULL,
        note TEXT NOT NULL
      )`,
      `CREATE INDEX slot_timeoff_site ON slot_timeoff (site_id, end_at)`,
      `CREATE TABLE slot_bookings (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        staff_id TEXT NOT NULL,
        staff_name TEXT NOT NULL,
        service_id TEXT NOT NULL,
        service_name TEXT NOT NULL,
        start_at INTEGER NOT NULL,
        end_at INTEGER NOT NULL,
        busy_end INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','confirmed','cancelled')),
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL,
        note TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        remind_token_hash TEXT,
        hold_until INTEGER NOT NULL,
        reminded_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX slot_bookings_time ON slot_bookings (site_id, start_at)`,
      `CREATE INDEX slot_bookings_email ON slot_bookings (site_id, email)`,
      `CREATE INDEX slot_bookings_end ON slot_bookings (end_at)`,
      `CREATE INDEX slot_bookings_holds ON slot_bookings (hold_until) WHERE status = 'pending'`,
      `CREATE INDEX slot_bookings_token ON slot_bookings (token_hash)`,
      `CREATE INDEX slot_bookings_remind_token ON slot_bookings (remind_token_hash)`,
      `CREATE INDEX slot_bookings_due ON slot_bookings (start_at) WHERE status = 'confirmed' AND reminded_at IS NULL`,
      `CREATE TABLE slot_counters (
        key TEXT NOT NULL,
        window_start INTEGER NOT NULL,
        n INTEGER NOT NULL,
        PRIMARY KEY (key, window_start)
      ) WITHOUT ROWID`,
      // The cleanup runs every minute: without these it would read both tables whole.
      `CREATE INDEX slot_counters_window ON slot_counters (window_start)`,
      `CREATE INDEX slot_timeoff_end ON slot_timeoff (end_at)`,
    ],
  },
  {
    id: 26,
    name: 'upload_limits',
    statements: [
      `CREATE TABLE platform_limits (
        key TEXT PRIMARY KEY,
        value INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE usage_daily (
        owner TEXT NOT NULL,
        day TEXT NOT NULL,
        bytes INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner, day)
      ) WITHOUT ROWID`,
    ],
  },
  {
    // Pre-orders and capacity: only additions, so bookings made before stay as they are.
    id: 27,
    name: 'slot_orders',
    statements: [
      `ALTER TABLE slot_bookings ADD COLUMN units INTEGER NOT NULL DEFAULT 1`,
      `ALTER TABLE slot_bookings ADD COLUMN items TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE slot_bookings ADD COLUMN total INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE slot_bookings ADD COLUMN currency TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE slot_bookings ADD COLUMN lang TEXT NOT NULL DEFAULT ''`,
      // The monthly limit is counted on every booking.
      `CREATE INDEX slot_bookings_made ON slot_bookings (site_id, created_at)`,
    ],
  },
  {
    // Canon: business facts and the owner's rules, one document per site.
    id: 28,
    name: 'canon',
    statements: [
      `CREATE TABLE canon_sites (
        site_id TEXT PRIMARY KEY,
        doc TEXT NOT NULL,
        proposed TEXT,
        rev INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        next_end INTEGER,
        told_until INTEGER NOT NULL DEFAULT 0
      ) WITHOUT ROWID`,
      `CREATE INDEX canon_sites_ending ON canon_sites (next_end) WHERE next_end IS NOT NULL`,
      `CREATE TABLE canon_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        site_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        actor TEXT NOT NULL CHECK (actor IN ('owner','agent')),
        kind TEXT NOT NULL CHECK (kind IN ('fact','rule')),
        item_id TEXT NOT NULL,
        before TEXT,
        after TEXT
      )`,
      `CREATE INDEX canon_history_site ON canon_history (site_id, id)`,
    ],
  },
  {
    // Quote: price estimates, requests from visitors and the quotes sent back.
    id: 29,
    name: 'quote',
    statements: [
      `CREATE TABLE quote_sites (
        site_id TEXT PRIMARY KEY,
        config TEXT NOT NULL,
        proposed TEXT,
        pay_to TEXT,
        enabled INTEGER NOT NULL DEFAULT 0,
        seq INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
      `CREATE TABLE quote_requests (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        number INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','new','sent','accepted','declined','done')),
        job_name TEXT NOT NULL,
        size REAL NOT NULL,
        unit TEXT NOT NULL,
        options TEXT NOT NULL,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL,
        description TEXT NOT NULL,
        lang TEXT NOT NULL,
        currency TEXT NOT NULL,
        low INTEGER,
        high INTEGER,
        draft TEXT NOT NULL,
        sent TEXT,
        revision INTEGER NOT NULL DEFAULT 0,
        paid TEXT NOT NULL DEFAULT '{}',
        messages TEXT NOT NULL DEFAULT '[]',
        opened_at INTEGER,
        answered_at INTEGER,
        reminded_at INTEGER,
        review TEXT,
        upload_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE UNIQUE INDEX quote_requests_number ON quote_requests (site_id, number)`,
      `CREATE INDEX quote_requests_made ON quote_requests (site_id, created_at)`,
      `CREATE INDEX quote_requests_state ON quote_requests (status, updated_at)`,
      `CREATE TABLE quote_links (
        hash TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        site_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
      `CREATE INDEX quote_links_request ON quote_links (request_id)`,
      `CREATE TABLE quote_photos (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX quote_photos_request ON quote_photos (request_id)`,
      `CREATE INDEX quote_photos_site ON quote_photos (site_id)`,
    ],
  },
  {
    // Circle: the closed part of a site. One settings document per site, and the people.
    id: 31,
    name: 'circle',
    statements: [
      `CREATE TABLE circle_sites (
        site_id TEXT PRIMARY KEY,
        config TEXT NOT NULL,
        proposed TEXT,
        updated_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
      `CREATE TABLE circle_members (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        groups TEXT NOT NULL,
        until INTEGER,
        created_at INTEGER NOT NULL,
        confirmed_at INTEGER,
        last_seen_at INTEGER,
        news INTEGER NOT NULL DEFAULT 1,
        news_hash TEXT,
        UNIQUE (site_id, email)
      )`,
      `CREATE INDEX circle_members_news ON circle_members (news_hash)`,
      `CREATE TABLE circle_tokens (
        hash TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('enter','request','owner','ticket')),
        email TEXT NOT NULL,
        data TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
      `CREATE INDEX circle_tokens_expires ON circle_tokens (expires_at)`,
      `CREATE INDEX circle_tokens_email ON circle_tokens (site_id, email)`,
      `CREATE TABLE circle_sessions (
        hash TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        member_id TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
      `CREATE INDEX circle_sessions_member ON circle_sessions (site_id, member_id)`,
      `CREATE INDEX circle_sessions_expires ON circle_sessions (expires_at)`,
      `CREATE TABLE circle_requests (
        site_id TEXT NOT NULL,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        note TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (site_id, email)
      ) WITHOUT ROWID`,
      `CREATE INDEX circle_requests_age ON circle_requests (created_at)`,
    ],
  },
  {
    // Circle: files meant for one person. They are not files of the site.
    id: 32,
    name: 'circle_files',
    statements: [
      `CREATE TABLE circle_files (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX circle_files_member ON circle_files (site_id, member_id)`,
    ],
  },
  {
    id: 33,
    name: 'rescan live sites with the stricter abuse checks',
    statements: [
      `UPDATE commits SET abuse_scanned_at = NULL
       WHERE id IN (SELECT live_commit_id FROM sites WHERE live_commit_id IS NOT NULL)`,
    ],
  },
  {
    // 29-32 are taken by open branches.
    id: 34,
    name: 'foundation',
    statements: [
      // Background jobs run every minute: none of them may read a whole table.
      `CREATE INDEX commit_files_blob ON commit_files (blob_hash)`,
      `CREATE INDEX commits_abuse_pending ON commits (created_at)
         WHERE abuse_scanned_at IS NULL OR abuse_scanned_at BETWEEN -4 AND -1`,
      `DROP INDEX commits_abuse_unscanned`,
      `CREATE INDEX sites_unclaimed_expiry ON sites (expires_at)
         WHERE status = 'anonymous' AND expires_at IS NOT NULL`,
      `CREATE INDEX accounts_email ON accounts (email)`,
      `CREATE INDEX analytics_daily_day ON analytics_daily (day)`,
      `CREATE TABLE job_cursors (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID`,
      // What the backup bucket holds (backup.ts).
      `CREATE TABLE backup_blobs (
        site_id TEXT NOT NULL,
        hash TEXT NOT NULL,
        copied_at INTEGER NOT NULL,
        gone_at INTEGER,
        PRIMARY KEY (site_id, hash)
      ) WITHOUT ROWID`,
      `CREATE INDEX blobs_created ON blobs (created_at, site_id, hash)`,
    ],
  },
  {
    // Signup and activation funnel (funnel.ts). 29-34 are left to branches open at the same time.
    // One row per site ever made: it outlives the site (unclaimed sites are deleted after 48 hours)
    // and holds no names, addresses or content. Triggers fill it, so no code path can be forgotten.
    id: 35,
    name: 'funnel',
    statements: [
      `CREATE TABLE funnel_sites (
        site_id TEXT PRIMARY KEY,
        account_id TEXT,
        no_account INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        published_at INTEGER,
        claimed_at INTEGER,
        week2_at INTEGER
      ) WITHOUT ROWID`,
      `CREATE INDEX funnel_sites_created ON funnel_sites (created_at)`,
      `CREATE INDEX funnel_sites_account ON funnel_sites (account_id)`,
      // Sites that still exist. Those already deleted cannot be counted.
      `INSERT INTO funnel_sites
        SELECT s.id, s.account_id,
          s.account_id IS NULL OR EXISTS (SELECT 1 FROM claim_codes c WHERE c.site_id = s.id AND c.used_at IS NOT NULL),
          s.created_at,
          (SELECT MIN(created_at) FROM commits WHERE site_id = s.id AND kind = 'publish'),
          (SELECT MIN(used_at) FROM claim_codes WHERE site_id = s.id),
          (SELECT MIN(created_at) FROM commits WHERE site_id = s.id AND author != 'system'
             AND created_at >= s.created_at + ${7 * DAY_MS} AND created_at < s.created_at + ${14 * DAY_MS})
        FROM sites s`,
      `CREATE TRIGGER funnel_site_made AFTER INSERT ON sites BEGIN
        INSERT OR IGNORE INTO funnel_sites (site_id, account_id, no_account, created_at)
        VALUES (NEW.id, NEW.account_id, NEW.account_id IS NULL, NEW.created_at);
      END`,
      // A claim link used: the only way a site gets an owner after it was made.
      `CREATE TRIGGER funnel_site_claimed AFTER UPDATE OF used_at ON claim_codes
      WHEN NEW.used_at IS NOT NULL BEGIN
        UPDATE funnel_sites SET claimed_at = COALESCE(claimed_at, NEW.used_at),
          account_id = (SELECT account_id FROM sites WHERE id = NEW.site_id)
        WHERE site_id = NEW.site_id;
      END`,
      `CREATE TRIGGER funnel_site_published AFTER INSERT ON commits
      WHEN NEW.kind = 'publish' BEGIN
        UPDATE funnel_sites SET published_at = NEW.created_at
        WHERE site_id = NEW.site_id AND published_at IS NULL;
      END`,
      // "Came back in the second week": an edit of the site in days 8 to 14 of its life.
      ...[
        ['commit', 'INSERT ON commits', 'created_at', "NEW.author != 'system'"],
        ['draft', 'INSERT ON drafts', 'updated_at', '1'],
        ['draft_edit', 'UPDATE OF rev ON drafts', 'updated_at', '1'],
        ['fact', 'INSERT ON canon_history', 'at', '1'],
      ].map(
        ([name, on, at, when]) => `CREATE TRIGGER funnel_week2_${name} AFTER ${on}
      WHEN ${when} BEGIN
        UPDATE funnel_sites SET week2_at = NEW.${at}
        WHERE site_id = NEW.site_id AND week2_at IS NULL
          AND NEW.${at} >= created_at + ${7 * DAY_MS} AND NEW.${at} < created_at + ${14 * DAY_MS};
      END`,
      ),
      // Account erasure leaves only an anonymous count behind.
      `CREATE TRIGGER funnel_account_erased AFTER DELETE ON accounts BEGIN
        UPDATE funnel_sites SET account_id = NULL WHERE account_id = OLD.id;
      END`,
    ],
  },
  {
    // Which lighter file a heavy photo became (shrink.ts).
    id: 36,
    name: 'picture_copies',
    statements: [
      `CREATE TABLE picture_copies (
        site_id TEXT NOT NULL,
        source_hash TEXT NOT NULL,
        stored_hash TEXT NOT NULL,
        PRIMARY KEY (site_id, source_hash)
      ) WITHOUT ROWID`,
    ],
  },
  {
    // The "Made with Eolian" line under claimed sites (badge.ts). 36 is left to an open branch.
    id: 37,
    name: 'site_badge',
    statements: [`ALTER TABLE sites ADD COLUMN badge INTEGER NOT NULL DEFAULT 1`],
  },
  {
    // Sites hosted elsewhere that use Eolian's booking, quotes and forms (external.ts).
    id: 38,
    name: 'external_sites',
    statements: [
      `ALTER TABLE sites ADD COLUMN external_url TEXT`,
      `ALTER TABLE sites ADD COLUMN external_seen_at INTEGER`,
    ],
  },
  {
    // Google Calendar, Sheets and Telegram (connectors.ts).
    id: 39,
    name: 'connectors',
    statements: [
      // 'calendar' marks busy times read from the owner's calendar.
      `ALTER TABLE slot_timeoff ADD COLUMN source TEXT NOT NULL DEFAULT ''`,
      `CREATE TABLE connector_settings (
        site_id TEXT NOT NULL,
        connector TEXT NOT NULL,
        config TEXT NOT NULL,
        since INTEGER NOT NULL,
        external_id TEXT NOT NULL DEFAULT '',
        synced_at INTEGER NOT NULL DEFAULT 0,
        seeded INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (site_id, connector)
      ) WITHOUT ROWID`,
      `CREATE TABLE connector_sent (
        site_id TEXT NOT NULL,
        connector TEXT NOT NULL,
        ref TEXT NOT NULL,
        state TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        at INTEGER NOT NULL,
        tried TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (site_id, connector, ref)
      ) WITHOUT ROWID`,
      // One run at a time, and where the next one starts.
      `CREATE TABLE connector_runs (
        name TEXT PRIMARY KEY,
        until INTEGER NOT NULL,
        cursor TEXT NOT NULL DEFAULT ''
      ) WITHOUT ROWID`,
      `CREATE TABLE connector_codes (
        code_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
    ],
  },
];

export async function applyMigrations(db: SqlDatabase): Promise<number[]> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)`,
    )
    .run();
  const done = new Set(
    (await db.prepare(`SELECT id FROM schema_migrations`).all<{ id: number }>()).results.map(
      (r) => r.id,
    ),
  );
  const applied: number[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await db.batch([
      ...m.statements.map((s) => db.prepare(s)),
      db
        .prepare(`INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)`)
        .bind(m.id, m.name, Date.now()),
    ]);
    applied.push(m.id);
  }
  return applied;
}
