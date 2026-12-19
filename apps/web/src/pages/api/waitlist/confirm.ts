import type { APIRoute } from 'astro';
import { redirect } from '../../../lib/waitlist/http';
import { getWaitlistDeps } from '../../../lib/waitlist/runtime';
import { confirm } from '../../../lib/waitlist/service';

export const prerender = false;

/** Target of the confirmation link in the email. Single use. */
export const GET: APIRoute = async ({ url }) => {
  const deps = getWaitlistDeps();
  if (!deps) return redirect('/waitlist/link-expired');
  try {
    const outcome = await confirm(deps, url.searchParams.get('t'));
    return redirect(
      outcome === 'confirmed' || outcome === 'already'
        ? '/waitlist/confirmed'
        : '/waitlist/link-expired',
    );
  } catch (error) {
    console.error('[waitlist] confirm failed', error instanceof Error ? error.message : error);
    return redirect('/waitlist/link-expired');
  }
};
