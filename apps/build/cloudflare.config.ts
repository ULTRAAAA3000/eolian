import { bindings, defineConfig, defineContainer, exports, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

/**
 * Cloud builds (docs/import.md). A Worker of its own, so that a failed image build never stops a
 * deploy of the site or of the dashboard. It shares D1 and R2 with apps/web and has no public
 * route: every minute it takes queued jobs.
 *
 * Needs Workers Paid. In Workers Builds: root directory apps/build, build command "pnpm bundle",
 * deploy command "npx cf deploy".
 */
const builder = defineContainer({
  name: 'eolian-builder',
  image: { dockerfile: './Dockerfile' },
  // 4 GiB: a Vite or Next build of a small site runs out of memory on less.
  instanceType: 'standard-1',
  maxInstances: 2,
});

export default defineConfig({
  worker: {
    name: 'eolian-build',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint,
    env: {
      CMS_DB: bindings.d1({ name: 'eolian-cms' }),
      CMS_FILES: bindings.r2({ name: 'eolian-cms-files' }),
      // Heavy photos of a build are stored lighter.
      IMAGES: bindings.images(),
    },
    exports: { Builder: exports.durableObject({ storage: 'sqlite', container: builder }) },
    triggers: [triggers.scheduled({ schedule: '* * * * *' })],
  },
  containers: [builder],
});
