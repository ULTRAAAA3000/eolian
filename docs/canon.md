# Canon: facts and site rules

One document per site (table `canon_sites`, history in `canon_history`, migration 28). Code:
`packages/core/src/canon/`, owner screen `/dashboard/<id>/facts`, tools `canon_get` and
`canon_propose`. "Canon" is a working name.

## Who decides

An agent can only **propose** (facts, rules, removals). The owner confirms on the card, ticking
items; removals, anything that loosens a rule and facts whose date already passed start unticked. No tool writes the document.
Unclaimed sites have nobody to confirm, so they have no facts.

## Facts on pages

`data-fact="<id>"` marks a place. The stored file is never rewritten: the current value is put in
when the page is served, previewed, exported or turned into Markdown, keeping the way the number
was written. `data-fact-day="sat"` shows one day of an hours fact. `data-fact-show="<id>"` shows a
block only while the fact is current. After `until` the bound element leaves the page and the owner
gets one email (cron in `apps/serve`; needs a mail provider). A text or address on a page in
another language, without `i18n` for it, is left as written.

Confirmed contacts and hours override `site.json` `business` in JSON-LD and llms.txt; other facts
are listed in llms.txt. Slot services, items and people can follow a fact (`priceFact`,
`hoursFact`). Retyping a bound value in the dashboard editor changes the fact, live at once.
Transplant offers the phone, email, address and hours it finds as a proposal.

## Changes that go live without a publish

Only the owner makes them, from their own session. They are held to the same rules: a fact never
says a banned phrase, a ban cannot be added while a fact breaks it, and a fact a rule requires
cannot be removed before the rule (`assertConsistent`). The page editor takes a new price only when
one number changed and the currency did not. Every fact change makes the abuse scan read the live
pages again, with the facts filled in.

A removed fact leaves its last value behind (`removed`): pages that still carry an older value keep
showing the last one, and an ended offer does not come back. Text written there later wins.

## Publish checks

| Code  | Level | What                                                                |
| ----- | ----- | ------------------------------------------------------------------- |
| C-018 | block | banned phrase in pages, collections, site.json, text, SVG and XML   |
| C-019 | block | required fact or phrase not visible, or a page named in a rule gone |
| C-020 | block | bound place says something the fact never said (owner: a warning)   |
| C-021 | warn  | bound place has an earlier value, or an unknown or unconfirmed fact |
| C-022 | warn  | a phone, email or price that no fact covers                         |

An agent's rollback to a version that breaks C-018/C-019 is refused; the owner may restore it.

## Not checked

Pictures and PDFs, text that scripts, their data files or stylesheets add at run time, places hidden
with CSS, and `note` rules. The owner's own booking settings are not checked; an agent's are.
