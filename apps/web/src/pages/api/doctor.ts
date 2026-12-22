import { readBytes } from '../../lib/body';
import type { APIRoute } from 'astro';
import { CORS_HEADERS, json, rateHeaders } from '../../lib/doctor/http';
import { clientKey } from '../../lib/doctor/rate-limit';
import { getDoctorDeps } from '../../lib/doctor/runtime';
import { runDoctor } from '../../lib/doctor/service';

// Runs in the Worker on demand; never prerendered.
export const prerender = false;

const MAX_BODY_BYTES = 2048;

export const OPTIONS: APIRoute = () => new Response(null, { status: 204, headers: CORS_HEADERS });

/** POST /api/doctor  { "domain": "example.com", "fresh"?: boolean } */
export const POST: APIRoute = async ({ request }) => {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) {
    return json({ error: 'payload_too_large', message: 'Request body is too large.' }, 413);
  }

  let body: unknown;
  try {
    const bytes = await readBytes(request, MAX_BODY_BYTES);
    if (!bytes) throw new Error('too large');
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json(
      { error: 'invalid_json', message: 'Body must be JSON: {"domain": "example.com"}.' },
      400,
    );
  }

  const { domain, fresh } = (body ?? {}) as { domain?: unknown; fresh?: unknown };
  if (typeof domain !== 'string') {
    return json({ error: 'invalid_domain', message: '"domain" must be a string.' }, 400);
  }

  const outcome = await runDoctor(domain, clientKey(request), getDoctorDeps(), {
    fresh: fresh === true,
  });

  if (outcome.ok) {
    return json(
      { report: outcome.report, previous: outcome.previous ?? null, cached: outcome.cached },
      200,
      rateHeaders(outcome),
    );
  }
  const status =
    outcome.error === 'invalid_domain' ? 400 : outcome.error === 'rate_limited' ? 429 : 502;
  return json({ error: outcome.error, message: outcome.message }, status, rateHeaders(outcome));
};

export const ALL: APIRoute = () =>
  json({ error: 'method_not_allowed', message: 'Use POST.' }, 405, { allow: 'POST, OPTIONS' });
