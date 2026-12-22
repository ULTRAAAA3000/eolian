import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://eolian.app',
  output: 'static',
  // Workers AI (cloudflare.config.ts) exists only remotely; without this, builds and CI would
  // need a Cloudflare token just to open a proxy to it.
  adapter: cloudflare({ remoteBindings: false }),
  // Replaced by lib/csrf.ts in the middleware: the built-in check has no exceptions and blocked
  // contact forms of published sites and browser-based MCP clients.
  security: { checkOrigin: false },
  vite: { plugins: [tailwindcss()] },
});
