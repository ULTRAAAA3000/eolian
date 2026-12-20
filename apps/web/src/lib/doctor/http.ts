import type { DoctorOutcome } from './service';

export const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers':
    'content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id',
  'access-control-expose-headers':
    'retry-after, www-authenticate, x-ratelimit-limit, x-ratelimit-remaining',
  'access-control-max-age': '86400',
};

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...CORS_HEADERS,
      ...extra,
    },
  });
}

export function rateHeaders(outcome: DoctorOutcome): Record<string, string> {
  const rate = 'rate' in outcome ? outcome.rate : null;
  if (!rate) return {};
  const h: Record<string, string> = {
    'x-ratelimit-limit': String(rate.limit),
    'x-ratelimit-remaining': String(rate.remaining),
  };
  if (!rate.allowed) h['retry-after'] = String(rate.retryAfter);
  return h;
}
