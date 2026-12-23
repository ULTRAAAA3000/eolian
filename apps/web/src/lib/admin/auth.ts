import { capped, SMALL_FORM } from '../body';
import type { Mailer } from '../waitlist/mailer';
import type { AdminSession, Core } from '@eolian/core';
import { clearCookie, isSameOrigin, parseCookies, setCookie } from '../auth/cookies';
import { safeEqual } from '../waitlist/tokens';
import type { AdminConfig } from './config';
import { hmacHex, verifyPassword, verifyTotp } from './crypto';
import { verifyTurnstile } from './turnstile';

/**
 * Sign-in, session guard, CSRF and audit for the owner admin panel. Free of Astro so it is
 * tested with plain Requests. See docs/admin.md for the threat model.
 */

export interface AdminDeps {
  core: Core;
  config: AdminConfig;
  /** Public origin, e.g. https://eolian.app. */
  origin: string;
  /** Used to tell an owner that their site was switched off. Unset: no notice is sent. */
  mailer?: Mailer;
  fetch?: typeof fetch;
  now?: () => number;
}

const COOKIE_SECURE = '__Host-eol_admin';
const COOKIE_PLAIN = 'eol_admin'; // http://localhost only
export const TURNSTILE_ACTION = 'admin_login';

/** Failed attempts allowed before the sign-in form refuses to even look at credentials. */
export const LIMITS = {
  perIp: { max: 5, windowMs: 15 * 60_000 },
  global: { max: 40, windowMs: 60 * 60_000 },
};

export type LoginError = 'invalid' | 'locked' | 'bot' | 'origin';

const isHttps = (d: AdminDeps) => d.origin.startsWith('https://');
const cookieName = (d: AdminDeps) => (isHttps(d) ? COOKIE_SECURE : COOKIE_PLAIN);

export const clientIp = (r: Request) => r.headers.get('cf-connecting-ip') ?? 'unknown';

/** Keyed hash of the client IP: patterns are visible in the audit log, addresses are not stored. */
export async function ipHashOf(d: AdminDeps, request: Request): Promise<string> {
  return (await hmacHex(d.config.sessionSecret, `ip:${clientIp(request)}`)).slice(0, 16);
}

function redirect(to: string, cookies: string[] = []): Response {
  const h = new Headers({ location: to, 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 303, headers: h });
}

const loginRedirect = (e: LoginError, cookies: string[] = []) =>
  redirect(`/admin/login?e=${e}`, cookies);

/** POST /admin/login */
export async function handleLogin(request: Request, d: AdminDeps): Promise<Response> {
  if (request.method !== 'POST') return redirect('/admin/login');
  const store = d.core.admin;
  const ipHash = await ipHashOf(d, request);
  const ipKey = `ip:${ipHash}`;
  if (!isSameOrigin(request, d.origin)) return loginRedirect('origin');

  // 1. Throttle first, before any expensive work or any credential comparison.
  const [ipFails, globalFails] = await Promise.all([
    store.count(ipKey, LIMITS.perIp.windowMs),
    store.count('global', LIMITS.global.windowMs),
  ]);
  if (ipFails >= LIMITS.perIp.max || globalFails >= LIMITS.global.max) {
    if (ipFails === LIMITS.perIp.max || globalFails === LIMITS.global.max) {
      await store.audit('login.locked', '', { ipFails, globalFails }, ipHash);
    }
    return loginRedirect('locked');
  }

  // A failed bot check says nothing about the owner's password, so it only counts against the
  // sender's address. Otherwise anyone could trip the global lock from a few addresses without
  // solving a single challenge and keep the real owner out of the panel (audit F-03).
  const fail = async (reason: string, e: LoginError = 'invalid') => {
    await Promise.all([
      store.hit(ipKey, LIMITS.perIp.windowMs),
      e === 'bot' ? undefined : store.hit('global', LIMITS.global.windowMs),
      store.audit('login.failed', '', reason, ipHash),
    ]);
    return loginRedirect(e);
  };

  let form: FormData;
  try {
    form = await (await capped(request, SMALL_FORM))!.formData();
  } catch {
    return fail('bad_form');
  }
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === 'string' ? v : '';
  };

  // 2. Bot check.
  const human = await verifyTurnstile({
    secretKey: d.config.turnstile.secretKey,
    token: field('cf-turnstile-response'),
    remoteIp: clientIp(request),
    action: TURNSTILE_ACTION,
    hostname: new URL(d.origin).hostname,
    fetch: d.fetch,
  });
  if (!human) return fail('turnstile', 'bot');

  // 3. Credentials. Both comparisons always run, so neither timing nor message says which
  //    half was wrong.
  const username = field('username').trim().slice(0, 200);
  const [userOk, passOk] = await Promise.all([
    hmacHex(d.config.sessionSecret, `user:${username}`).then(async (a) =>
      safeEqual(a, await hmacHex(d.config.sessionSecret, `user:${d.config.username}`)),
    ),
    verifyPassword(field('password'), d.config.passwordHash),
  ]);
  if (!userOk || !passOk) return fail('credentials');

  // 4. Second factor, one use per code.
  if (d.config.totpSecret) {
    const now = d.now?.() ?? Date.now();
    const step = await verifyTotp(d.config.totpSecret, field('code').replace(/\s/g, ''), now);
    if (step === null) return fail('totp');
    if (!(await store.claimOnce(`totp:${step}`))) return fail('totp_replay');
  }

  const { token, expiresAt } = await store.createSession({
    ipHash,
    userAgent: request.headers.get('user-agent') ?? '',
  });
  await store.audit('login.ok', '', '', ipHash);
  await store.cleanup().catch(() => {});
  const cookie = setCookie(cookieName(d), token, {
    path: '/',
    sameSite: 'Strict',
    secure: isHttps(d),
    maxAgeSeconds: (expiresAt - (d.now?.() ?? Date.now())) / 1000,
  });
  return redirect('/admin', [cookie]);
}

export interface AdminContext {
  session: AdminSession;
  /** Hidden `_csrf` value for every form on a page. */
  csrf: string;
  ipHash: string;
}

/** The signed-in admin for this request, or null. */
export async function adminFromRequest(
  request: Request,
  d: AdminDeps,
): Promise<AdminContext | null> {
  const token = parseCookies(request.headers.get('cookie'))[cookieName(d)];
  const session = await d.core.admin.sessionFor(token);
  if (!session) return null;
  return {
    session,
    csrf: await hmacHex(d.config.sessionSecret, `csrf:${session.id}`),
    ipHash: await ipHashOf(d, request),
  };
}

/**
 * Gate for every state-changing admin request: POST, same origin, valid CSRF token.
 * Returns the parsed form on success so the caller does not read the body twice.
 */
export async function readAdminForm(
  request: Request,
  d: AdminDeps,
  ctx: AdminContext,
): Promise<FormData | null> {
  if (request.method !== 'POST' || !isSameOrigin(request, d.origin)) return null;
  let form: FormData;
  try {
    form = await (await capped(request, SMALL_FORM))!.formData();
  } catch {
    return null;
  }
  const sent = form.get('_csrf');
  return typeof sent === 'string' && safeEqual(sent, ctx.csrf) ? form : null;
}

/** Records an admin action. Call it for every write the panel performs. */
export function audit(
  d: AdminDeps,
  ctx: AdminContext,
  action: string,
  target = '',
  detail: unknown = '',
): Promise<void> {
  return d.core.admin.audit(action, target, detail, ctx.ipHash);
}

/** POST /admin/logout. A form field `all=1` also ends every other session. */
export async function handleLogout(
  request: Request,
  d: AdminDeps,
  ctx: AdminContext,
): Promise<Response> {
  const form = await readAdminForm(request, d, ctx);
  if (!form) return new Response('Forbidden', { status: 403 });
  const all = form.get('all') === '1';
  const clear = clearCookie(cookieName(d), {
    path: '/',
    sameSite: 'Strict',
    secure: isHttps(d),
  });
  if (all) {
    const n = await d.core.admin.deleteAllSessions();
    await audit(d, ctx, 'session.revoke_all', '', { removed: n });
  } else {
    const token = parseCookies(request.headers.get('cookie'))[cookieName(d)];
    if (token) await d.core.admin.deleteSession(token);
    await audit(d, ctx, 'logout');
  }
  return redirect('/admin/login', [clear]);
}
