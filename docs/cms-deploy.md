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

## Stage 2.2: serving sites and background jobs

`apps/serve` is a second Worker (`eolian-serve`) in this repo. It shares the D1 and R2 resources
with the web Worker by name and has two jobs:

- **fetch**: `GET/HEAD https://<slug>.<SITES_DOMAIN>/...` serves the live version of a site
  (clean URLs, `404.html`, ETag). Unknown hosts, unpublished, suspended sites give 404; expired
  anonymous sites give 410. A site hostname is exactly one label under `SITES_DOMAIN`.
- **cron, every minute**: applies pending migrations, deletes expired anonymous sites with their
  files, and runs the post-publish live check (three failed attempts roll the site back; see
  `docs/core-architecture.md`, section 5).

The cron works as soon as the Worker is deployed. Serving needs a domain.

### Setup after the sites domain is chosen (Artem)

1. Choose a **separate registrable domain** for user sites (not `eolian.app`) and add it to the
   same Cloudflare account as a zone.
2. Workers Builds: create a second project for the repository with root directory `apps/serve`
   (same build settings as the web project, build command `pnpm build`).
3. Set the variable `SITES_DOMAIN` (plain text, e.g. `eolian.fyi`) on **both** Workers
   (`eolian` and `eolian-serve`). On `eolian` it makes links handed to agents use the real address and
   redirects `/s/<slug>/` there.
4. DNS: a proxied wildcard record `*` for the sites zone (any placeholder target works because the
   Worker answers).
5. In `apps/serve/cloudflare.config.ts` add `triggers.fetch({ pattern: '*.<domain>/*', zone: '<domain>' })`
   next to the scheduled trigger and merge. Wildcard certificates for first-level subdomains are
   covered by Cloudflare Universal SSL.
6. Optional: `LIVE_CHECK_MODE=http` on `eolian-serve` makes the live check fetch the public URL
   instead of reading the data in-process (stricter, also exercises DNS and the edge).

Until then, published sites stay visible at `eolian.app/s/<slug>/`.

## Stage 2.3: accounts, claiming and the dashboard

Pages: `/signin`, `/claim?c=...`, `/dashboard`, `/dashboard/<site id>` (all noindex, disallowed in
robots.txt). Everything works without Google configured except signing in: the pages explain that
sign-in is not switched on yet.

### Switching sign-in on (Artem)

1. Google Cloud Console, project of your choice: APIs & Services, OAuth consent screen
   (External; app name Eolian; scopes `openid`, `email`, `profile`; add the privacy and terms URLs).
2. Credentials, Create OAuth client ID, type **Web application**. Authorised redirect URI:
   `https://dash.eolian.app/api/auth/google/callback` (add `http://localhost:4321/api/auth/google/callback`
   for local development if you want it).
3. On the `eolian` Worker add `GOOGLE_CLIENT_ID` (plain text) and `GOOGLE_CLIENT_SECRET` (**secret**).
4. Publish the consent screen (move it out of "Testing"), otherwise only listed test users can sign in.

### How it behaves

- An agent creates a site (48-hour clock) and calls `site_claim_link`; the owner opens the link,
  signs in with Google and the site becomes theirs permanently.
- Signed-in owners see their sites, the version list (restore any earlier version in one click,
  recorded as a new version) and a list of agent access tokens with create and revoke.
- Data stored per account: Google id, email, name, plan, sessions (hashed). Deleting an account is
  not self-service yet; the privacy page covers the data (draft).

## Stage 2.3b: connecting agents with sign-in (OAuth)

Two MCP addresses exist on purpose:

- `https://eolian.app/mcp`: open. Doctor tools, anonymous `site_create` (returns a site token) and
  token-based access. Clients that only know a URL work here, without any login.
- `https://eolian.app/mcp/account`: requires sign-in. Clients that support OAuth (Claude custom
  connectors, Cursor) discover it from the 401 answer: protected resource metadata at
  `/.well-known/oauth-protected-resource`, server metadata at `/.well-known/oauth-authorization-server`,
  dynamic client registration at `/oauth/register`, consent at `/oauth/authorize`, tokens at
  `/oauth/token`. Sites the agent creates belong to the account straight away.

Rules: public clients only, PKCE S256 mandatory, redirect URIs must match the registered ones
exactly, authorization codes live 5 minutes and work once (a replay revokes the grant), access
tokens live 1 hour, refresh tokens 60 days and rotate on every use. The person chooses on the
consent page whether the agent gets all sites or one. Grants are listed in the dashboard with a
Revoke button. This needs Google sign-in to be configured (see above) because consent requires a
signed-in account.

## Stage 2.4: collections and forms

**Collections** are JSON files in the site: `collections/<name>.json` shaped `{"items":[{"id":"...", ...}]}`.
Agents use `collection_list`, `collection_get`, `collection_upsert` and `collection_remove`; the
changes go through the draft, so they are checked (C-009), previewable, versioned and restored with
the rest of the site. Pages read them as static JSON (`/collections/menu.json`). Limits: 1000 items,
10 KB per item, 50 items per call.

**Forms**: the agent asks `form_snippet` and gets HTML posting to `https://eolian.app/f/<slug>/<form>`.

- Only claimed sites accept submissions (anonymous sites answer 403).
- The notification goes only to the owner's verified Google address, sent through Resend
  (`RESEND_API_KEY`, `WAITLIST_FROM`, same as the waitlist). Without the key the messages are
  stored and visible in the dashboard and through `forms_inbox`, but no email is sent.
- Protection: hidden `_gotcha` field, 24 KB body cap, 5 submissions per visitor per 10 minutes,
  60 per site per hour, at most 20 emails per site per hour (more are stored without email).
  Add a Cloudflare WAF rate rule for `/f/*` as a second layer.
- Visitor text is untrusted: HTML-escaped in emails and the dashboard, and returned to agents
  marked as untrusted with an instruction not to follow it. The newest 500 submissions per site are
  kept; they are not versioned or rolled back with the site.

**Not done yet in 2.4**: per-agent Site Spec rule variants and the eval suite (~50 editing tasks run
against real models). The eval needs model access and a budget, so it is a separate decision.

## Stage 2.5: custom domains, export and import

- Migration 7 adds `custom_domains` (hostname, site, status `pending|active|failed`, provider id, DNS records to create). `apps/serve` routes a request whose host is not `<slug>.<SITES_DOMAIN>` through `siteIdForHostname`, active rows only, so it works even without `SITES_DOMAIN`.
- Migration 17: ownership is proven by a TXT record `_eolian-challenge.<host>` = `eolian-verify=<value per site>`. Only then is a certificate requested; only verified and active domains are routed. Unverified claims expire after 72 hours and never block another site's claim; a fresh proof takes the domain over. The `eolian-serve` cron looks verified domains up daily and switches one off after its record has been missing for 3 days. Certificates to delete are queued in `domain_releases` and released from the dashboard (only Worker `eolian` holds the API token).
- The dashboard talks to the Cloudflare for SaaS API (`apps/web/src/lib/cms/cloudflare.ts`) with `CF_API_TOKEN` (secret), `CF_SAAS_ZONE_ID` and `CUSTOM_DOMAIN_TARGET`. Without all three the feature is off. Step-by-step setup (Russian): `docs/SETUP.md` 4.6.
- Export: `GET /dashboard/<id>/export.tar` (session cookie, owner only). Import: dashboard upload, replaces the whole site and publishes through the same checks; refuses while a draft is open; a failed check leaves the live site untouched.
