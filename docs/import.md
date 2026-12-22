# Bring your own site

Publish a website that already exists. Code: `packages/core/src/import.ts` (what gets published),
`apps/web/src/lib/import` (where it comes from).

## Ways in

| Way                       | Where                                                          |
| ------------------------- | -------------------------------------------------------------- |
| Upload or link, anonymous | `/start`                                                       |
| Upload or link, signed in | dashboard "Import a website", or "Export and import" on a site |
| HTTP                      | `POST /api/deploy` (archive body, or `?git=`)                  |
| Agent                     | MCP tools `import_site` (repository) and `upload_key` (folder) |

`POST /api/deploy` with `Authorization: Bearer eol_...` updates that token's site; without it a new
unclaimed site is made and the answer has `siteToken` and `claimUrl`. Query: `git`, `name`,
`subdir`, `strip_scripts=1`.

## Rules

- Eolian runs no code from uploads. A project's built folder (`dist`, `build`, `out`, ...) is
  published; an unbuilt one is answered with the build steps and a GitHub Actions workflow.
- On a site with an owner, agent and API uploads wait for the owner's approval (the API answers
  202 with `reviewUrl`). A newer upload replaces one that is still waiting. Dashboard uploads are
  the owner's own and publish directly.
- An import replaces the site's files. `collections/` and `site.json` made on Eolian stay unless
  the upload has its own.
- Single-page apps get `"fallback": "index.html"` in `site.json`, so deep links work.
- Source maps, `node_modules`, hidden files and agent notes are never published. The Lovable
  editor script is removed. Other external scripts block publishing unless the owner asks to
  remove them.
- Limits: 25 MB upload; the usual per-site file limits.

## Next

Building source projects on our side (Cloudflare Containers, Workers Paid) is the second stage.
