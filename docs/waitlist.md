# Waitlist and emails

Double opt-in signup stored in Cloudflare D1, emails sent through the Resend HTTP API.
Nothing here is required to deploy: without the D1 binding signup answers 503, and without
the Resend key signups are stored and no email is sent.

## Flow

1. `POST /api/waitlist` validates the address, stores it as `pending`, emails a confirmation link.
2. `GET /api/waitlist/confirm?t=…` (single use, valid 7 days) marks it `confirmed`, sends the
   welcome email, redirects to `/waitlist/confirmed`. Bad or expired links go to `/waitlist/link-expired`.
3. Every email has an unsubscribe link (`/unsubscribe?t=…`, a page with one button) and the
   `List-Unsubscribe` / `List-Unsubscribe-Post` headers for one-click unsubscribe. GET never
   unsubscribes anyone (mail scanners follow links); POST does.

Behaviour worth knowing:

- The API answers `{"ok":true}` for new, pending, confirmed and unsubscribed addresses alike, so
  it cannot be used to find out who is on the list. Confirmed addresses are never mailed again.
- A pending address gets at most one confirmation email per 10 minutes (no mail-bombing).
- Signing up again after unsubscribing restarts double opt-in.
- Protection: honeypot field `company`, 5 signups per hour per client (counters in D1),
  same-origin check, 4 KB body cap, strict email validation.
- Stored per subscriber: email, status, source label, signup time, confirmation time,
  unsubscribe time and two random tokens (the confirm token is stored hashed). No IP, no user
  agent, no tracking pixels, no tracked links.

## One-time setup (Artem)

### 1. D1

The binding `WAITLIST_DB` (database `eolian-waitlist`) is declared in
`apps/web/cloudflare.config.ts` and is created on first deploy. The Worker also creates its
tables on first use (`CREATE TABLE IF NOT EXISTS`), so no migration step is required. The same
SQL lives in `apps/web/migrations/0001_waitlist.sql` for reference and future migrations. To
look at the data: Cloudflare dashboard → Storage & databases → D1 → `eolian-waitlist` → Console,
for example `SELECT status, count(*) FROM subscribers GROUP BY status;`.

### 2. Resend

1. Create a Resend account and add the domain `eolian.app` (Domains → Add domain, region EU
   if offered, since the audience is European).
2. Resend shows DNS records. Add them at the DNS host of eolian.app (Cloudflare DNS):
   - **SPF**: a `TXT` on the `send` subdomain, value `v=spf1 include:amazonses.com ~all`
     (use exactly what Resend displays) and the matching `MX` record on `send`.
   - **DKIM**: a `TXT` at `resend._domainkey` with the long public key Resend displays.
   - **DMARC** (recommended): `TXT` at `_dmarc`, value `v=DMARC1; p=none; rua=mailto:dmarc@eolian.app`.
     Move to `p=quarantine` after a few weeks of clean reports.
   - In Cloudflare set these records to **DNS only** (grey cloud).
3. Wait for the domain to show _Verified_ in Resend.
4. In Resend → Domains → eolian.app keep **open tracking and click tracking off** (default). The
   privacy page promises no tracking.
5. Create an API key with _Sending access_ for that domain only.

### 3. Secrets and variables on the Worker

Cloudflare dashboard → Workers & Pages → `eolian` → Settings → Variables and Secrets (or
`cf`/`wrangler secret put`):

| Name                   | Type     | Required | Notes                                                                      |
| ---------------------- | -------- | -------- | -------------------------------------------------------------------------- |
| `RESEND_API_KEY`       | secret   | yes      | Without it signups are stored but nothing is sent.                         |
| `WAITLIST_FROM`        | variable | no       | Default `Eolian <hello@eolian.app>`. Must be on the verified domain.       |
| `WAITLIST_REPLY_TO`    | variable | no       | The welcome email invites replies. Point this at a mailbox that is read.   |
| `SITE_URL`             | variable | no       | Origin used in email links. Default `https://eolian.app`.                  |
| `WAITLIST_ADMIN_TOKEN` | secret   | no       | Long random string. Enables the flush endpoint below. Disabled when unset. |

### 4. Send what was collected before the key existed

Signups made while `RESEND_API_KEY` was missing stay `pending` with no email sent. After adding
the key (and `WAITLIST_ADMIN_TOKEN`), send their confirmation emails in batches of 50:

```sh
curl -X POST https://eolian.app/api/waitlist/flush -H "Authorization: Bearer $WAITLIST_ADMIN_TOKEN"
```

The answer is `{"ok":true,"attempted":N,"sent":N,"skipped":0,"failed":0}`. Repeat until
`attempted` is 0.

## Emails

Code lives in `apps/web/src/lib/waitlist/email/`:

- `layout.ts`: the base layout and block helpers (`eyebrow`, `heading`, `paragraph`, `button`,
  `listItem`, `rule`, `linkFallback`, `smallPrint`). Use these for every future product email.
- `confirmation.ts`, `welcome.ts`: each returns `{ subject, html, text }`.
- `index.ts`: preview registry. Register new emails there.

Design rules: table layout and inline styles, paper and navy with one blue accent, Instrument
Serif and Geist with Georgia and system fallbacks (clients drop web fonts), a prefers-color-scheme
dark block with soft colours so auto-inverting clients also look right, 600px wide and fluid on
phones, plain-text alternative, unsubscribe link in the footer, no remote assets except the logo.

The logo is `apps/web/public/email/logo-mark-light.png` (the ribbon-E with the navy parts in
paper colour so it reads on the navy header). It was rendered from `logo-mark-light.svg` at 144px
and is shown at 36px. Re-render it if the logo changes.

Before launch: replace `LEGAL_LINE` in `layout.ts` with the registered company name and address.

### Preview

```sh
pnpm dev
# open http://localhost:4321/dev/emails            (desktop, 375px mobile and plain text side by side)
# open http://localhost:4321/dev/emails?name=welcome
```

The route returns 404 in production. For dark mode use browser devtools → Rendering →
Emulate `prefers-color-scheme: dark`. Before launch also send both emails to Gmail, Outlook and
Apple Mail test inboxes: the preview cannot show how those clients re-colour or clip HTML.

## Local development

`pnpm dev` provides a local D1 automatically. With no `RESEND_API_KEY` the confirmation link is
printed to the dev server log so the flow can be clicked through. Put a key in
`apps/web/.dev.vars` (`RESEND_API_KEY=re_…`) to send real emails locally.
