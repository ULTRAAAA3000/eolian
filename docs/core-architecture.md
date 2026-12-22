# Eolian core: architecture plan

Status: plan plus the first implemented slice (`packages/core`). Source: the product spec of
2026-12-19 (sections 5-8, 13, 16-17). Items marked **Open** need a decision before the stage that
depends on them.

## 1. What the core is

A cloud CMS with no admin panel. A site is a versioned set of static files plus structured data.
An AI agent edits it through MCP: write to a draft, run checks, publish, roll back. Everything
else (domain, SSL, caching) is the platform's job.

Guiding decisions, in the order they constrain the design:

1. **Storage ports, not Cloudflare calls.** The core talks to `SqlDatabase` and `BlobStore`
   interfaces. D1 and R2 satisfy them directly; tests use `node:sqlite` and memory; the local mode
   (spec section 16) will use a SQLite file and a folder. One code path, one test suite.
2. **Git-shaped history without git.** A commit is a manifest (path to content hash) plus author,
   message and parent. Export to a real git repository is a pure function of this data.
3. **Safety lives in the core, not in the prompt.** There is no tool that writes to live, and no
   argument that skips checks. An agent that ignores every rule still cannot publish a broken site.
4. **Small answers.** Tools return short text plus structured data, paged.

## 2. Packages and Workers

| Unit                             | Role                                                                                         | Status             |
| -------------------------------- | -------------------------------------------------------------------------------------------- | ------------------ |
| `packages/core` (`@eolian/core`) | Domain logic, schema, checks, tool layer. No runtime dependencies.                           | **Done (slice 1)** |
| `packages/doctor`                | Site Doctor engine.                                                                          | Done               |
| `apps/web`                       | Marketing site, Doctor API, waitlist, and later the MCP endpoint and the dashboard.          | Exists             |
| `apps/serve` (new Worker)        | Serves user sites by hostname from R2 (built on `core.serve`); Cron: live check and cleanup. | **Done (2.2)**     |

User sites are served from a **separate registrable domain**, never from `eolian.app`
(phishing and account-ban risk, spec 6.4). The domain is **Open**; the code only needs a function
that maps a hostname to a site (`<slug>.<sites-domain>` first, custom hostnames later).

One MCP endpoint serves CMS and Doctor tools (Claude Free allows a single custom connector). The
current `/mcp` route will keep its Doctor tools and gain `toolList()` from the core.

## 3. Data model (D1)

Defined in `packages/core/src/schema.ts` as numbered migrations, applied by `applyMigrations`
(tracked in `schema_migrations`). Never edit an applied migration.

| Table          | Purpose                                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `sites`        | id, slug (unique, random suffix), status (anonymous / claimed / suspended), live pointer, `commit_seq`, brief, `expires_at` for unclaimed sites |
| `commits`      | One row per version: per-site `seq` (user-facing number), parent, kind (publish / rollback), author, message                                    |
| `commit_files` | Manifest of a commit: path, blob hash, size                                                                                                     |
| `blobs`        | Which content hashes a site owns (per site)                                                                                                     |
| `drafts`       | At most one open draft per site: base commit and a `rev` counter                                                                                |
| `draft_files`  | Overlay: only paths changed in the draft; `blob_hash NULL` marks a deletion                                                                     |

Decisions and why:

- **Per-site blobs, no cross-site dedup.** Deduplicating across tenants lets a user probe whether
  someone else stored a given file. Dedup inside a site is enough: unchanged files between commits
  share a hash.
- **Manifests as rows, not JSON in R2.** Queryable (diffs, "which commits touch this file"), and a
  commit is written by one `INSERT ... SELECT` that copies the draft overlay onto the base
  manifest, so large sites do not need hundreds of bound parameters. Cost: rows per commit grow
  with file count. Revisit with a count of rows at 1,000 active sites (**Open**: D1 size limits,
  spec 6.5). If it hurts, store the manifest of old commits as a compressed blob and keep rows only
  for the latest few.
- **Overlay drafts.** A draft stores only what changed, so writing one file never copies the site,
  and "what changed" is exact.
- **Rollback is a commit.** It copies the target manifest into a new commit (one `INSERT ... SELECT`,
  no files copied) and moves the pointer. History stays linear, rollbacks are visible and can be
  undone. The spec says rollback is a pointer move; this keeps that cost and adds an audit trail.
- **Domains are not part of commits** (spec 8.4): the `domains` table will be a separate entity.

### Concurrency

D1 `batch` is one transaction. Publish is a single batch of conditional statements: the commit is
inserted only if `live_commit_id` still equals what was read and the draft `rev` is unchanged; every
later statement depends on the commit existing. If the first statement inserts nothing (another
writer won) the call fails with `conflict` and nothing changed. `UNIQUE(site_id, seq)` is the
second line of defence. Writers to different paths of one draft do not conflict (overlay), which
suits two agents connected at once; a publish that overlaps a draft change is refused and retried.

A draft whose base is no longer live (for example after a rollback) is `stale`: publish refuses
and tells the agent to `draft_rebase` (re-apply the overlay on current live) or discard.

## 4. Files in R2

Key: `sites/{siteId}/{sha256}`. Content-addressed, immutable, written before the metadata
transaction (a crash leaves an orphan, never a dangling reference). Serving never lists R2: it
resolves path to hash through D1 and fetches the key.

- Limits (beta defaults, **Open**): 500 files, 5 MB per file, 50 MB per site. Enforced on write
  and re-checked at publish (C-010).
- **Orphan GC** (stage 3): a Cron job deletes blobs not referenced by any commit or draft and older
  than a grace period. Blobs of history are kept (history is the backup).
- Unclaimed sites: Cron deletes sites past `expires_at` and their keys.

## 5. Publish pipeline and checks

`draft_write` then `draft_check` then `publish`. Publish re-runs the checks itself and never trusts
an earlier result. Implemented (C-001..C-010 of the spec):

| Check                                 | Level | Notes                                                                                       |
| ------------------------------------- | ----- | ------------------------------------------------------------------------------------------- |
| C-001 broken internal links/resources | block | HTML links, scripts, images, media; CSS `url()`; clean URLs (`/about` matches `about.html`) |
| C-002 localhost / local paths         | block |                                                                                             |
| C-003 secrets                         | block | Private keys, AWS, Stripe, GitHub, Anthropic/OpenAI-style, Slack tokens                     |
| C-004 database files                  | block | `.sqlite`, `.db`, ...                                                                       |
| C-005 title/description               | warn  |                                                                                             |
| C-006 heavy images                    | warn  | over 1 MB                                                                                   |
| C-007 external scripts                | block | allowlist in `SCRIPT_ALLOWLIST` (grows with integrations)                                   |
| C-008 noindex                         | warn  |                                                                                             |
| C-009 `site.json`                     | block | valid JSON, non-empty `name`; schema grows with the Site Spec                               |
| C-010 limits                          | block |                                                                                             |

Post-publish live check (implemented, spec 8.1): the Cron job picks live `publish` commits older
than a minute, loads the home page and the internal links found on it (up to 20), and marks the
commit `ok`. A failure is retried on the next run (one minute apart); after three failures the
commit is `failed` and the site is rolled back, as a system commit, to the newest earlier version
that did not fail. A first version with nothing to fall back to stays live and is marked failed.
No Queue is needed: state lives on the commit row (`verify_state`, `verify_attempts`).

## 6. Tool layer (MCP)

`packages/core/src/tools.ts` is transport-agnostic: `toolList()` and `callTool(ctx, name, args)`.
The host supplies `resolveSite` (authorization) and URL builders. Implemented tools:
`site_create`, `site_rules`, `site_brief_set`, `files_list`, `file_read`, `draft_write`,
`draft_check`, `draft_rebase`, `draft_discard`, `publish`, `history`, `rollback`.

Planned: `collection_*`, `forms_inbox` (marks data untrusted, needs dashboard confirmation for
risky actions), `domain_connect` / `domain_status`, `integrations_*`, `export`. Doctor tools stay in
the same server.

