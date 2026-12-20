import { describe, expect, it } from 'vitest';
import { baselineHeaders, withBaseline } from '../src/lib/security-headers';

describe('security: framing protection', () => {
  it.each(['/oauth/authorize', '/dashboard', '/dashboard/site_1', '/signin', '/', '/admin'])(
    'forbids framing %s',
    (p) => {
      const h = baselineHeaders(p, true);
      expect(h['x-frame-options']).toBe('DENY');
      expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    },
  );

  it.each(['/s/demo/', '/f/demo/contact', '/mcp', '/oauth/token', '/api/doctor'])(
    'leaves %s embeddable and callable',
    (p) => expect(baselineHeaders(p, true)['x-frame-options']).toBeUndefined(),
  );

  it('keeps what a route already chose', () => {
    const res = withBaseline(
      new Response('x', { headers: { 'content-security-policy': 'sandbox' } }),
      '/s/a/',
      true,
    );
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
    expect(res.headers.get('strict-transport-security')).toContain('max-age');
  });
});
