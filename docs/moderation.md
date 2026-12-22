# Moderation of published sites

Anyone can publish without an account, so abuse (mostly phishing) has to be stopped, reported and
removed. Three layers, none of which needs AI or a third-party service.

## 1. At publish (`packages/core/src/checks/abuse.ts`, finding C-011)

| Pattern in the site's files                                    | Unclaimed site | Claimed site |
| -------------------------------------------------------------- | -------------- | ------------ |
| Asks for a wallet recovery phrase or private key               | blocked        | blocked      |
| Names a well-known brand in a heading and has password or card | blocked        | blocked      |
| Sends password or card fields to the Eolian form endpoint      | blocked        | blocked      |
| Password or payment card field                                 | blocked        | review flag  |

## 2. Review queue (`scanLive`, the `abuse_scan` cron job)

The `eolian-serve` cron looks at live versions not scanned yet (new publishes, rollbacks, and
everything published before this existed), three sites a minute. Weaker signals add up to a score;
from 40 the site appears in **Admin → Moderation**. Signals: password and card fields, account
verification wording, forms posting elsewhere, redirects to another site, obfuscated scripts,
scripts that create password fields, brand names in headings or in the address.

These signals are never shown to agents: naming them would teach a phisher what to avoid. "Looks
fine" hides a flag until a new kind of signal appears. The scan never removes anything by itself.

## 3. Reports and takedown

- Unclaimed sites carry a "Report abuse" line at the bottom of every page. Claimed sites are not
  modified; `eolian.app/report` (linked in the footer) accepts any address.
- Reports are limited to 5 an hour per network, protected by Turnstile when it is configured, and
  announced to `ABUSE_EMAIL` if set.
- **Suspend site** stops serving it, revokes its tokens, closes its reports and emails a signed-in
  owner the reason with a way to contest it (the EU Digital Services Act asks for both). It is
  reversible with **Restore site**. Every action is in the audit log.
- Closed reports, and the reporter's email with them, are deleted after 180 days.

## Around publishing

- A **draft preview** is a public address too. A page that could not be published is not shown
  there either (claimed sites keep their sign-in forms).
- The **form endpoint** refuses, and does not store, fields named like passwords, card security
  codes or recovery phrases, and anything that is a payment card number.
- The checks read fields that are password fields in all but name (`name="password"`,
  `autocomplete="current-password"`, CSS masking) and brand names written with look-alike letters,
  entities or invisible characters.
- `eolian.fyi` itself leads to the main site, and `/s/<slug>/` on `eolian.app` never shows user
  pages, also when `SITES_DOMAIN` is missing.
- DNS and mail settings that stop spoofing are in [SETUP.md](SETUP.md), section 4.11.

## Limits

The checks read files, not the rendered page: a page that builds its form with obscure script can
pass them. That is what the report link and the queue are for. Brand names are a short list in
`abuse.ts`; extend it when a new one is imitated.