Prompt-injection posture: file contents and (later) form submissions are returned as data with
`untrusted: true` and the rules tell the agent so. Actions with lasting external effect (publish to
a custom domain, billing, domain changes) will require confirmation in the dashboard rather than
trusting the agent's judgment.

## 7. Authentication and multi-site

Stage 2.1 implements **site tokens** only (below); accounts, Google sign-in and OAuth are designed
here so the interfaces fit.

- **Accounts (implemented):** Google sign-in (OIDC code flow with PKCE, `lib/auth`), `accounts` table
  (id, email, google_sub, plan). Sessions are random cookies (30 days) stored as SHA-256 hashes;
  dashboard writes check `Origin` in addition to `SameSite=Lax`.
- **Claiming (implemented):** `site_claim_link` mints a single-use code that lives as long as the anonymous site (publish also returns one) (hash stored). The
  owner opens `/claim?c=...`, signs in, and the site moves to the account in one transaction (expiry
  cleared). The agent's site tokens keep working for editing; the owner can revoke them in the dashboard.
  They can no longer read what visitors wrote (`core.tokenReadsVisitors`): the maker of a site need not be its owner.
- **MCP auth (implemented as `/mcp/account`):** OAuth 2.1 with dynamic client registration; one token pair per client (Claude,
  Cursor), short lived access tokens, refresh tokens hashed in D1, revocable in the dashboard.
  Tokens are scoped to an account and, optionally, to sites. This is what implements
  `ToolContext.resolveSite`: it returns only sites the token may use, or the single site if the
  token has one.
- **Site tokens (implemented):** `eol_...` bearer secret, 32 random bytes, only its SHA-256 stored
  (`site_tokens`). Accepted as `Authorization: Bearer` or as the `site_token` tool argument
  (chat connectors cannot set headers mid-conversation). Expired anonymous sites and suspended
  sites stop resolving. Site creation is rate limited per client (5/hour; KV counters, approximate).
- **Anonymous first publish:** `site_create` without a token mints a site with `status =
anonymous`, a 48-hour `expires_at` and a **site token** that authorises only that site. Claiming
  it (Google sign-in) attaches `account_id`, sets `claimed` and clears the expiry. Anonymous sites
  get no forms or external scripts (C-007 tightens, forms stay off) and IP/site-count limits at the
  edge.
- **Agencies:** a site has an owner account; later a `site_members` table adds roles
  (owner / editor / approver). "Approver" can only press publish on a draft, never write.

## 8. Roadmap

| Stage              | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Gate                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 2.0 (done)         | Core library: schema, draft/commit/publish/rollback, checks C-001..C-010, tool layer, serve logic, 26 tests                                                                                                                                                                                                                                                                                                                                                                               | tests green                                              |
| 2.1                | Wire into `apps/web`: D1 + R2 bindings, `/mcp` exposes CMS tools, site tokens for anonymous publish, preview route                                                                                                                                                                                                                                                                                                                                                                        | an agent can publish a site over MCP on a preview domain |
| 2.2 (done)         | `apps/serve` Worker (`<slug>.<SITES_DOMAIN>`, GET/HEAD, ETag); Cron every minute: post-publish live check with automatic rollback, purge of expired anonymous sites. The domain is configurable; nothing is served until it is set                                                                                                                                                                                                                                                        | a published site is reachable by URL                     |
| 2.3 (done, part 1) | Accounts and sessions, Google sign-in (OIDC, PKCE), claim flow (`site_claim_link` tool, `/claim`), dashboard (sites, versions, restore, agent access tokens). Agents still authenticate with site tokens                                                                                                                                                                                                                                                                                  | claim works end to end                                   |
| 2.3b (done)        | OAuth 2.1 for MCP: discovery, dynamic client registration, PKCE-only code flow, rotating refresh tokens, consent page, `/mcp/account`, grants in the dashboard. Dashboard text edit moves to a later stage                                                                                                                                                                                                                                                                                | Claude/Cursor connect without pasting a token            |
| 2.4 (part 1 done)  | Collections as versioned JSON files (`collections/<name>.json`, tools `collection_*`, check C-009), forms (`/f/<slug>/<form>`, owner email via Resend, `forms_inbox`, dashboard inbox). Still open: Site Spec rules per agent, eval suite (50 tasks)                                                                                                                                                                                                                                      | eval run gives the first baseline                        |
| 2.5 (part 1 done)  | Custom domains via Cloudflare for SaaS (table `custom_domains`, dashboard, serve Worker looks up active hostnames), site export as .tar and replace-import through the normal draft+checks+publish. Email + password accounts (verified signup, reset, change, throttling, Turnstile; `passwords.ts`, migration 8). Account erasure (dashboard, `deleteAccountData`) and orphan-file collection (cron) are in. Still open: Doctor integration for custom domains, git export with history | 5-10 beta sites incl. WYSB                               |
| 3                  | Integrations (Gladnod, Vane, Visora), server AI, agencies, ChatGPT connector                                                                                                                                                                                                                                                                                                                                                                                                              |                                                          |

