# Slot: online booking

A built-in extension: installed per account, set up and switched on per site.

## Pieces

- `packages/core/src/booking/`: settings (one JSON document per site), time zones, storage.
- Public API on the main Worker: `/api/slot/<site>` (settings, `/times`, `/book`) and `/api/slot/manage`.
- Widget: `apps/web/public/slot/widget.js`, added to pages when served (a head script), drawn into
  `<div data-eolian-booking="<site slug>">`. `/book/<site>` is the same widget on its own page.
- Dashboard: `/dashboard/extensions/slot`. Agent tools: `booking_get`, `booking_setup`,
  `booking_close_time`, `booking_list`.
- `apps/serve` cron: day-before reminders and deletion of old data.

## Rules that must stay true

- A time is taken by one conditional `INSERT`/`UPDATE`; never check and write separately.
- A new booking holds its time for 30 minutes until the visitor confirms by email. Confirming is a
  button (POST), because mail scanners open links.
- Mail to visitors carries only the business's own settings, never what the visitor typed.
- Only the owner switches booking on. While it is on and the site asks before publishing, an
  agent's change to settings waits for the owner (`proposed`).
- The owner approves exactly the proposal they were shown; if the agent changed it since, nothing is
  applied.
- Manage tokens are stored hashed and travel after `#`, so they are not in server logs.

## Limits

| What                                 | Value                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------- |
| Holds per visitor address            | 6 an hour, 15 a day                                                     |
| Confirmation emails to one mailbox   | 4 a day ("+tag" and Gmail dots do not make a new mailbox)               |
| Moves of one booking                 | 4 a day                                                                 |
| Unconfirmed holds                    | 30 per site, 2 per email                                                |
| Upcoming bookings per email and site | 5                                                                       |
| Bookings per site and month          | 500                                                                     |
| Booking emails a day, all sites      | `SLOT_DAILY_EMAILS`, default 80; one site gets at most 3/4              |
| Personal data                        | deleted 90 days after the visit; unconfirmed requests after about a day |

A booking costs up to four emails (confirm, booked, owner copy, reminder). Resend's free plan
allows 100 a day for everything Eolian sends, so about 20 bookings a day across all sites. Mail for
new requests stops at 60% of the budget; the rest is kept for people who already booked and for
owners. `SLOT_DAILY_EMAILS` must be the same on both Workers.

## Setup

- `RESEND_API_KEY` on Worker `eolian` (without it the widget stays hidden).
- `RESEND_API_KEY` as a secret on Worker `eolian-serve` too, for reminders. Also `WAITLIST_FROM`
  there if you changed the sender.
- With a paid Resend plan, set `SLOT_DAILY_EMAILS` on both Workers.

## Not done yet

The widget and the emails are in English only. Emails do not say how to reach the business (a reply
goes to Eolian). Calendar subscription feed, booking by a visitor's AI agent, prepayment, a WAF rate-limit rule on
`/api/slot/*`.
