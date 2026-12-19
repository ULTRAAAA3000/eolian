import type { APIRoute } from 'astro';
import { json } from '../../../lib/waitlist/http';
import { getAdminToken, getWaitlistDeps } from '../../../lib/waitlist/runtime';
import { flushPending } from '../../../lib/waitlist/service';
import { safeEqual } from '../../../lib/waitlist/tokens';

export const prerender = false;

/**
 * Sends the confirmation emails that could not go out at signup time (for example
 * everything collected before the Resend key existed).
 *   curl -X POST https://eolian.app/api/waitlist/flush -H "Authorization: Bearer $WAITLIST_ADMIN_TOKEN"
 * Disabled (404) unless WAITLIST_ADMIN_TOKEN is set.
 */
export const POST: APIRoute = async ({ request }) => {
  const admin = getAdminToken();
  if (!admin) return json({ ok: false, error: 'not_found' }, 404);
  const given = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!safeEqual(given, admin)) return json({ ok: false, error: 'unauthorized' }, 401);
  const deps = getWaitlistDeps();
  if (!deps) return json({ ok: false, error: 'unavailable' }, 503);
  return json({ ok: true, ...(await flushPending(deps)) });
};
