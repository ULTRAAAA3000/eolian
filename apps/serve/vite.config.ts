import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';

export default defineConfig({
  plugins: [cloudflare()],
  // Part of every edge cache key (src/cache.ts): a new deploy starts with an empty cache.
  define: { __SERVE_BUILD__: JSON.stringify(Date.now().toString(36)) },
});
