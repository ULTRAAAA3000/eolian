import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    // PLACEHOLDER: must match the existing Worker name in the Cloudflare account.
    name: 'eolian-web',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
  },
});
