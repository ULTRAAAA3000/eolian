import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { checkHealth } from '../../lib/health/check';

// Server-rendered endpoint: runs in the Worker, not prerendered.
export const prerender = false;

export const GET: APIRoute = async () => {
  const health = await checkHealth(env as unknown as Parameters<typeof checkHealth>[0]);
  return new Response(
    JSON.stringify({ ok: health.ok, service: 'eolian-web', checks: health.checks }),
    {
      // A monitor reads the status code.
      status: health.ok ? 200 : 503,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    },
  );
};
