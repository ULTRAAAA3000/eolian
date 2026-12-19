import type { APIRoute } from 'astro';
import { clientKey } from '../../lib/doctor/rate-limit';
import { json, readBody, redirect, sameOrigin, wantsHtml } from '../../lib/waitlist/http';
import { getWaitlistDeps } from '../../lib/waitlist/runtime';
import { allowSignup, subscribe } from '../../lib/waitlist/service';

export const prerender = false;

/**
 * Join the waitlist (double opt-in). The answer is the same whether or not the address
 * was already known, so the endpoint cannot be used to probe who is on the list.
 */
export const POST: APIRoute = async ({ request }) => {
  const html = wantsHtml(request);
  const fail = (error: string, status: number, headers?: Record<string, string>) =>
    html ? redirect(`/?waitlist=${error}#waitlist`) : json({ ok: false, error }, status, headers);
  const done = () => (html ? redirect('/waitlist/check-email') : json({ ok: true }));

  const deps = getWaitlistDeps();
  if (!deps) {
    console.error('[waitlist] WAITLIST_DB is not bound; signup is unavailable.');
    return fail('unavailable', 503);
  }
  if (!sameOrigin(request, deps.siteUrl)) return fail('forbidden', 403);

  const body = await readBody(request);
  if (!body) return fail('invalid_request', 400);

  // Honeypot: real visitors never see or fill this field. Pretend it worked.
  if (typeof body.company === 'string' && body.company.trim() !== '') return done();

  if (!(await allowSignup(deps, clientKey(request)))) {
    return fail('rate_limited', 429, { 'retry-after': '3600' });
  }

  try {
    const result = await subscribe(deps, { email: body.email, source: body.source });
    if (result === 'invalid') return fail('invalid_email', 400);
  } catch (error) {
    console.error('[waitlist] signup failed', error instanceof Error ? error.message : error);
    return fail('unavailable', 503);
  }
  return done();
};
