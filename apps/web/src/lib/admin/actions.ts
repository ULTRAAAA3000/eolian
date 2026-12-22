import { CoreError, LIMIT_FIELDS } from '@eolian/core';
import { APPEAL_EMAIL, renderTakedownNotice } from '../moderation/email';
import { audit, readAdminForm, type AdminContext, type AdminDeps } from './auth';

/**
 * Moderation actions of the admin panel. One entry point so that every write is validated the
 * same way and lands in the audit log. Pages only parse the form and show the result.
 */
export interface ActionResult {
  ok: boolean;
  message: string;
}

/** Best effort: the takedown stands whether or not the message goes out. */
async function notifyTakedown(
  d: AdminDeps,
  siteId: string,
  to: string,
  reason: string,
): Promise<boolean> {
  if (!d.mailer) return false;
  try {
    const site = await d.core.getSite(siteId);
    const mail = renderTakedownNotice({ siteName: site.name, reason, siteUrl: d.origin });
    const sent = await d.mailer.send({
      ...mail,
      to,
      replyTo: APPEAL_EMAIL,
      idempotencyKey: `takedown-${siteId}-${Date.now()}`,
    });
    return sent.status === 'sent';
  } catch {
    return false;
  }
}

const str = (form: FormData, k: string, max = 300) => {
  const v = form.get(k);
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
};

export async function runAdminAction(
  d: AdminDeps,
  ctx: AdminContext,
  form: FormData,
): Promise<ActionResult> {
  const core = d.core;
  const action = str(form, 'action', 40);
  const id = str(form, 'id', 80);
  const fail = (message: string): ActionResult => ({ ok: false, message });
  const done = async (message: string, detail: unknown = ''): Promise<ActionResult> => {
    await audit(d, ctx, action, id, detail);
    return { ok: true, message };
  };
  if (!id) return fail('Missing target.');
  try {
    switch (action) {
      case 'user.block': {
        const reason = str(form, 'reason');
        if (reason.length < 3) return fail('Give a reason (at least 3 characters).');
        await core.admin.blockAccount(id, reason);
        return done('Account blocked. Sessions and agent connections were ended.', { reason });
      }
      case 'user.unblock':
        await core.admin.unblockAccount(id);
        return done('Account unblocked.');
      case 'user.signout':
        await core.deleteSessionsOf(id);
        return done('All sessions of this account were ended.');
      case 'user.revoke_grant': {
        const grant = str(form, 'grant', 80);
        const ok = await core.admin.revokeAccountGrant(grant);
        return ok
          ? done('Agent connection revoked.', { grant })
          : fail('No such active connection.');
      }
      case 'site.suspend': {
        const reason = str(form, 'reason');
        if (reason.length < 3) return fail('Give a reason (at least 3 characters).');
        const { ownerEmail } = await core.moderation.takeDown(id, reason);
        const notified = ownerEmail ? await notifyTakedown(d, id, ownerEmail, reason) : false;
        const note = !ownerEmail
          ? ''
          : notified
            ? ' The owner was emailed.'
            : ' The owner could not be emailed.';
        return done(`Site suspended. It is no longer served and its tokens were revoked.${note}`, {
          reason,
          notified,
        });
      }
      case 'site.unsuspend':
        await core.moderation.restore(id);
        return done('Site restored. Agents need new tokens (the old ones stay revoked).');
      case 'report.dismiss':
        return (await core.moderation.dismissReport(id))
          ? done('Report dismissed.')
          : fail('No such open report.');
      case 'flag.clear':
        return (await core.moderation.clearFlag(id))
          ? done('Marked as fine. It returns only if something new turns up.')
          : fail('No such open flag.');
      case 'site.rollback': {
        const to = str(form, 'commit', 80);
        const c = await core.rollback(id, {
          toCommitId: to,
          author: 'system',
          message: 'Restored by Eolian staff',
        });
        return done(`Restored. New live version ${c.seq}.`, { to });
      }
      case 'site.revoke_token': {
        const token = str(form, 'token', 80);
        const ok = await core.revokeSiteToken(id, token);
        return ok ? done('Token revoked.', { token }) : fail('No such active token.');
      }
      case 'site.revoke_all_tokens':
        await core.revokeSiteTokens(id);
        return done('All tokens of this site were revoked.');
      case 'limits.save': {
        const values = Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, str(form, f.key, 20)]));
        await core.limits.save(values);
        return done('Limits saved. They apply from the next upload.', values);
      }
      default:
        return fail('Unknown action.');
    }
  } catch (e) {
    if (e instanceof CoreError) return fail(e.message);
    throw e;
  }
}

/** Where to send the browser after an action: the same page with a one-line notice. */
export function noticeUrl(path: string, r: ActionResult): string {
  const u = new URL(path, 'https://x.invalid');
  u.searchParams.set(r.ok ? 'ok' : 'err', r.message);
  return u.pathname + u.search;
}

/** POST handler shared by the admin pages: validate (CSRF, origin), run, redirect with a notice. */
export async function postRedirect(
  request: Request,
  url: URL,
  d: AdminDeps,
  ctx: AdminContext,
): Promise<Response> {
  const form = await readAdminForm(request, d, ctx);
  if (!form) return new Response('Forbidden', { status: 403 });
  const result = await runAdminAction(d, ctx, form);
  return new Response(null, {
    status: 303,
    headers: { location: noticeUrl(url.pathname, result), 'cache-control': 'no-store' },
  });
}
