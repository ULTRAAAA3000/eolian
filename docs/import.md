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

- apps/web and apps/serve run no code from uploads. A project's built folder (`dist`, `build`,
  `out`, ...) is published as it is. An unbuilt one is built in the cloud when the site has an owner
  and cloud builds are on; otherwise the answer has the build steps and a GitHub Actions workflow.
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

## Cloud builds

`apps/build` is a separate Worker (`eolian-build`) with a Cloudflare Container, set up as in
docs/SETUP.md 4.9. It shares only D1 and R2 with the others:

1. `importWebsite` queues a job (`packages/core/src/builds.ts`) and stores the upload in R2.
2. The cron run takes the job and posts the upload to a fresh container
   (`apps/build/container/server.mjs`): install, `run build`, the output folder comes back.
3. The output goes through the same file rules, checks and owner approval as any upload.

The container has no secrets, drops root before the upload runs, reaches only the package registries
and Google Fonts, and is destroyed after one job. The queue is offered only while the build Worker
has reported in the last five minutes. Limits: 20 builds a month per account, 150 for the whole
service, 2 at a time, 8 minutes each. HTTP: 202 with a build id, then
`GET /api/deploy?build=<id>`. MCP: `build_status`.

Not covered: build environment variables other than the project's own `.env` files, private
registries and git dependencies, frameworks that need a server.
