# CMS: bindings and operation (stage 2.1)

`apps/web/cloudflare.config.ts` declares two bindings next to the waitlist database:

| Binding     | Type | Name               | Holds                                    |
| ----------- | ---- | ------------------ | ---------------------------------------- |
| `CMS_DB`    | D1   | `eolian-cms`       | sites, commits, drafts, tokens           |
| `CMS_FILES` | R2   | `eolian-cms-files` | file contents, key `sites/{id}/{sha256}` |

Both are created automatically on deploy, like the waitlist database. R2 must be enabled on the
Cloudflare account once (Dashboard, R2 Object Storage, accept the plan; the free allowance applies).
The schema is applied by the Worker on first use (`applyMigrations`, tracked in `schema_migrations`).
If a binding is missing the CMS tools are simply not offered and `/s/*` answers 404; Doctor and
the rest of the site are unaffected.

## What is live

- `POST /mcp` lists Doctor tools plus the CMS tools. `site_create` returns an access token; pass it
  as `site_token` (or `Authorization: Bearer`) in every other call.
- `GET /s/<slug>/...` shows the **published** version of a site, sandboxed (CSP `sandbox`),
  `noindex`. It is temporary: user content moves to a separate domain with the serve Worker
  (stage 2.2). Root-relative links inside a site point at eolian.app, so agents are told to
  prefer relative links.
- MCP request bodies are capped at 1 MB, so large images cannot go through `draft_write` yet
  (an upload URL comes later). Text files and small images are fine.

## Operating notes

- Anonymous sites expire after 48 hours (`expires_at`); they stop being served immediately.
  Physical cleanup (rows and R2 keys) is a Cron job planned for stage 2.2.
- Abuse: site creation is limited per client IP; also add a Cloudflare WAF rate rule on `/mcp`.
- Revoking access: `core.revokeSiteTokens(siteId)`; the dashboard will expose it in stage 2.3.
