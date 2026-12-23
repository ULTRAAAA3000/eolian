# Watch

Watch is part of every published site with an owner. It is not an extension and has nothing to
install. Once a day it looks at what a publish check cannot see: what broke afterwards. Plain code,
no model is called.

## What it looks at

| Kind   | Found when                                                                       |
| ------ | -------------------------------------------------------------------------------- |
| link   | An outside link answers 404/410 or its name does not exist, twice, 6 hours apart |
| form   | A form posts to the Eolian form address of another site                          |
| mail   | A message from the last 7 days was never emailed to the owner                    |
| domain | The owner's domain lost its TXT record, or its registration ends within 30 days  |
| fact   | A Canon fact ends within 3 days (ended facts are reported by Canon itself)       |
| rules  | Warden is on and one of its points is violated on the live site                  |

Doubtful answers (403, 429, 5xx, timeouts) never count. At most 40 links and 100 pages a site.

## What the owner gets

- `/dashboard/<site>/watch`, a note on the site screen and on home.
- One email about new things, at most one a day for a site. It can be switched off per site.
- For a dead link in a page file, a button that writes the repair into a new draft. The owner
  publishes it. An open draft is never touched.
- The agent tool `watch_get` (read only).

## Running it

The cron of `eolian-serve` takes 2 sites a minute (about 2800 a day) as the job `watch`; new and
republished sites are picked up hourly. Mail goes through the same provider as booking mail.
`DASH_URL` on `eolian-serve` is optional. Tables: migration 41.
