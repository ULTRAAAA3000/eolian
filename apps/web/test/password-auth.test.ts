import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import type { AuthDeps } from '../src/lib/auth/flow';
import {
  changePassword,
  forgotPassword,
  resetPassword,
  signInWithPassword,
  signUp,
  verifyEmail,
} from '../src/lib/auth/password';
import { verifyTurnstile } from '../src/lib/auth/turnstile';
import type { MailMessage, Mailer } from '../src/lib/waitlist/mailer';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';
const PW = 'correct horse battery';

async function world(opts: { human?: boolean; configured?: boolean } = {}) {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    async send(m) {
      sent.push(m);
      return { status: 'sent' };
    },
  };
  const fetchStub = (async (_url: string, init?: RequestInit) => {
    const token = (init?.body as URLSearchParams).get('response');
    return new Response(JSON.stringify({ success: opts.human !== false && token === 'ok' }));
  }) as unknown as typeof fetch;
  const deps: AuthDeps = {
    core,
    origin: ORIGIN,
    password: opts.configured === false ? undefined : { siteKey: 'sk', secret: 'secret', mailer },
    fetch: fetchStub,
  };
  return { core, deps, sent, db };
}

const post = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'cf-connecting-ip': '5.5.5.5', ...headers },
    body: new URLSearchParams(fields),
  });
const loc = (r: Response) => r.headers.get('location') ?? '';
const tokenIn = (m: MailMessage) => /token=([\w-]+)/.exec(m.text)![1]!;
const cookieHeader = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='))
    .join('; ');

describe('turnstile', () => {
  it('fails closed', async () => {
    const f = (async () => new Response('{"success":true}')) as unknown as typeof fetch;
    expect(await verifyTurnstile({ secret: 's', token: 't', fetchImpl: f })).toBe(true);
    expect(await verifyTurnstile({ secret: 's', token: '', fetchImpl: f })).toBe(false);
    const bad = (async () => new Response('x', { status: 500 })) as unknown as typeof fetch;
    expect(await verifyTurnstile({ secret: 's', token: 't', fetchImpl: bad })).toBe(false);
    const boom = (async () => {
      throw new Error('net');
    }) as unknown as typeof fetch;
    expect(await verifyTurnstile({ secret: 's', token: 't', fetchImpl: boom })).toBe(false);
  });
});

