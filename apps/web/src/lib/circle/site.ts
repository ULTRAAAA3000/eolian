/**
 * Everything under /_circle on a site's own address: sign-in by email link, the member's page,
 * private files, access requests. Run by the serve Worker, so no web-only imports.
 */
import {
  circleEmail as cleanEmail,
  CIRCLE_SESSION_MS,
  privateHeaders,
  type CircleSession,
  type Core,
  type Site,
} from '@eolian/core';
import { clientKey } from '../doctor/rate-limit';
import { pickLang, siteLang, type Lang } from '../slot/lang';
import { circleEmail } from './emails';
import { day, WORDS } from './lang';
import { sendWithin, siteName, type CircleMail } from './mail';
import { emailForm, ENTER_JS, esc, page, PAGE_HEADERS } from './pages';

export interface CircleDeps {
  core: Core;
  /** Null when no mail provider is set up: then nobody can sign in. */
  mail: CircleMail | null;
  /** Public origin of the main site (links to Eolian, the owner's dashboard mail). */
  origin: string;
  dashOrigin?: string;
  /** Lets the answer go out before the mail does, so that timing tells nothing. */
  waitUntil?(p: Promise<unknown>): void;
  now?: () => number;
}

/** What is needed of a site here; the serving Worker reads no more than this. */
export type CircleSiteRef = Pick<Site, 'id' | 'slug' | 'name' | 'accountId' | 'status'>;

const COOKIE = '__Host-eol_circle';
const HOUR = 3_600_000;
const DAY = 86_400_000;
const MAX_BODY = 8_000;

export function cookieToken(request: Request): string | null {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [name, value] = part.split('=');
    if (name?.trim() === COOKIE && value) return value.trim();
  }
  return null;
}

const setCookie = (token: string, maxAge: number) =>
  `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;

/** Who the request is from. Only asked when it carries our cookie. */
export async function viewerOf(core: Core, siteId: string, request: Request) {
  const token = cookieToken(request);
  return token ? await core.circle.session(siteId, token) : null;
}

/** A place on this site to go back to: a path, never another host. */
export function safeTo(value: unknown): string {
  const s = typeof value === 'string' ? value : '';
  // eslint-disable-next-line no-control-regex
  if (!/^\/(?![/\\])[^\\\u0000-\u001f]{0,200}$/.test(s) || s.startsWith('/_circle')) return '/';
  // It ends up in a header, which cannot carry "/уроки" as written.
  return s.replace(/[^\u0021-\u007e]+/g, (x) => encodeURIComponent(x.replace(/\p{Cs}/gu, '')));
}

/** Whether members can sign in to this site: claimed, installed, set up. */
export async function circleOpen(core: Core, site: CircleSiteRef): Promise<boolean> {
  if (site.status !== 'claimed' || !site.accountId) return false;
  const [installed, circle] = await Promise.all([
    core.listExtensionConnections(site.accountId),
    core.circle.get(site.id),
  ]);
  return !!circle && installed.some((c) => c.extensionId === 'circle');
}

async function langOf(core: Core, siteId: string, request: Request): Promise<Lang> {
  return pickLang(
    await siteLang(core, siteId),
    request.headers.get('accept-language')?.split(',')[0],
  );
}

/** Browsers send Origin with every form. A page of another site, or a sibling one, is refused. */
function sameOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  if (origin) return origin === url.origin;
  return request.headers.get('sec-fetch-site') === 'same-origin';
}

async function formOf(request: Request): Promise<URLSearchParams | null> {
  if (!/^application\/x-www-form-urlencoded/i.test(request.headers.get('content-type') ?? ''))
    return null;
  // Never more than the limit is read, whatever the headers claim.
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  if (!request.body) return new URLSearchParams();
  const decoder = new TextDecoder();
  const reader = request.body.getReader();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new URLSearchParams(text + decoder.decode());
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

async function hashed(value: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(d).slice(0, 12), (x) => x.toString(16).padStart(2, '0')).join(
    '',
  );
}

/** One mailbox has many spellings ("ann+1@", and dots at Gmail); a quota must see one. */
const mailbox = (email: string) => {
  const [local = '', domain = ''] = email.split('@');
  const base = local.split('+')[0]!;
  return /^(gmail|googlemail)\.com$/.test(domain)
    ? `${base.replaceAll('.', '')}@gmail.com`
    : `${base}@${domain}`;
};

/** How many links can be asked for: by a visitor, for a mailbox, on a site. */
async function mayMail(d: CircleDeps, siteId: string, email: string, request: Request) {
  const ip = await hashed(clientKey(request));
  const box = `${siteId}:${await hashed(mailbox(email))}`;
  return (
    (await d.core.takeQuota(`cip:${ip}`, 10, HOUR)) &&
    (await d.core.takeQuota(`cipd:${ip}`, 30, DAY)) &&
    // Few from one visitor, more in total: a stranger alone cannot use up a member's links.
    (await d.core.takeQuota(`ctoip:${ip}:${box}`, 5, DAY)) &&
    (await d.core.takeQuota(`cto:${box}`, 15, DAY))
  );
}

async function later(d: CircleDeps, work: () => Promise<unknown>): Promise<void> {
  const p = work().catch((e) => console.error('circle', e instanceof Error ? e.message : e));
  if (d.waitUntil) d.waitUntil(p);
  else await p;
}

const linkTo = (url: URL, token: string) => `${url.origin}/_circle/enter#${token}`;

