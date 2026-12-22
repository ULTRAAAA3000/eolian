import { describe, expect, it } from 'vitest';
import {
  cleanOrigin,
  internalDashPath,
  isDashPath,
  publicDashPath,
  redirectForHost,
  withPublicDashLinks,
} from '../src/lib/hosts';
import { countedPath } from '../src/lib/visits/paths';

const cfg = { main: 'https://eolian.app', dash: 'https://dash.eolian.app' };
const go = (u: string, c = cfg) => redirectForHost(new URL(u), c);

describe('host split', () => {
  it('knows which paths belong to the account area', () => {
    for (const p of [
      '/dashboard',
      '/dashboard/site_1',
      '/signin',
      '/signup',
      '/forgot',
      '/reset',
      '/verify',
      '/claim',
      '/api/auth/google/start',
      '/api/auth/password/login',
      '/oauth/authorize',
      '/signin/',
    ])
      expect(isDashPath(p), p).toBe(true);
    for (const p of [
      '/',
      '/pricing',
      '/mcp',
      '/mcp/account',
      '/oauth/token',
      '/oauth/register',
      '/.well-known/oauth-authorization-server',
      '/f/x/y',
      '/api/waitlist',
      '/dashboardx',
      '/s/a/',
    ])
      expect(isDashPath(p), p).toBe(false);
  });

  it('moves account pages from the main host to dash, keeping path and query', () => {
    expect(go('https://eolian.app/dashboard/abc?x=1')).toEqual({
      to: 'https://dash.eolian.app/sites/abc?x=1',
      status: 308,
    });
    expect(go('https://eolian.app/oauth/authorize?client_id=c&state=s')?.to).toBe(
      'https://dash.eolian.app/oauth/authorize?client_id=c&state=s',
    );
    expect(go('https://eolian.app/api/auth/google/callback?code=1')?.to).toBe(
      'https://dash.eolian.app/api/auth/google/callback?code=1',
    );
  });

  it('keeps the agent API and the marketing site on the main host', () => {
    for (const p of [
      '/',
      '/pricing',
      '/mcp',
      '/mcp/account',
      '/oauth/token',
      '/oauth/register',
      '/f/s/f',
    ])
      expect(go(`https://eolian.app${p}`)).toBeNull();
  });

  it('sends other paths from dash back to main and its front door to the dashboard', () => {
    expect(go('https://dash.eolian.app/')).toBeNull();
    expect(go('https://dash.eolian.app/pricing?a=1')).toEqual({
      to: 'https://eolian.app/pricing?a=1',
      status: 308,
    });
    expect(go('https://dash.eolian.app/mcp')?.to).toBe('https://eolian.app/mcp');
    expect(go('https://dash.eolian.app/robots.txt')).toBeNull();
  });

  it('drops the /dashboard prefix on the dash host', () => {
    expect(go('https://dash.eolian.app/dashboard')?.to).toBe('https://dash.eolian.app/');
    expect(go('https://dash.eolian.app/dashboard/abc/edit?p=1')?.to).toBe(
      'https://dash.eolian.app/sites/abc/edit?p=1',
    );
    expect(go('https://dash.eolian.app/dashboard/extensions/vane')?.to).toBe(
      'https://dash.eolian.app/extensions/vane',
    );
    expect(go('https://dash.eolian.app/sites/abc')).toBeNull();
    expect(internalDashPath('/')).toBe('/dashboard');
    expect(internalDashPath('/sites/abc/export.tar')).toBe('/dashboard/abc/export.tar');
    expect(internalDashPath('/extensions')).toBe('/dashboard/extensions');
    expect(internalDashPath('/signin')).toBeNull();
    expect(internalDashPath('/account')).toBe('/dashboard/account');
    expect(publicDashPath('/dashboard/account?pw=changed')).toBe('/account?pw=changed');
    expect(publicDashPath('/dashboard?revoked=1')).toBe('/?revoked=1');
    expect(publicDashPath('/dashboard#account')).toBe('/#account');
    expect(publicDashPath('/dashboardx')).toBe('/dashboardx');
  });

  it('rewrites links and redirects, but not visitor text', async () => {
    const dash = 'https://dash.eolian.app';
    const page = await withPublicDashLinks(
      new Response('<a href="/dashboard/a">x</a><p>href=&quot;/dashboard&quot;</p>', {
        headers: { 'content-type': 'text/html' },
      }),
      dash,
    );
    expect(await page.text()).toBe('<a href="/sites/a">x</a><p>href=&quot;/dashboard&quot;</p>');
    const moved = await withPublicDashLinks(
      new Response(null, { status: 303, headers: { location: `${dash}/dashboard?claim=failed` } }),
      dash,
    );
    expect(moved.headers.get('location')).toBe(`${dash}/?claim=failed`);
  });

  it('does nothing without a separate dash origin or on unknown hosts', () => {
    expect(go('https://eolian.app/dashboard', { main: cfg.main, dash: cfg.main })).toBeNull();
    expect(go('https://eolian.test.workers.dev/dashboard')).toBeNull();
    expect(go('http://localhost:4321/signin')).toBeNull();
  });

  it('accepts only clean origins', () => {
    expect(cleanOrigin('https://dash.eolian.app/')).toBe('https://dash.eolian.app');
    expect(cleanOrigin('https://dash.eolian.app/path')).toBe('https://dash.eolian.app');
    expect(cleanOrigin('http://dash.eolian.app')).toBeUndefined();
    expect(cleanOrigin('http://localhost:4321')).toBe('http://localhost:4321');
    expect(cleanOrigin('https://user:pw@x.com')).toBeUndefined();
    expect(cleanOrigin('nonsense')).toBeUndefined();
    expect(cleanOrigin(undefined)).toBeUndefined();
  });
});

describe('visit counter', () => {
  it('is served on both origins, so each page calls its own', () => {
    expect(go('https://eolian.app/api/visit')).toBeNull();
    expect(go('https://dash.eolian.app/api/visit')).toBeNull();
  });

  it('counts public pages and the sign-up page only', () => {
    expect(['/', '/pricing/', '/signup'].map(countedPath)).toEqual(['/', '/pricing', '/signup']);
    for (const p of ['/dashboard/site_1', '/admin', '/signin', '/claim', '/nope'])
      expect(countedPath(p), p).toBeNull();
  });
});