## 9. Open decisions

1. **Sites domain** (the separate registrable domain for user sites). Needed at stage 2.2.
2. **Beta limits** (files, size, history size): placeholders in `DEFAULT_LIMITS`.
3. **Manifest storage at scale** (rows vs compressed blob) and D1 sharding trigger.
4. **Cloudflare plan questions** from spec 6.5 (apex via NS delegation, TLS details in Workers).
5. **Open-source split** (spec 18): the interfaces here are designed so `packages/core` can be open
   without the cloud adapters.

## Legal pages (EU basics)

`packages/core/src/legal` writes `privacy.html`, `cookies.html` and `imprint.html` into a site's
draft. They are ordinary files: previewed, edited, published and rolled back like any page.

- **Facts** come from `site.json` under `legal` (name, address and contact fall back to
  `business`). The site brief is never used: it holds private notes.
- **What the site does** is read from its pages: Eolian forms and their field names, known
  third-party embeds, and the Gladnod banner (head script). A script that collects data on its own
  is not detected.
- **Wording** is fixed text in `legal/text.ts` (English and Czech), not written by a model. No
  lawyer has reviewed it, so every page says it is a draft until the owner removes the notice in
  the dashboard (site screen, "Legal pages"). The agent tool `legal_pages` cannot remove it.
- **Hand edits win.** Each file carries a fingerprint; a page changed by anyone is not
  regenerated unless `overwrite` is set.
- **Checks** C-014 (forms, no privacy policy), C-015 (gaps or draft notice) and C-016 (embeds that
  set cookies, no banner) are warnings only. They do not claim that a site complies with the law.
- When the platform starts doing something new with visitor data, update the wording here.

## Publish approval and draft previews

- A claimed site is in `ask` mode unless its owner switches it to `auto`. In `ask` mode `core.publish` and
  `core.rollback` refuse the author `agent`; the `publish` tool files a request instead (`publish_requests`,
  one per site). The owner answers on `/dashboard/<id>/review`, which needs their session, so no token an
  agent holds can approve. The approval names the draft revision on screen: if the draft changed since,
  nothing is published. Unclaimed sites have nobody to ask and publish directly.
- A draft has a preview address `preview--<32 hex>.<sites domain>` (or `/s/preview--.../`). The token is a
  column of the draft, so the address ends when the draft is published or discarded. Only sites with an
  owner get one: drafts have not been through the publish checks.
- `draft_preview` returns live and draft side by side as one JPEG, rendered by Cloudflare Browser Run
  (binding `BROWSER`, no keys). On the free plan: 10 browser minutes a day, one request every 10 seconds.
  When the limit is reached the tool still returns the links.
- Clients with MCP Apps (Claude, ChatGPT and others) draw a card under `draft_preview` and `publish`
  (`apps/web/src/lib/cms/preview-app.ts`, resource `ui://eolian/draft-card`): the picture, the changed
  files, and buttons that open the preview and the review page. The card calls no tools and embeds no
  site, so it needs no CSP domains and it cannot approve anything.
