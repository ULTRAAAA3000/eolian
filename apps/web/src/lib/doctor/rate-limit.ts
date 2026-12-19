import type { KeyValueStore } from './store';

export interface RateLimitPolicy {
  /** Counter namespace, e.g. "scan". */
  scope: string;
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the current window ends. */
  retryAfter: number;
}

/**
 * Fixed-window counter. With KV the read-modify-write is not atomic, so under heavy
 * concurrency the limit is approximate (can be exceeded slightly). That is acceptable
 * as cost protection; hard guarantees belong in a Cloudflare WAF rate-limiting rule
 * in front of /api/doctor and /mcp (see docs/doctor-api.md).
 */
export async function consume(
  store: KeyValueStore,
  clientKey: string,
  policy: RateLimitPolicy,
  nowMs: number = Date.now(),
): Promise<RateLimitResult> {
  const windowMs = policy.windowSeconds * 1000;
  const windowId = Math.floor(nowMs / windowMs);
  const retryAfter = Math.max(1, Math.ceil(((windowId + 1) * windowMs - nowMs) / 1000));
  const key = `rl:${policy.scope}:${clientKey}:${windowId}`;

  const used = Number((await store.get(key)) ?? 0) || 0;
  if (used >= policy.limit) {
    return { allowed: false, limit: policy.limit, remaining: 0, retryAfter };
  }
  await store.put(key, String(used + 1), policy.windowSeconds + 5);
  return { allowed: true, limit: policy.limit, remaining: policy.limit - used - 1, retryAfter };
}

/**
 * Client identity for rate limiting. Behind Cloudflare `cf-connecting-ip` is set by the
 * edge and cannot be spoofed by the client. IPv6 is bucketed by /64 so a single user
 * cannot rotate through addresses.
 */
export function clientKey(request: Request): string {
  const ip = request.headers.get('cf-connecting-ip')?.trim();
  if (!ip) return 'unknown';
  if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':') + '::/64';
  return ip;
}
