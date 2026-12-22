# Security audit, 22 December 2026

A second pass after Canon, Quote, Circle, Slot orders, Transplant, the edge cache, the funnel, MCP Apps,
picture compression, the badge, Vane groups and custom domains were added. Same method as below: code
read area by area, attacks run as tests against a local copy (in-memory SQLite and blobs), nothing
aimed at eolian.app or any live service.

## Fixed in this change

| ID   | Severity | Finding                                                                                                                                                                                                                                                                                            | Proof                                                     | Fix                                                                                                                                            |
| ---- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| F-06 | High     | A page of about 200 KB could stall the publish checks for many seconds (backtracking patterns on unclosed tags, a stack search per stray end tag). The same checks run on every draft preview opened by anyone and in the abuse scan of the cron, and anyone can create a site without an account. | The regression test took 91 s on the old code, 0.3 s now. | Linear tag helpers in `packages/core/src/html.ts`, used by the publish and abuse checks, import, Markdown and the Doctor.                      |
| F-07 | Medium   | Whoever made a site keeps its token after somebody else claims it. With `forms_inbox`, `booking_list` or `quote_list` they could keep reading what the new owner's visitors wrote: publish a site, send its claim link to a business, wait.                                                        | Test in `apps/web/test/cms-mcp.test.ts`.                  | Tokens made before the claim, and upload keys, are refused by those three tools. Drafting still works.                                         |
| F-08 | Low      | Public endpoints checked the declared `content-length` and then read the whole body, so a chunked request was read in full before being refused.                                                                                                                                                   | Test in `apps/web/test/body.test.ts`.                     | `apps/web/src/lib/body.ts` stops reading at the limit; forms, sign-in, OAuth, MCP, Doctor, waitlist, booking, report, claim and import use it. |

## Open

- Sites domain on the Public Suffix List (R-02 below) and Cloudflare WAF rate rules (R-03 below) are
  still to be done outside the code.
- A token from before the claim can still edit drafts (publishing needs the owner) and use the tools
  that propose or tighten settings. The owner can revoke tokens on the site page of the dashboard.
- Cloudflare Images has a monthly free allowance that anyone with an anonymous token can use up; after
  that pictures are stored as uploaded.

## Checked and found sound

Circle (closed paths, edge cache bypass, sign-in links, cookies, private files), Quote (conditional
updates, hashed tokens, photo handling), booking API quotas, Transplant and Doctor SSRF guards, custom
domain verification, extension connect and key vault, head scripts, edge cache keys, CSRF and the dash
host rewrite, dashboard ownership checks, preview frames, the MCP Apps card, the build container and
the badge.

---

# Security audit, 20 December 2026

How it was done: the code was read area by area, attacks were written as tests and run against a
local copy (in-memory SQLite in place of D1, in-memory blobs in place of R2, no network, nothing
aimed at eolian.app or any live service). Findings that were confirmed got a fix and a regression
test in the same change. The tests live next to the code: `packages/core/test/security.test.ts`,
`apps/web/test/security-headers.test.ts`, and the "security:" cases in `apps/web/test/admin.test.ts`
and `apps/web/test/cms-mcp.test.ts`.

Scope covered: Google and password sign-in, sessions, OAuth 2.1 for MCP, site tokens, admin login,
CMS tools and checks, tenant isolation, Site Doctor SSRF, forms and mail, custom domains, tar
import, the serve Worker, XSS, CSRF, redirects, secrets in the repository, dependencies.

## Fixed in this change

| ID   | Severity           | Finding                                                                                                                                                                                                                                                                         | Proof                                                                           | Fix                                                                                                                                                                                                                                          |
| ---- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01 | High               | No framing protection anywhere. `/oauth/authorize` could be put in an invisible iframe; client registration is open, so a hostile page could get a visitor to click "Allow access" and receive full control of their sites. The dashboard and sign-in pages were frameable too. | Missing `X-Frame-Options` / `frame-ancestors` on every non-admin route          | `lib/security-headers.ts` applied in the middleware, plus `public/_headers` for prerendered pages. Also nosniff, referrer policy, HSTS. The consent screen now shows where the application will send you, because its name is self-declared. |
| F-02 | High (cost, abuse) | Unbounded storage. A site token could write drafts forever: file count, and total bytes, were only checked at publish. Overwritten contents stay in R2 for at least an hour and are removed 100 per minute. One anonymous token could fill the bucket.                          | Test wrote 1,200 files into one draft; churn test wrote 180 MB through one path | `assertDraftRoom` in core: a draft may touch at most 2x the file limit, and unpublished bytes per site are capped at 3x the size limit.                                                                                                      |
| F-03 | Medium             | Owner lock-out. Failed Turnstile checks counted toward the global admin lock (40 per hour), so anyone could keep the real owner out of `/admin` from a handful of addresses without solving a challenge.                                                                        | Test: 45 requests with failed bot check, then the owner is refused              | Bot-check failures count only against the sender's address; the global lock counts wrong credentials and codes only.                                                                                                                         |
| F-04 | Medium             | Rate-limit bypass through batching. A JSON-RPC batch of 10 ran its calls in parallel; the limiter reads then writes, so all 10 saw the same count. 10 sites per request instead of 5 per hour. Same for Doctor scans.                                                           | Test: limit 2, batch of 10, 10 created                                          | Batch messages run one after another.                                                                                                                                                                                                        |
| F-05 | Low                | A tar containing the same path twice made the whole import fail.                                                                                                                                                                                                                | Test                                                                            | Last entry wins, as with `tar -x`.                                                                                                                                                                                                           |

## Open: recommendations for Artem (not changed in code)

| ID   | Severity | Finding                                                                                                                                                                                                                                                                                                                                      | Recommendation                                                                                                                                                                                   |
| ---- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R-01 | Medium   | Custom domains: ownership is proven only by Cloudflare's HTTP validation of the CNAME. If a customer removes a domain from Eolian but leaves the CNAME, anyone can add that hostname to their own site and take it over (dangling record takeover). Also a squatter can add someone else's hostname first and block them (names are unique). | Done (22.12): TXT proof per site before any certificate or routing, unverified claims expire in 72 hours and block nobody, daily re-check switches a domain off after 3 days without the record. |
| R-02 | Medium   | Sites on one registrable domain share cookies (cookie tossing: one site can set cookies for all `*.sitesdomain`). It cannot reach Eolian accounts if the sites domain is separate from `eolian.app`.                                                                                                                                         | Keep the sites domain separate (already planned) and ask for it to be added to the Public Suffix List.                                                                                           |
| R-03 | Medium   | KV rate limiting is not atomic across parallel requests, so limits (site creation, Doctor, forms, OAuth registration) can be exceeded by many simultaneous requests.                                                                                                                                                                         | Add Cloudflare WAF rate-limit rules on `/mcp`, `/api/doctor`, `/oauth/register`, `/f/*`, `/api/auth/*` (SETUP.md section on WAF). Longer term: a Durable Object counter.                         |
| R-04 | Low      | Open client registration plus a self-chosen name lets an attacker label an app "Claude". Mitigated by the redirect address now shown on the consent screen.                                                                                                                                                                                  | Optionally limit registered clients per IP further and expire unused clients.                                                                                                                    |
| R-05 | Low      | Anonymous sites can host phishing pages on the sites domain for 48 hours. Forms are already off for them.                                                                                                                                                                                                                                    | Done: publish checks, report link and page, review queue and takedown (`docs/moderation.md`).                                                                                                    |
| R-06 | Low      | Sign-up answers faster when the email already has an account (skips password hashing), so timing can reveal registered emails. Login lock per email lets someone lock a victim's login for 15 minutes.                                                                                                                                       | Accept for beta, or hash a dummy password in the "exists" path.                                                                                                                                  |
| R-07 | Info     | `pnpm audit`: 3 moderate advisories in `css-what` through `astro > svgo` (build time only, not in the Worker).                                                                                                                                                                                                                               | Update Astro when a release picks up the fix.                                                                                                                                                    |
| R-08 | Info     | DNS rebinding in the Doctor is theoretically possible (resolved address is not pinned). Workers cannot reach private ranges, which is the second layer.                                                                                                                                                                                      | No action.                                                                                                                                                                                       |

## Checked and found sound

- Site Doctor SSRF: IPv4 and IPv6 ranges (mapped, NAT64, 6to4, Teredo, unique-local), URL tricks
  (credentials, ports, trailing dots, numeric hosts), redirects re-validated per hop, size and time caps.
- Tenant isolation: blob keys include the site id; tokens, OAuth grants and the dashboard resolve a
  site only through the account or token that owns it; a token for site A is refused for site B.
- Passwords: PBKDF2, equal work for unknown accounts, single-use hashed reset and verify tokens, accounts
  exist only after email verification, sessions cleared on reset.
- OAuth: PKCE S256 required, exact redirect match, one-time codes with replay revocation, rotating
  refresh tokens, tokens stored as hashes.
- Google sign-in: state, nonce, PKCE, issuer, audience, expiry and verified email checked; `next` limited
  to the consent page (no open redirect).
- Admin: Strict `__Host-` cookie, same-origin and CSRF on every write, TOTP replay protection, audit log.
- Tar import: path validation, links and devices ignored, per-file, total and file-count limits.
- Output: no unescaped user content in HTML (Doctor results, dashboard, emails); the `/s/` preview runs
  in a CSP sandbox.
- Secrets: none in the repository or its history; `.dev.vars` and `.env` are ignored.
