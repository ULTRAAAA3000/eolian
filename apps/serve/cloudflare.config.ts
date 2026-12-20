import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

/**
 * Serves published sites and runs the background jobs. Shares D1 and R2 with apps/web by name.
 *
 * To go live, once the sites domain exists (docs/cms-deploy.md):
 *  1. set the SITES_DOMAIN variable (e.g. "eolian.site");
 *  2. add `triggers.fetch({ pattern: '*.eolian.site/*', zone: 'eolian.site' })` below and a
 *     proxied wildcard DNS record `*` for the domain.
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
    },
    triggers: [triggers.scheduled({ schedule: '* * * * *' })],
  },
});
