import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'eolian',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    env: {
      // The IDs must match the deployed Worker: without them `cf deploy` reports a conflict with
      // the remote configuration and aborts once the Worker was edited in the dashboard.
      // Waitlist storage, see docs/waitlist.md. Secrets (RESEND_API_KEY, WAITLIST_ADMIN_TOKEN)
      // are set outside the config.
      WAITLIST_DB: bindings.d1({
        name: 'eolian-waitlist',
        id: '2d9aff3b-0aeb-42db-90f5-ecfd5ca0b0fa',
      }),
      // CMS core (docs/core-architecture.md): metadata in D1, file contents in R2.
      CMS_DB: bindings.d1({ name: 'eolian-cms', id: '823d2a76-b106-4e16-865e-ddb0087410a0' }),
      // Added by the Astro adapter if missing; declared here to pin the existing namespace.
      SESSION: bindings.kv({ id: '034db1f488274d198cf76aeb7e06b3a6' }),
      CMS_FILES: bindings.r2({ name: 'eolian-cms-files' }),
    },
  },
});
