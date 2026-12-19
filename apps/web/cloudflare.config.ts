import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'eolian',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
  },
});
