import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'eolian',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    env: {
      // Waitlist storage. Created automatically on first deploy; see docs/waitlist.md.
      // Secrets (RESEND_API_KEY, WAITLIST_ADMIN_TOKEN) are set outside the config.
      WAITLIST_DB: bindings.d1({ name: 'eolian-waitlist' }),
    },
  },
});