/** A sign-in link for somebody on the list; silence for everybody else. */
async function mailSignIn(
  d: CircleDeps,
  site: CircleSiteRef,
  url: URL,
  email: string,
  to: string,
  lang: Lang,
): Promise<void> {
  if (!d.mail || !(await d.core.circle.memberByEmail(site.id, email))) return;
  const token = await d.core.circle.createToken(site.id, 'enter', { email, data: { to } });
  const w = WORDS[lang];
  const name = siteName(site.name);
  const message = {
    to: email,
    idempotencyKey: `circle-enter-${token.slice(0, 16)}`,
    ...circleEmail({
      lang,
      site: name,
      origin: d.origin,
      subject: w.signInSubject(name),
      heading: w.signIn,
      lines: [w.signInLine(name)],
      action: w.signIn,
      url: linkTo(url, token),
      small: w.ignore,
    }),
  };
  await sendWithin(d.core, d.mail, site.id, message, 'sign-in');
}

async function tellOwner(d: CircleDeps, site: CircleSiteRef, email: string): Promise<void> {
  if (!d.mail || !site.accountId) return;
  if (!(await d.core.takeQuota(`cown:${site.id}`, 10, DAY))) return;
  const to = await d.core.ownerEmail(site.id);
  if (!to) return;
  const business = siteName(site.name);
  const list = `${d.dashOrigin ?? d.origin}/dashboard/extensions/circle/${site.id}`;
  await sendWithin(d.core, d.mail, site.id, {
    to,
    idempotencyKey: `circle-ask-${site.id}-${Date.now()}`,
    ...circleEmail({
      lang: 'en',
      site: business,
      origin: d.origin,
      subject: `Somebody asks for access to ${business}`,
      heading: 'A request is waiting',
      // The visitor confirmed the address; their words stay in the dashboard.
      lines: [`${email} asks for access to the members area of ${business}.`],
      action: 'Open requests',
      url: list,
    }),
  });
}

const notFound = () => new Response('Not found', { status: 404, headers: PAGE_HEADERS });
const redirect = (to: string, headers: Record<string, string> = {}) =>
  new Response(null, {
    status: 303,
    headers: { location: to, 'cache-control': 'no-store', ...headers },
  });

/**
 * The page shown instead of a closed one. `status` is what core answered: 401 nobody, 403 the
 * wrong person.
 */
