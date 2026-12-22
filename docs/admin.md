# Owner admin panel

The admin panel is for the owner of the service only. It is separate from the customer
`/dashboard`: its own login, its own session, its own secrets. Customers' accounts can never
open it, and with no secrets configured it does not exist (every `/admin` path answers a plain 404).

## Principles

1. **Off by default.** Enabled only when every required secret is set. Disabled and "wrong path"
   look identical (404).
2. **Own credentials, not user accounts.** Username and password hash are Worker secrets. No
   admin rows in the accounts table, so a bug in customer sign-in cannot grant admin.
3. **Layered login.** Same-origin check, attempt throttle (per IP and global), Cloudflare
   Turnstile, username + PBKDF2 password (always computed, so timing does not reveal the
   username), optional TOTP with replay protection. One generic error message.
4. **Server-side sessions.** Random token in an `HttpOnly; Secure; SameSite=Strict` `__Host-`
   cookie; only its SHA-256 is stored (D1), with an idle and an absolute timeout. Sign-out and
   "revoke all sessions" delete rows.
5. **CSRF.** Every state change is a POST with a token derived (HMAC) from the session, plus the
   same-origin check.
6. **Everything is audited.** Each admin write (and each login, failed or not) lands in
   `admin_audit` with the actor, action, target and a hashed IP. The log is append-only from
   the panel and is shown in the UI.
7. **Not indexed.** `noindex` meta, `X-Robots-Tag`, `no-store`, strict CSP. The path is deliberately NOT in
   `robots.txt` (that would advertise it); with the panel off it is a normal 404.

## Secrets

| Name                                          | Required | Purpose                                                 |
| --------------------------------------------- | -------- | ------------------------------------------------------- |
| `ADMIN_USERNAME`                              | yes      | login name                                              |
| `ADMIN_PASSWORD_HASH`                         | yes      | `pbkdf2$...` string from `node scripts/admin-setup.mjs` |
| `ADMIN_SESSION_SECRET`                        | yes      | 32+ random chars: CSRF and IP-hash key                  |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | yes      | bot protection on the login form                        |
| `ADMIN_TOTP_SECRET`                           | no       | base32 secret; when set, a 6-digit code is required     |
| `GSC_SERVICE_ACCOUNT_JSON`, `GSC_SITE_URL`    | no       | Search Console (service account, read only)             |
| `CF_ANALYTICS_TOKEN`, `CF_ANALYTICS_ZONE_ID`  | no       | Cloudflare GraphQL analytics for the zone               |

## Stages (one PR each)

1. **Foundation** (done): login, sessions, throttling, TOTP, audit log, layout, overview with counts,
   core migration 9 (`admin_sessions`, `admin_audit`, `admin_attempts`, account block flag).
2. **Users, sites, moderation** (done): search and detail views, tokens and MCP grants, rollback,
   suspend or block (enforced in the customer auth path), forms inbox, custom domains.
3. **Operations** (done): waitlist (subscribers, send status, flush), cron job runs and errors,
   Site Doctor scan log, agent (MCP) call counters, system health. Core migration 10
   (`job_state`, `job_events`, `doctor_scans`, `mcp_usage`). The `eolian-serve` cron records each
   job; quiet runs only update a heartbeat. Doctor logs public domain names only (no IP).
4. **Metrics and integrations** (done): usage over time, Google Search Console, Cloudflare analytics,
   each with setup instructions shown in the panel until configured.

Setup steps for the owner are in `docs/SETUP.md` (section "Admin panel").

## Layout

- `packages/core/src/admin.ts`: storage-level operations (sessions, audit, attempts, stats). Tested
  against SQLite like the rest of core.
- `apps/web/src/lib/admin/`: config, crypto (PBKDF2, HMAC, TOTP), Turnstile, login flow,
  request guard. Free of Astro so it is tested with plain `Request`s.
- `apps/web/src/middleware.ts`: guards `/admin/*`, sets security headers.
- `apps/web/src/pages/admin/*`: UI.

## Funnel (/admin/funnel)

Visit, sign-up page, account, site, publish, claim and a second-week edit. `packages/core/src/funnel.ts`
reads it; visits come from `POST /api/visit` (cookieless, stored like site analytics under the ids
`_eolian` and `_eolian_signup`), site steps from the `funnel_sites` table that database triggers fill,
so a new way of making or publishing a site is counted without extra code.
