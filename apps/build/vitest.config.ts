import { defineConfig } from 'vitest/config';

// Without the Cloudflare plugin: it needs Docker, and these tests run the logic only.
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } });
