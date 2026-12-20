import { CoreError, type Account } from '@eolian/core';
import { clearCookie, isSameOrigin, parseCookies, setCookie } from './cookies';
import { dashOf, redirect, secure, SESSION_COOKIE, type AuthDeps } from './flow';
import { renderExistsEmail, renderResetEmail, renderVerifyEmail } from './password-emails';
import { verifyTurnstile } from './turnstile';

/**
 * Email + password handlers (plain Request in, Response out, like flow.ts). Every one of them:
 *  - works only when Turnstile and the mailer are configured (otherwise it redirects with a
 *    clear "not switched on" code and does nothing);
 *  - accepts only same-origin form posts;
 *  - answers identically whether or not an email has an account, so the forms cannot be used to
 *    find out who is registered;
 *  - reports problems as short codes in the query string, never as free text.
 */

const CLAIM_COOKIE = 'eol_claim';
const NEXT_RE = /^\/oauth\/authorize\?[\x21-\x7e]*$/;

const clientIp = (r: Request) => r.headers.get('cf-connecting-ip');

/** Maps a core error to a code that the pages know how to explain. */
export function errorCode(e: unknown): string {
  if (!(e instanceof CoreError)) throw e;
  if (e.code === 'limit') return 'limit';
  const m = e.message;
  if (/at least/.test(m)) return 'pw_short';
  if (/at most/.test(m)) return 'pw_long';
  if (/easy to guess/.test(m)) return 'pw_common';
  if (/must not be your email/.test(m)) return 'pw_email';
  if (/valid email/.test(m)) return 'bad_email';
  if (/Wrong email or password/.test(m)) return 'wrong';
  if (/current password/.test(m)) return 'wrong_current';
  if (/no password yet/.test(m)) return 'no_password';
  if (/expired or was already used/.test(m)) return 'link';
  if (e.code === 'conflict') return 'exists';
  return 'failed';
}

const safeNext = (v: FormDataEntryValue | null) =>
  typeof v === 'string' && NEXT_RE.test(v) ? v : undefined;
const q = (params: Record<string, string | undefined>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : '';
};

interface Guarded {
  form: FormData;
  ip: string | null;
  pw: NonNullable<AuthDeps['password']>;
}

/** Common checks. Returns a Response to send back, or the parsed form. */
async function guard(
  request: Request,
  d: AuthDeps,
  page: string,
  opts: { turnstile: boolean },
): Promise<Response | Guarded> {
  if (!d.password) return redirect(`${page}?error=not_configured`);
  if (request.method !== 'POST' || !isSameOrigin(request, dashOf(d)))
    return new Response('Forbidden', { status: 403 });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirect(`${page}?error=failed`);
  }
  const ip = clientIp(request);
  if (opts.turnstile) {
    const human = await verifyTurnstile({
      secret: d.password.secret,
      token: String(form.get('cf-turnstile-response') ?? ''),
      ip,
      fetchImpl: d.fetch,
    });
    if (!human)
      return redirect(`${page}${q({ error: 'human', next: safeNext(form.get('next')) })}`);
  }
  return { form, ip, pw: d.password };
}

async function startSession(
  d: AuthDeps,
  request: Request,
  account: Account,
  next: string | undefined,
  claim: string | undefined,
): Promise<Response> {
  const session = await d.core.createSession(account.id);
  const cookies = [
    clearCookie(CLAIM_COOKIE, { path: '/api/auth', secure: secure(d) }),
    setCookie(SESSION_COOKIE, session.token, {
      maxAgeSeconds: (session.expiresAt - (d.now ?? Date.now)()) / 1000,
      secure: secure(d),
    }),
  ];
  const code = claim ?? parseCookies(request.headers.get('cookie'))[CLAIM_COOKIE];
  if (code) {
    try {
      const site = await d.core.claimSite(code, account.id);
      return redirect(`/dashboard/${site.id}?claimed=1`, cookies);
    } catch {
      return redirect('/dashboard?claim=failed', cookies);
    }
  }
  return redirect(next ?? '/dashboard', cookies);
}

/** POST /api/auth/password/signup */
export async function signUp(request: Request, d: AuthDeps): Promise<Response> {
  const g = await guard(request, d, '/signup', { turnstile: true });
  if (g instanceof Response) return g;
  const next = safeNext(g.form.get('next'));
  const claim = String(g.form.get('claim') ?? '');
  try {
    const r = await d.core.beginSignup({
      email: g.form.get('email'),
      password: g.form.get('password'),
      ip: g.ip,
    });
    const siteUrl = d.origin;
    const mail =
      r.status === 'sent'
        ? renderVerifyEmail({
            url: `${dashOf(d)}/verify?token=${encodeURIComponent(r.token)}`,
            siteUrl,
          })
        : renderExistsEmail({
            signInUrl: `${dashOf(d)}/signin`,
            forgotUrl: `${dashOf(d)}/forgot`,
            siteUrl,
          });
    const sent = await g.pw.mailer.send({
      ...mail,
      to: r.email,
      idempotencyKey: `signup-${r.status === 'sent' ? r.token.slice(4, 24) : `${r.email}-${Math.floor(Date.now() / 3.6e6)}`}`,
    });
    if (sent.status !== 'sent') return redirect('/signup?error=mail');
  } catch (e) {
    return redirect(`/signup${q({ error: errorCode(e), next })}`);
  }
  const cookies =
    claim && /^clm_[\w-]{20,80}$/.test(claim)
      ? [
          setCookie(CLAIM_COOKIE, claim, {
            path: '/api/auth',
            maxAgeSeconds: 3600,
            secure: secure(d),
          }),
        ]
      : [];
  return redirect('/signup?sent=1', cookies);
}

/** POST /api/auth/password/verify (the confirm button on /verify) */
export async function verifyEmail(request: Request, d: AuthDeps): Promise<Response> {
  const g = await guard(request, d, '/verify', { turnstile: false });
  if (g instanceof Response) return g;
  try {
    const account = await d.core.completeSignup(String(g.form.get('token') ?? ''));
    return await startSession(d, request, account, undefined, undefined);
  } catch (e) {
    return redirect(`/verify?error=${errorCode(e)}`);
  }
}

/** POST /api/auth/password/login */
export async function signInWithPassword(request: Request, d: AuthDeps): Promise<Response> {
  const g = await guard(request, d, '/signin', { turnstile: true });
  if (g instanceof Response) return g;
  const next = safeNext(g.form.get('next'));
  const claim = String(g.form.get('claim') ?? '');
  try {
    const account = await d.core.loginWithPassword({
      email: g.form.get('email'),
      password: g.form.get('password'),
      ip: g.ip,
    });
    return await startSession(
      d,
      request,
      account,
      next,
      /^clm_[\w-]{20,80}$/.test(claim) ? claim : undefined,
    );
  } catch (e) {
    return redirect(`/signin${q({ error: errorCode(e), next })}`);
  }
}

/** POST /api/auth/password/forgot */
export async function forgotPassword(request: Request, d: AuthDeps): Promise<Response> {
  const g = await guard(request, d, '/forgot', { turnstile: true });
  if (g instanceof Response) return g;
  try {
    const r = await d.core.beginReset({ email: g.form.get('email'), ip: g.ip });
    if (r) {
      const mail = renderResetEmail({
        url: `${dashOf(d)}/reset?token=${encodeURIComponent(r.token)}`,
        siteUrl: d.origin,
      });
      const sent = await g.pw.mailer.send({
        ...mail,
        to: r.email,
        idempotencyKey: `reset-${r.token.slice(4, 24)}`,
      });
      if (sent.status !== 'sent') return redirect('/forgot?error=mail');
    }
  } catch (e) {
    return redirect(`/forgot?error=${errorCode(e)}`);
  }
  return redirect('/forgot?sent=1');
}

/** POST /api/auth/password/reset */
export async function resetPassword(request: Request, d: AuthDeps): Promise<Response> {
  const g = await guard(request, d, '/reset', { turnstile: false });
  if (g instanceof Response) return g;
  const token = String(g.form.get('token') ?? '');
  try {
    await d.core.completeReset(token, g.form.get('password'));
  } catch (e) {
    const code = errorCode(e);
    return redirect(`/reset${q({ token: code === 'link' ? undefined : token, error: code })}`);
  }
  return redirect('/signin?reset=1');
}

/** POST /api/auth/password/change (signed in) */
export async function changePassword(request: Request, d: AuthDeps): Promise<Response> {
  if (request.method !== 'POST' || !isSameOrigin(request, dashOf(d)))
    return new Response('Forbidden', { status: 403 });
  const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  const account = await d.core.accountForSession(token);
  if (!account) return redirect('/signin');
  const form = await request.formData().catch(() => null);
  if (!form) return redirect('/dashboard?pw=failed');
  try {
    await d.core.changePassword({
      accountId: account.id,
      current: form.get('current'),
      next: form.get('next'),
      keepSessionToken: token,
    });
  } catch (e) {
    return redirect(`/dashboard?pw=${errorCode(e)}`);
  }
  return redirect('/dashboard?pw=changed');
}
