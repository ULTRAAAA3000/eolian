# Quote: price estimates and quotes

A built-in extension: installed per account, set up and switched on per site.

## Pieces

- `packages/core/src/quote/`: settings and arithmetic (`config.ts`), storage and state (`store.ts`),
  bank account and payment QR text (`pay.ts`), photo checks (`photo.ts`). Migration 29.
- Public API on the main Worker: `/api/quote/<site>` (form, `/estimate`, `/request`, `/photo`) and
  `/api/quote/view`.
- Widget: `apps/web/public/quote/widget.js`, added to pages when served, drawn into
  `<div data-eolian-quote="<site slug>">`. `/quote/<site>` is the same form on its own page;
  `/quote/view#t=...` is the client's quote.
- Dashboard: `/dashboard/extensions/quote`. Agent tools: `quote_get`, `quote_setup`, `quote_list`.
- `apps/serve` cron: deletion of old requests and photos, one reminder to the owner about a quote
  opened 3 days ago and not answered.

## Flow

request (`pending`) → visitor confirms by email (`new`) → owner sends (`sent`) → client accepts
(`accepted`) or declines (`declined`) → owner marks done (`done`) → optional rating.

## Rules that must stay true

- A request reaches the owner only after confirmation from the mailbox (a button, because mail
  scanners open links).
- The client sees the sent copy, never the owner's draft, and accepts only the revision shown.
- State changes are single conditional `UPDATE`s.
- The bank account is written by the owner in the dashboard only. No tool can set or propose it.
  It is copied into each quote when sent.
- Mail to clients carries the business name and a link only.
- While the form is on and the site asks before publishing, an agent's price change waits.
- Photos: JPEG, PNG or WebP judged by content, metadata and trailing bytes cut, served only to the
  signed-in owner with `sandbox` CSP. Deleted with their request or site.
- Estimates are plain arithmetic: base + size × rate + options, at least the minimum, shown as
  ± spread. No model.

## Limits

| What                               | Value                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------ |
| Requests per visitor address       | 5 an hour, 12 a day                                                                  |
| Confirmation emails to one mailbox | 4 a day (shared with booking)                                                        |
| Unconfirmed requests per site      | 30                                                                                   |
| Unanswered requests per email      | 3 per site                                                                           |
| Requests per site and month        | 500                                                                                  |
| Photos                             | 4 per request, 1.5 MB each, 200 MB per site                                          |
| Messages on one quote              | 10                                                                                   |
| Mail                               | the same daily budget as booking (`SLOT_DAILY_EMAILS`)                               |
| Personal data                      | unconfirmed: a day; no result: 180 days; accepted work: a year after the last change |

## Payment and PDF

QR Platba (SPAYD) for CZK and the EPC code for EUR, with the request number as the variable
symbol. Eolian never sees the money; the owner marks what arrived. "Save as PDF" is the browser's
print of the quote page, so no document service is involved. This is not invoicing.

## Not done

Real mail and a real banking app have not been tried. No owner-made quote without a request, no
calendar hand-over to Slot, no invoice documents.
