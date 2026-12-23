# Warden

Warden watches a site for what the rules where it sells ask to see. **It only monitors. It is not
legal advice and does not guarantee compliance.** That sentence is shown at install, on the screen,
on every point, in the journal and its download, on the free check, in the agent tool and in the
terms. There is no "compliant" badge.

Code: `packages/core/src/warden/`, owner screens `/dashboard/extensions/warden`, free check
`/warden`, agent tool `warden_get` (read only), publish check `C-024`, tables in migration 40.

## How it works

- **Requirements are written once** (`rules.ts`). Country layers (EU, UK, US) switch them on and add
  their sources. Everywhere else gets the universal layer, and the screen says so.
- **A passport** (where the business is, where customers are, what is sold) decides what applies.
- Each point is **to fix** (a program saw it), **needs your answer** (only the owner knows), **OK**,
  or **check yourself**. An answer stops counting when what it was about changes.
- **Publishing**: warnings only, unless the owner makes a failed automatic check block. Questions,
  hand checks and stale rules never block. Agents cannot answer, unblock or restore a version that
  breaks a blocking point.
- Checks are plain code. No model is called.

## Adding or changing a rule

A rule does not ship without a source link and a `verified` date. Change `rev` only when the
question or the check changes, so owners are asked again. Try a new rule on real sites first: the
target is at most one false alarm per site.

## The quarterly check (by AI, confirmed by Artem)

A rule not re-checked for 122 days turns into a hint and never blocks. Every quarter:

1. Two independent AI passes open every source in `rules.ts` and `CALENDAR`, and quote the sentence
   that supports the rule.
2. If they disagree, cannot quote, or cannot open the source, the rule is left with its old date (it
   becomes a hint) and is listed for Artem.
3. The changes go up as one pull request; Artem merges it.

The first sources were checked on 2026-12-23. Several are official summaries or overviews rather
than the legal text itself, because the legal text sites refused to be read; the first quarterly
pass should replace them where it can.

## Known limits

- Only HTML is read. Text or banners made by scripts are not seen.
- Contrast, keyboard use and most of accessibility cannot be checked from files.
- The withdrawal fix adds a page whose form emails the owner. The buyer's confirmation is **not**
  sent automatically, so Warden keeps asking about it. Eolian Quote's own acceptance page has no
  withdrawal button yet.
- No emails or scheduled monitoring: the site is checked at publish and when the screen is opened.
- Japan, Australia, India, Brazil and Ukraine have no layer yet.
