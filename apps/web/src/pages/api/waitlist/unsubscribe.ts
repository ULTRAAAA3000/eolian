import { capped, SMALL_FORM } from '../../../lib/body';
import type { APIRoute } from 'astro';
import { json, redirect } from '../../../lib/waitlist/http';
import { getWaitlistDeps } from '../../../lib/waitlist/runtime';
import { unsubscribe } from '../../../lib/waitlist/service';

export const prerender = false;

/**
 * Mail scanners and link previewers follow GET links, so GET never unsubscribes anyone:
 * it forwards to the page that asks for one click. POST does the work, both from that
 * page's button and from mail clients' one-click unsubscribe (RFC 8058).
 */
export const GET: APIRoute = ({ url }) => {
  const t = url.searchParams.get('t') ?? '';
  return redirect(`/unsubscribe?t=${encodeURIComponent(t)}`);
};

export const POST: APIRoute = async ({ request, url }) => {
  const deps = getWaitlistDeps();
  const small = await capped(request, SMALL_FORM);
  if (!small) return json({ ok: false }, 413);
  const oneClick = (
    await small
      .clone()
      .text()
      .catch(() => '')
  ).includes('List-Unsubscribe=One-Click');
  if (!deps) return oneClick ? json({ ok: false }, 503) : redirect('/unsubscribed?state=error');

  let token: unknown = url.searchParams.get('t');
  if (!oneClick) {
    try {
      const fd = await small.formData();
      token = fd.get('t') ?? token;
    } catch {
      /* fall back to the query string */
    }
  }
  let ok = false;
  try {
    ok = await unsubscribe(deps, token);
  } catch (error) {
    console.error('[waitlist] unsubscribe failed', error instanceof Error ? error.message : error);
  }
  if (oneClick) return json({ ok }, ok ? 200 : 404);
  return redirect(ok ? '/unsubscribed' : '/unsubscribed?state=invalid');
};
