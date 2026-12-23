# Warden

Warden watches a site for what the rules where it sells ask to see. **It only monitors. It is not
legal advice and does not guarantee compliance.** That sentence is shown at install, on the screen,
on every point, in the journal and its download, on the free check, in the agent tool and in the
terms. There is no "compliant" badge.

Code: `packages/core/src/warden/`, owner screens `/dashboard/extensions/warden`, free check
`/warden`, agent tool `warden_get` (read only), publish check `C-026`, tables in migration 40.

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
- Pages are read as visitors get them, with Canon's facts filled in.
- If Warden itself fails or cannot read a page, publishing goes on with a warning. Only when the owner
  made something block does it stop, so that an unreadable page is not a way around the block.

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

The sources were checked twice on 2026-12-23. These could not be opened as text and are backed by the
second source next to them, or not at all: Directive 2023/2673, Directive 2002/58 and the
Price Indication page (it names the rule, not the 30 days). The first quarterly pass should read them.

## The free check of any address

It opens strangers' pages, so everything that reads them must stay linear and bounded (`scan.ts`,
`parseHtml`): no unbounded regular expressions, 500 levels of nesting, 1.5 MB a page, 6 pages.
Eolian's own addresses are refused. Six checks in ten minutes per visitor.

## Known limits

- Only HTML is read. Text or banners made by scripts are not seen.
- Contrast, keyboard use and most of accessibility cannot be checked from files.
- The withdrawal fix adds a page whose form emails the owner. The buyer's confirmation is **not**
  sent automatically, so Warden keeps asking about it. Eolian Quote's own acceptance page has no
  withdrawal button yet.
- The withdrawal page is written in English. A form named `withdrawal` always notifies the owner, also
  when the spam rules match.
- Pages of a members' area count like any other, although only members see them.
- The EU rules on green claims (since 27 September 2026) have no point yet.
- No emails or scheduled monitoring: the site is checked at publish and when the screen is opened.
- Japan, Australia, India, Brazil and Ukraine have no layer yet.