- Code that publishes on behalf of an agent must go through the draft and `requestPublish`, not
  `core.publish`, when `needsApproval(site)` is true.

## Pictures

Heavy photos (JPEG, PNG, WebP over 200 KB) are made lighter as they are stored: `writeDraft` is the one
place files get in, so uploads, agents, imports, cloud builds and moved sites are all covered
(`packages/core/src/shrink.ts`). Cloudflare Images (binding `IMAGES`) scales to 2560 px on the longest
side and re-encodes at quality 85; name and format stay, and the original is not kept. GIF, AVIF, SVG
and animations are left alone. Images' free plan allows 5,000 different pictures a month; past that, or
on any error, the original is stored. `picture_copies` remembers which file a photo became, so uploading
a site again changes nothing. Visitors' files (Quote photos, Circle documents) are not site files and
are not touched.

## Visitor statistics (cookieless)

`packages/core/src/analytics.ts`. `eolian-serve` counts a page when it serves it (`waitUntil`, so
the visitor does not wait): no script in the site, no cookie. Only real navigations count (not
frames, prefetches, assets or 404s); robots are skipped except AI crawlers, which are counted
apart. D1 holds daily totals (`analytics_daily`) plus today's salted visitor hashes, deleted by the
cron the next day; totals live 400 days. A page view is one or two row writes, far inside Workers
Paid; if traffic ever makes that a cost, Analytics Engine can replace the table behind
`recordPageView` and `analyticsReport`. Form messages count as leads. Owners see it in the site's
"Visitors" panel; agents call `analytics_report` and propose changes as a draft.

## Typed collections, built pages, form spam

- A collection file may carry `schema` (fields.ts) and `pages` (pages-config.ts) next to `items`, so
  all three are versioned together. Write through `upsertItems` / `defineCollection`, which keep them.
- Pages from items (list, item, tags, RSS) are rendered on request by `dynamic.ts` from files under
  `_templates/`, which are never served. A real file at the same address wins. Publish checks render
  every page (C-012 templates, C-013 references); export writes them out as plain files.
- Items with `"draft": true` are left out of pages, the public JSON and generated files.
- Forms: `forms-spam.ts` sets likely spam aside (no notification, separate retention). Notification
  settings (`saveFormSettings`: email on/off, webhook, blocked words) are for the owner's session only.

## Announcing blog posts (Vane)

The owner can have new blog posts put into Vane (Dashboard, Extensions, Vane, Blog posts). Off
by default, per site, and no agent tool can read or change it.

- A blog post is a visible item of a collection that has `pages` with `feed` on. `"announce": false`
  keeps one out.
- `publish` calls `onPublished`; the web app claims the new posts in `social_announcements` and
  creates scheduled posts in Vane, 10 minutes to a day ahead, so the owner can cancel them there.
  Rollback announces nothing.
- Nothing is posted twice: a post is claimed by its id before the call, and a failed call is only
  repeated by the owner's "Try again".
- Switching on marks the published posts as seen. More than 3 new posts in one publish (an import,
  a rename) are listed as skipped.

## Several languages

No new storage. `site.json` has `lang` (main) and `languages` (up to 10 others); a translation has
the same file name in a folder named like its language (`de/about.html`). The owner's agent
translates, so Eolian needs no model of its own.

- `translation_status` lists missing and outdated pages and the public `glossary` from `site.json`.
- A translated page carries `<meta name="eolian-source">`, a fingerprint of the original's words.
  `draft_write` sets it on pages that are new or reworded, so later edits of the original show up.
  Edits in the page editor never change it.
- Served pages get hreflang links, a missing `lang` attribute and the links inside
  `data-eol-languages`; `sitemap.xml` and `llms.txt` list the versions.
- Check C-017 (warnings only): missing or outdated translations, links that leave the language.
- Not covered yet: translated file names, templated blog pages, per-language 404 and form emails.