export async function gate(
  d: CircleDeps,
  site: CircleSiteRef,
  request: Request,
  status: 401 | 403,
  session: CircleSession | null,
): Promise<Response> {
  const url = new URL(request.url);
  const lang = await langOf(d.core, site.id, request);
  const w = WORDS[lang];
  const open = (await circleOpen(d.core, site)) && !!d.mail;
  const config = (await d.core.circle.get(site.id))?.config;
  const name = siteName(site.name);
  const to = safeTo(url.pathname);
  const ask =
    open && config?.requests
      ? `<p class="small"><a href="/_circle/request">${esc(w.ask)}</a></p>`
      : '';
  const note = config?.note ? `<p class="soft">${esc(config.note)}</p>` : '';
  let body: string;
  const member = session?.member;
  if (member) {
    const ended = member.until !== null && member.until <= (d.now ?? Date.now)();
    body = `<p>${esc(ended ? w.ended(day(member.until!, lang)) : w.notForYou(member.email))}</p>
${note}<p class="small"><a href="/_circle/me">${esc(w.account)}</a> · <a href="/">${esc(w.back)}</a></p>${ask}`;
  } else {
    body = open
      ? `<p class="soft">${esc(w.signInLead)}</p>${note}${emailForm(lang, to)}${ask}`
      : `${note}<p><a href="/">${esc(w.back)}</a></p>`;
  }
  return page({ lang, site: name, title: w.members, body, status });
}

