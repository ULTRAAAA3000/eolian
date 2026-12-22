import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'eolian',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    // A dashboard page asks the database many times in a row, so the Worker should run next to
    // the database rather than next to the visitor. Static files are still served from the edge.
    placement: { mode: 'smart' },
    // Pages live at /docs, not /docs/: the same form as canonical links, sitemap and menus.
    assets: { htmlHandling: 'drop-trailing-slash' },
    env: {
      // These entries must match the deployed Worker exactly (IDs only, in this order), or
      // `cf deploy` reports a conflict and aborts once the Worker was edited in the dashboard.
      // eolian-cms: CMS core metadata (docs/core-architecture.md), file contents are in R2.
      CMS_DB: bindings.d1({ id: '823d2a76-b106-4e16-865e-ddb0087410a0' }),
      // eolian-waitlist, see docs/waitlist.md. Secrets (RESEND_API_KEY, WAITLIST_ADMIN_TOKEN)
      // are set outside the config.
      WAITLIST_DB: bindings.d1({ id: '2d9aff3b-0aeb-42db-90f5-ecfd5ca0b0fa' }),
      // Added by the Astro adapter if missing; declared here to pin the existing namespace.
      SESSION: bindings.kv({ id: '034db1f488274d198cf76aeb7e06b3a6' }),
      CMS_FILES: bindings.r2({ name: 'eolian-cms-files' }),
      // Workers AI, the first free model of Eolian Touch (lib/touch/providers.ts).
      AI: bindings.ai(),
      // Browser Run (free daily allowance, no setup): before/after screenshots of drafts.
      BROWSER: bindings.browser(),
      // Cloudflare Email Sending, for Slot booking mail (docs/SETUP.md 4.10). Resend is the backup.
      EMAIL: bindings.sendEmail(),
      // Cloudflare Images: heavy photos are stored lighter (packages/core/src/shrink.ts).
      IMAGES: bindings.images(),
    },
  },
});
