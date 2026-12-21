import { describe, expect, it } from 'vitest';
import { cleanOrigin, isDashHome, isDashPath, redirectForHost } from '../src/lib/hosts';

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
      to: 'https://dash.eolian.app/dashboard/abc?x=1',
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

  it('serves the dashboard at the root of dash and retires /dashboard', () => {
    const at = (u: string) => isDashHome(new URL(u), cfg);
    expect(at('https://dash.eolian.app/')).toBe(true);
    expect(at('https://dash.eolian.app/signin')).toBe(false);
    expect(at('https://eolian.app/')).toBe(false);
    expect(isDashHome(new URL('https://eolian.app/'), { main: cfg.main, dash: cfg.main })).toBe(
      false,
    );
    expect(go('https://dash.eolian.app/')).toBeNull();
    expect(go('https://dash.eolian.app/dashboard')).toEqual({
      to: 'https://dash.eolian.app/',
      status: 308,
    });
    expect(go('https://dash.eolian.app/dashboard/?pw=changed')?.to).toBe(
      'https://dash.eolian.app/?pw=changed',
    );
    expect(go('https://eolian.app/dashboard?claim=failed')?.to).toBe(
      'https://dash.eolian.app/?claim=failed',
    );
    expect(go('https://dash.eolian.app/dashboard/site_1')).toBeNull();
  });

  it('sends other paths from dash back to main', () => {
    expect(go('https://dash.eolian.app/pricing?a=1')).toEqual({
      to: 'https://eolian.app/pricing?a=1',
      status: 308,
    });
    expect(go('https://dash.eolian.app/mcp')?.to).toBe('https://eolian.app/mcp');
    expect(go('https://dash.eolian.app/robots.txt')).toBeNull();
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