export async function handleCircle(
  d: CircleDeps,
  site: CircleSiteRef,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  if (path === '/_circle/enter.js')
    return new Response(ENTER_JS, {
      headers: {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'public, max-age=3600',
        'x-content-type-options': 'nosniff',
      },
    });
  if (site.status === 'suspended') return notFound();

  const lang = await langOf(d.core, site.id, request);
  const w = WORDS[lang];
  const name = siteName(site.name);
  const view = (title: string, body: string, status = 200, script = false) =>
    page({ lang, site: name, title, body, status, script });
  const back = `<p class="small"><a href="/">${esc(w.back)}</a></p>`;

  // A mail program's one-click unsubscribe posts from nowhere: the secret in the link is enough.
  if (path === '/_circle/unsubscribe') {
    const key = url.searchParams.get('k') ?? '';
    if (method === 'POST')
      return (await d.core.circle.stopNews(site.id, key))
        ? view(w.stopped, back)
        : view(w.expired, back, 410);
    return view(
      w.stopTitle,
      `<p>${esc(w.stopLead)}</p><form method="post" action="/_circle/unsubscribe?k=${encodeURIComponent(key)}"><button>${esc(w.turnOff)}</button></form>${back}`,
    );
  }

  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST')
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST' } });
  if (method === 'POST' && !sameOrigin(request, url))
    return new Response('Forbidden', { status: 403, headers: PAGE_HEADERS });
  const form = method === 'POST' ? await formOf(request) : null;
  // The booking widget asks for its ticket with an empty request, not with a form.
  if (method === 'POST' && !form && path !== '/_circle/ticket')
    return new Response('Bad request', { status: 400 });

  // The secret link: the owner's look-around works even when members cannot sign in.
  if (path === '/_circle/enter') {
    if (method !== 'POST') {
      return view(
        w.enterTitle,
        `<p class="soft">${esc(w.enterLead)}</p><form id="enter" method="post" action="/_circle/enter"><input type="hidden" name="token" value=""><button>${esc(w.enterButton)}</button></form><noscript><p class="bad">JavaScript is needed to sign in.</p></noscript>`,
        200,
        true,
      );
    }
    const found = await d.core.circle.takeToken(
      site.id,
      ['enter', 'request', 'owner'],
      form!.get('token'),
    );
    const again = `<p><a href="/_circle/signin">${esc(w.again)}</a></p>`;
    if (!found) return view(w.expired, again, 410);
    if (found.kind === 'owner') {
      const token = await d.core.circle.createSession(site.id, null);
      return redirect(safeTo(found.data.to), { 'set-cookie': setCookie(token, 3600) });
    }
    if (!(await circleOpen(d.core, site))) return notFound();
    if (found.kind === 'request') {
      const config = (await d.core.circle.get(site.id))!.config;
      if (!config.requests) return notFound();
      const added = await d.core.circle.addRequest(site.id, {
        email: found.email,
        name: found.data.name,
        note: found.data.note,
      });
      if (added) await later(d, () => tellOwner(d, site, found.email));
      return view(w.askedTitle, `<p>${esc(w.askedLead)}</p>${back}`);
    }
    const member = await d.core.circle.memberByEmail(site.id, found.email);
    if (!member) return view(w.expired, again, 410);
    const token = await d.core.circle.createSession(site.id, member.id);
    return redirect(safeTo(found.data.to), {
      'set-cookie': setCookie(token, CIRCLE_SESSION_MS / 1000),
    });
  }

  if (!(await circleOpen(d.core, site))) return notFound();
  const config = (await d.core.circle.get(site.id))!.config;

  if (path === '/_circle/signin') {
    const to = safeTo(method === 'POST' ? form!.get('to') : url.searchParams.get('to'));
    if (method !== 'POST') {
      return view(
        w.signIn,
        `<p class="soft">${esc(w.signInLead)}</p>${emailForm(lang, to)}${config.requests ? `<p class="small"><a href="/_circle/request">${esc(w.ask)}</a></p>` : ''}${back}`,
      );
    }
    const sent = view(w.sentTitle, `<p>${esc(w.sentLead)}</p>${back}`);
    if (form!.get('_gotcha') || !d.mail) return sent;
    let email: string;
    try {
      email = cleanEmail(form!.get('email'));
    } catch {
      return view(w.signIn, emailForm(lang, to), 400);
    }
    if (!(await mayMail(d, site.id, email, request)))
      return view(w.signIn, `<p class="bad">${esc(w.tooMany)}</p>${back}`, 429);
    // Who is on the list is looked up after the answer has gone: its timing tells nothing.
    await later(d, () => mailSignIn(d, site, url, email, to, lang));
    return sent;
  }

  if (path === '/_circle/request') {
    if (!config.requests) return notFound();
    const formHtml = `<p class="soft">${esc(w.askLead)}</p>
<form method="post" action="/_circle/request">
<input class="hp" name="_gotcha" tabindex="-1" autocomplete="off" aria-hidden="true">
<label for="name">${esc(w.name)}</label><input id="name" type="text" name="name" required maxlength="80" autocomplete="name">
<label for="email">${esc(w.email)}</label><input id="email" type="email" name="email" required maxlength="254" autocomplete="email">
<label for="note">${esc(w.why)}</label><textarea id="note" name="note" maxlength="500"></textarea>
<label class="check"><input type="checkbox" name="consent" value="yes" required><span>${esc(w.consent(name))}</span></label>
<button>${esc(w.askSend)}</button></form>${back}`;
    if (method !== 'POST') return view(w.ask, formHtml);
    const sent = view(w.sentTitle, `<p>${esc(w.sentLead)}</p>${back}`);
    if (form!.get('_gotcha') || !d.mail) return sent;
    let email: string;
    try {
      email = cleanEmail(form!.get('email'));
    } catch {
      return view(w.ask, formHtml, 400);
    }
    if (form!.get('consent') !== 'yes') return view(w.ask, formHtml, 400);
    if (!(await mayMail(d, site.id, email, request)))
      return view(w.ask, `<p class="bad">${esc(w.tooMany)}</p>${back}`, 429);
    const data = { name: form!.get('name') ?? '', note: form!.get('note') ?? '' };
    await later(d, async () => {
      // Somebody already on the list gets a sign-in link; the page says the same either way.
      if (await d.core.circle.memberByEmail(site.id, email))
        return mailSignIn(d, site, url, email, '/', lang);
      const token = await d.core.circle.createToken(site.id, 'request', { email, data });
      await sendWithin(d.core, d.mail!, site.id, {
        to: email,
        idempotencyKey: `circle-request-${token.slice(0, 16)}`,
        ...circleEmail({
          lang,
          site: name,
          origin: d.origin,
          subject: w.askSubject(name),
          heading: w.ask,
          lines: [w.askLine(name)],
          action: w.confirmButton,
          url: linkTo(url, token),
          small: w.ignore,
        }),
      });
    });
    return sent;
  }

  const session = await viewerOf(d.core, site.id, request);

  if (path === '/_circle/ticket') {
    // Proof for a members-only booking; only a current member of this site gets one.
    const member = session?.member;
    const current = member && session!.viewer.kind === 'member';
    if (method !== 'POST' || !current)
      return new Response('{"ok":false}', {
        status: 401,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    const ticket = await d.core.circle.createToken(site.id, 'ticket', { email: member.email });
    return new Response(JSON.stringify({ ok: true, ticket, email: member.email }), {
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }

  if (path === '/_circle/signout') {
    if (method !== 'POST') return redirect('/_circle/me');
    await d.core.circle.endSession(site.id, cookieToken(request));
    return redirect('/', { 'set-cookie': setCookie('', 0) });
  }

  if (!session) return redirect('/_circle/signin?to=/');

  const file = /^\/_circle\/files\/([\w-]{1,60})$/.exec(path);
  if (file) {
    // Only its own person: not the owner's look-around, whose cookie scripts of the site could use.
    const member = session.member;
    const found =
      member &&
      session.viewer.kind === 'member' &&
      (await d.core.circle.readFile(site.id, member.id, file[1]!));
    if (!found) return notFound();
    return new Response(found.bytes as BodyInit, {
      headers: privateHeaders({
        'content-type': found.file.type,
        // Saved, never opened as a page of the site.
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(found.file.name)}`,
        'content-length': String(found.bytes.byteLength),
        'x-content-type-options': 'nosniff',
        'content-security-policy': 'sandbox',
      }) as HeadersInit,
    });
  }

  if (path === '/_circle/me') {
    const member = session.member;
    if (!member) return redirect('/');
    if (method === 'POST') {
      const action = form!.get('action');
      if (action === 'news')
        await d.core.circle.setNews(site.id, member.id, form!.get('on') === '1');
      if (action === 'delete' && form!.get('confirm') === 'yes') {
        await d.core.circle.removeMember(site.id, member.id);
        return page({
          lang,
          site: name,
          title: w.removed,
          body: back,
          headers: { 'set-cookie': setCookie('', 0) },
        });
      }
      return redirect('/_circle/me');
    }
    const files =
      session.viewer.kind === 'member' ? await d.core.circle.listFiles(site.id, member.id) : [];
    const groups = config.groups.filter((g) => member.groups.includes(g.id)).map((g) => g.name);
    const ended = session.viewer.kind !== 'member';
    const size = (n: number) =>
      n >= 1_000_000
        ? `${(n / 1_000_000).toFixed(1)} MB`
        : `${Math.max(1, Math.round(n / 1000))} kB`;
    return view(
      w.account,
      `${ended && member.until ? `<p class="bad">${esc(w.ended(day(member.until, lang)))}</p>` : ''}
<dl><dt>${esc(w.name)}</dt><dd>${esc(member.name || '—')}</dd><dt>${esc(w.email)}</dt><dd>${esc(member.email)}</dd>
<dt>${esc(w.groups)}</dt><dd>${esc(groups.join(', ') || '—')}</dd>
<dt>${esc(w.until)}</dt><dd>${esc(member.until ? day(member.until, lang) : w.noEnd)}</dd></dl>
<h2>${esc(w.files)}</h2>
${files.length ? `<ul>${files.map((f) => `<li><a href="/_circle/files/${esc(f.id)}">${esc(f.name)}</a><span>${size(f.size)}</span></li>`).join('')}</ul>` : `<p class="soft">${esc(w.noFiles)}</p>`}
<h2>${esc(w.news)}</h2>
<p class="soft">${esc(member.news ? w.newsOn : w.newsOff)}</p>
<form method="post" action="/_circle/me"><input type="hidden" name="action" value="news"><input type="hidden" name="on" value="${member.news ? '0' : '1'}"><button class="quiet">${esc(member.news ? w.turnOff : w.turnOn)}</button></form>
<h2>${esc(w.signOut)}</h2>
<form method="post" action="/_circle/signout"><button class="quiet">${esc(w.signOut)}</button></form>
<h2>${esc(w.remove)}</h2>
<p class="soft small">${esc(w.removeLead)}</p>
<form method="post" action="/_circle/me"><input type="hidden" name="action" value="delete"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>${esc(w.removeConfirm)}</span></label><button class="quiet">${esc(w.remove)}</button></form>
${back}`,
    );
  }

  return notFound();
}
