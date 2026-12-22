import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

/**
 * Serves published sites and runs the background jobs. Shares D1 and R2 with apps/web by name.
 *
 * Sites domain: eolian.fyi (zone must be in the same Cloudflare account). To go live
 * (docs/SETUP.md, section 6):
 *  1. add the zone and a proxied wildcard DNS record `*` for it;
 *  2. set the SITES_DOMAIN variable (eolian.fyi) on `eolian`; this Worker knows the domain itself.
 * The `*` route below sends every hostname of the zone here: `<slug>.eolian.fyi` and, through
 * Cloudflare for SaaS, customers' own domains. Unknown hosts get a plain 404.
 * The cron below (every minute) works without a domain: it cleans expired anonymous sites and
 * runs the post-publish live check.
 */
export default defineConfig({
  worker: {
    name: 'eolian-serve',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint,
    env: {
      CMS_DB: bindings.d1({ name: 'eolian-cms' }),
      CMS_FILES: bindings.r2({ name: 'eolian-cms-files' }),
      // Booking reminders (docs/SETUP.md 4.10).
      EMAIL: bindings.sendEmail(),
      // Backups (docs/operations.md). Bound only when the build variable names a bucket, so a
      // deploy never depends on a bucket that was not created.
      ...(process.env.EOLIAN_BACKUP_BUCKET
        ? { CMS_BACKUP: bindings.r2({ name: process.env.EOLIAN_BACKUP_BUCKET }) }
        : {}),
    },
    triggers: [
      triggers.scheduled({ schedule: '* * * * *' }),
      triggers.fetch({ pattern: '*/*', zone: 'eolian.fyi' }),
    ],
  },
});