describe('password handlers', () => {
  it('does nothing and says so when Turnstile or mail are not configured', async () => {
    const { deps } = await world({ configured: false });
    const res = await signUp(
      post('/api/auth/password/signup', { email: 'a@b.co', password: PW }),
      deps,
    );
    expect(loc(res)).toBe('/signup?error=not_configured');
    expect(
      loc(
        await signInWithPassword(
          post('/api/auth/password/login', { email: 'a@b.co', password: PW }),
          deps,
        ),
      ),
    ).toBe('/signin?error=not_configured');
  });

  it('rejects cross-origin posts and a failed Turnstile before touching anything', async () => {
    const { deps, core, sent } = await world();
    const cross = post(
      '/api/auth/password/signup',
      { email: 'a@b.co', password: PW },
      { origin: 'https://evil.test' },
    );
    expect((await signUp(cross, deps)).status).toBe(403);
    const noHuman = await signUp(
      post('/api/auth/password/signup', { email: 'a@b.co', password: PW }),
      deps,
    );
    expect(loc(noHuman)).toBe('/signup?error=human');
    expect(sent).toHaveLength(0);
    expect(await core.listSitesForAccount('x')).toEqual([]);
  });

  it('signs up through the emailed link, then signs in, changes the password and signs out others', async () => {
    const { deps, core, sent } = await world();
    const ok = { 'cf-turnstile-response': 'ok' };
    const s = await signUp(
      post('/api/auth/password/signup', { email: 'Ann@Example.com', password: PW, ...ok }),
      deps,
    );
    expect(loc(s)).toBe('/signup?sent=1');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('ann@example.com');
    expect(sent[0]!.subject).toMatch(/Confirm/);

    const v = await verifyEmail(
      post('/api/auth/password/verify', { token: tokenIn(sent[0]!) }),
      deps,
    );
    expect(loc(v)).toBe('/dashboard');
    const sessionCookie = cookieHeader(v);
    expect(
      (await core.accountForSession(/eol_session=([^;]+)/.exec(sessionCookie)![1]))?.email,
    ).toBe('ann@example.com');
    expect(
      loc(await verifyEmail(post('/api/auth/password/verify', { token: tokenIn(sent[0]!) }), deps)),
    ).toBe('/verify?error=link');

    const bad = await signInWithPassword(
      post('/api/auth/password/login', {
        email: 'ann@example.com',
        password: 'nope nope nope',
        ...ok,
      }),
      deps,
    );
    expect(loc(bad)).toBe('/signin?error=wrong');
    const login = await signInWithPassword(
      post('/api/auth/password/login', { email: 'ann@example.com', password: PW, ...ok }),
      deps,
    );
    expect(loc(login)).toBe('/dashboard');
    const cookie = cookieHeader(login);
    expect(login.headers.getSetCookie().join(';')).toMatch(/HttpOnly/);

    const ch = await changePassword(
      post(
        '/api/auth/password/change',
        { current: PW, next: 'a different long passphrase' },
        { cookie },
      ),
      deps,
    );
    expect(loc(ch)).toBe('/dashboard/account?pw=changed');
    expect(await core.accountForSession(/eol_session=([^;]+)/.exec(sessionCookie)![1])).toBeNull();
    expect(
      loc(
        await changePassword(post('/api/auth/password/change', { current: 'x', next: 'y' }), deps),
      ),
    ).toBe('/signin');
  });

  it('sends the same page and a different email when the address already has an account', async () => {
    const { deps, core, sent } = await world();
    await core.upsertAccount({ googleSub: 'g', email: 'gus@example.com' });
    const r = await signUp(
      post('/api/auth/password/signup', {
        email: 'gus@example.com',
        password: PW,
        'cf-turnstile-response': 'ok',
      }),
      deps,
    );
    expect(loc(r)).toBe('/signup?sent=1');
    expect(sent[0]!.subject).toMatch(/already have/);
    expect(sent[0]!.text).not.toMatch(/token=/);
  });

  it('answers forgot-password the same for unknown emails and never leaks which exist', async () => {
    const { deps, core, sent } = await world();
    await core.upsertAccount({ googleSub: 'g', email: 'gus@example.com' });
    const ok = { 'cf-turnstile-response': 'ok' };
    const a = await forgotPassword(
      post('/api/auth/password/forgot', { email: 'ghost@example.com', ...ok }),
      deps,
    );
    const b = await forgotPassword(
      post('/api/auth/password/forgot', { email: 'gus@example.com', ...ok }),
      deps,
    );
    expect(loc(a)).toBe('/forgot?sent=1');
    expect(loc(b)).toBe('/forgot?sent=1');
    expect(sent).toHaveLength(1);
    const token = tokenIn(sent[0]!);
    expect(
      loc(
        await resetPassword(post('/api/auth/password/reset', { token, password: 'short' }), deps),
      ),
    ).toBe(`/reset?token=${token}&error=pw_short`);
    expect(
      loc(
        await resetPassword(
          post('/api/auth/password/reset', { token, password: 'gus has a passphrase' }),
          deps,
        ),
      ),
    ).toBe('/signin?reset=1');
    expect(
      loc(
        await resetPassword(
          post('/api/auth/password/reset', { token, password: 'gus has a passphrase' }),
          deps,
        ),
      ),
    ).toBe('/reset?error=link');
    const login = await signInWithPassword(
      post('/api/auth/password/login', {
        email: 'gus@example.com',
        password: 'gus has a passphrase',
        'cf-turnstile-response': 'ok',
      }),
      deps,
    );
    expect(loc(login)).toBe('/dashboard');
  });

  it('only follows a safe next target and keeps error text out of the URL', async () => {
    const { deps } = await world();
    const r = await signInWithPassword(
      post('/api/auth/password/login', {
        email: 'x@y.co',
        password: PW,
        next: 'https://evil.test/',
        'cf-turnstile-response': 'ok',
      }),
      deps,
    );
    expect(loc(r)).toBe('/signin?error=wrong');
    const r2 = await signInWithPassword(
      post('/api/auth/password/login', {
        email: 'x@y.co',
        password: PW,
        next: '/oauth/authorize?client_id=c',
        'cf-turnstile-response': 'ok',
      }),
      deps,
    );
    expect(loc(r2)).toBe('/signin?error=wrong&next=%2Foauth%2Fauthorize%3Fclient_id%3Dc');
  });
});
