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
| Booking emails a day, all sites      | `SLOT_DAILY_EMAILS`, default 300; one site gets at most 3/4             |
| Personal data                        | deleted 90 days after the visit; unconfirmed requests after about a day |

## Email

A booking costs up to four emails (confirm, booked, owner copy, reminder). The owner gets a copy of
new and cancelled bookings only.

Mail goes through Cloudflare Email Sending (`EMAIL` binding). Workers Paid includes 3000 emails a
month, then $0.35 per 1000. Cloudflare also sets its own daily quota, which starts small on new
accounts and grows; it publishes no number (see Email Sending > Settings > Limits). Mail for new
requests stops at 60% of the Eolian budget; the rest is kept for people who already booked and for
owners.

Resend is the backup: when Cloudflare cannot send (quota, domain not set up, outage), up to 80
emails a day go through Resend. An address Cloudflare has suppressed is not retried there. Without
the binding everything goes through Resend, with a default budget of 80 a day.

## Setup

- Onboard `eolian.app` in Cloudflare Email Sending (docs/SETUP.md 4.10). Both Workers have the
  `EMAIL` binding in their config.
- `RESEND_API_KEY` as a secret on `eolian` and, for the backup, on `eolian-serve` too.
- `WAITLIST_FROM`, if you changed the sender: the same on both Workers, on an onboarded domain.
- `SLOT_DAILY_EMAILS`, if you change it: the same on both Workers.

## Not done yet

The widget and the emails are in English only. Emails do not say how to reach the business (a reply
goes to Eolian). Calendar subscription feed, booking by a visitor's AI agent, prepayment, a WAF rate-limit rule on
`/api/slot/*`.
