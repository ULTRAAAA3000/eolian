# Transplant: move a live site by its address

An extension (`apps/web/src/lib/extensions/defs/transplant.ts`), installed like the others, free in
the beta. Code: `packages/core/src/transplant` (rules, parsing, job steps),
`apps/web/src/lib/transplant` (network guard, browser), pages under
`apps/web/src/pages/dashboard/extensions/transplant`.

## Flow

1. **Look** (free, no proof): plain requests to the start page and sitemap. Lists pages and what
   will not move.
2. **Prove ownership**: TXT record `_eolian-challenge.<host>`, a `<meta name="eolian-verify">` tag
   in `<head>`, or `/.well-known/eolian-verify.txt`. Checked again before every copy.
3. **Copy** into the draft of a new site, in small steps driven by the progress page: one page per
   request in Cloudflare Browser Run, then six files per request, then the build. Pages that only a
   script-drawn menu links to join the copy as the browser shows them. Sign-in, cart and system
   addresses of the old software are skipped. Nothing is published.
4. **Compare**, publish, add the domain.

Also reachable from "New site" on the dashboard ("I already have a website"), which installs the
extension. Connecting the old domain afterwards is optional and needs custom domains to be switched
on (docs/SETUP.md); the move works without it. Zip and git imports stay as they were.

## Security

- The old site is hostile input. Pages are parsed (parse5) and written out again: no scripts, event
  handlers, `javascript:` links, plug-ins, meta refresh, `<base>`, or frames except YouTube, Vimeo
  and maps. The finished page is parsed once more and refused if anything active came back.
- Stylesheets are read token by token (`css.ts`), so escaped or unusual spellings of `url()` and
  `@import` cannot load from other hosts. Files go through `safeFile` like any upload.
- Sign-in and payment forms are removed. Other forms post to Eolian forms.
- Requests: public addresses on ports 80/443 only, checked on every redirect; Eolian's own hosts
  are refused; size and time caps. DNS is checked before the request, not pinned to it. A name that
  changes in between gains nothing: Cloudflare blocks `fetch()` from a Worker to private, loopback
  and link-local addresses, and this Worker has no private network attached.
- A page that forwards to another site is not copied. When our script could not run in the page (a
  strict content security policy), the browser's answer is dropped and the plain source is used,
  because only then is it certain whose page it is.
- A page is opened at most three times. The try is written down before the browser starts, so a page
  that crashes the step cannot use up browser time.
- Fonts are sent with `access-control-allow-origin: *`. They are public files, without cookies.
- Jobs are readable only by their account and are deleted with it.

## Limits

20 pages, 300 files, 40 MB, 5 MB per file, 1 MB per stylesheet, 10 moves a month per account and
300 for the service, 10 looks an hour per account. Abandoned jobs are closed after 24 hours
(`apps/serve` cron).

## Not covered

Scripts (sliders, some menus), shops, accounts, search, addresses with `?`, content that appears
only after a click, shadow DOM, canvas. Blog-to-collections and shared header/footer are a later
stage.

## Needs

The `BROWSER` binding of the web Worker (already declared). Workers Free allows one browser request
per 10 seconds; the copy then waits and continues. `SITES_DOMAIN` must be set on the web Worker so
that previews live on their own host: copied pages use addresses from the site root.
