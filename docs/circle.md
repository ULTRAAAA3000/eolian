# Circle: the closed part of a site

A built-in extension: installed per account, set up per site. Lessons for students, files for
clients, prices for regulars. No Eolian payment and no AI model: the client pays the owner directly
and the owner opens access, if wanted until a date.

## Pieces

- `packages/core/src/circle/`: who may see what (`config.ts`), people, sessions, private files
  (`store.ts`), publish checks C-023..C-025 (`checks.ts`), helpers for serving (`serve.ts`).
  Migrations 31 and 32.
- The rule is applied in one place, `core.serve`, on the stored path of what would be answered.
- `apps/web/src/lib/circle/`: everything under `/_circle` on the site's own address (run by the
  serve Worker), mail, and the dashboard actions.
- Dashboard: `/dashboard/extensions/circle`. Agent tools: `circle_get`, `circle_setup`.

## Rules that must stay true

- A closed page is never served without a member or owner session, whatever the spelling of the
  address, the Markdown form, the preview link or a cached tag.
- Closed content is left out of llms.txt, sitemap.xml, RSS, collection lists and JSON, blog
  announcements and structured data.
- Public pages are the same for everybody. Only a closed page is built for the person, and it is
  never cached (`private, no-store`, `Cross-Origin-Resource-Policy: same-origin`).
- The edge cache of `apps/serve` is asked only for addresses outside closed places, and its key
  contains the list of closed places, so a page that was open and is closed now is gone at once.
- An agent can close more at once; opening, removing a place or a group, the sign-in note and
  access requests wait for the owner. Agents cannot add people and never see their addresses.
- Removing the extension signs members out and leaves every place closed.
- Sign-in links are single-use, 30 minutes, stored hashed, travel after `#`, and need a button
  press (mail scanners open links). The cookie is `__Host-`, `HttpOnly`, `Secure`, 30 days.
- Forms under `/_circle` accept only their own origin: sibling subdomains are refused.
- Private files are not files of the site: only their person gets them, as a download.

## Limits

| What                  | Value                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------- |
| People per site       | 500                                                                                   |
| Groups, closed places | 20, 50                                                                                |
| Private files         | 20 per person, 5 MB each, 100 MB per site                                             |
| Sign-in links         | 10 an hour, 30 a day per visitor; per mailbox and site 5 a day per visitor, 15 in all |
| Invitations           | 30 a day per account                                                                  |
| Circle emails a day   | 200 for all sites, a third per site; all but sign-in links: 120 and 40                |
| Unanswered requests   | 50 per site, deleted after 90 days                                                    |

The mail budget is the first limit a large group reaches: news goes to 40 members of a site a day.
The rest of the budget is kept for sign-in links, so news or a flood of requests cannot lock members
out.

## What it does not protect

- Scripts of the site run on the same address as the member's session. Whoever can publish the
  site can read what its members see. That is the owner and the owner's agents.
- Files outside a closed folder are public to anyone who has the address (check C-024 warns).
- A single-page app cannot close single screens: its script holds all of them. Closed content must
  be real pages or files.
- Lists on public pages do not show a member more; a list of closed items belongs on a closed page.
- An export of the site from the owner's account contains the closed pages (it is the owner's
  backup). Uploading that export to another host would publish them.
