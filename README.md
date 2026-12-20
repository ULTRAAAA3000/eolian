# Eolian

Cloud CMS without an admin panel for AI-built websites, managed through MCP.
Production domain: [eolian.app](https://eolian.app).

## Repository layout

| Path              | Description                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `apps/web`        | Astro site (TypeScript, Tailwind CSS v4) deployed to Cloudflare Workers. Static pages plus server routes under `/api`. |
| `packages/doctor` | Site Doctor core library (checks, rules).                                                                              |
| `packages/core`   | CMS core: sites, drafts, commits, publish checks, rollback, agent tool layer. See `docs/core-architecture.md`.         |
| `apps/serve`      | Worker that serves published sites by hostname and runs background jobs (live check, cleanup).                         |

See `docs/SETUP.md` for everything that must be configured outside the code (Cloudflare, Resend, Google, domains), in Russian.

## Requirements

- Node.js 22+ (see `.nvmrc`)
- pnpm 10 (`corepack enable`)

## Commands

```sh
pnpm install
pnpm dev          # local dev server for apps/web
pnpm typecheck    # astro check + tsc
pnpm lint         # eslint
pnpm format       # prettier --write
pnpm build        # build every workspace package
```

## Deployment

`apps/web/cloudflare.config.ts` defines the Worker (`eolian`, matching the Cloudflare account).
Deploys are handled by Cloudflare Workers Builds (root directory `apps/web`); CI verifies typecheck, lint and build.

## Conventions

- Interface language is English.
- Work happens on feature branches and lands through pull requests.
