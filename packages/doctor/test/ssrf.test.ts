import { describe, expect, it } from 'vitest';
import { isPublicIp, safeFetch, assertSafeUrl, BlockedTargetError } from '../src/ssrf';

describe('isPublicIp', () => {
  it.each([
    '8.8.8.8',
    '93.184.216.34',
    '1.1.1.1',
    '2606:4700:4700::1111',
    '2a00:1450:4001:81b::200e',
    '172.32.0.1',
    '100.63.255.255',
  ])('allows %s', (ip) => expect(isPublicIp(ip)).toBe(true));

  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '255.255.255.255',
    '224.0.0.1',
    '198.18.0.1',
    '203.0.113.5',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::a00:1',
    '2002:c0a8:101::1',
    '2001:db8::1',
    'not-an-ip',
    '999.1.1.1',
  ])('blocks %s', (ip) => expect(isPublicIp(ip)).toBe(false));
});

describe('assertSafeUrl', () => {
  const resolvePublic = async () => ['93.184.216.34'];
  const resolvePrivate = async () => ['93.184.216.34', '10.0.0.5'];

  it('rejects non-http schemes, odd ports and credentials', async () => {
    await expect(assertSafeUrl(new URL('file:///etc/passwd'), resolvePublic)).rejects.toThrow(
      BlockedTargetError,
    );
    await expect(assertSafeUrl(new URL('http://example.com:8080/'), resolvePublic)).rejects.toThrow(
      /Port/,
    );
    await expect(
      assertSafeUrl(new URL('http://user:pw@example.com/'), resolvePublic),
    ).rejects.toThrow(/Credentials/);
  });
  it('rejects IP literals that are private, accepts public ones', async () => {
    await expect(assertSafeUrl(new URL('http://127.0.0.1/'), resolvePublic)).rejects.toThrow(
      BlockedTargetError,
    );
    await expect(assertSafeUrl(new URL('http://[::1]/'), resolvePublic)).rejects.toThrow(
      BlockedTargetError,
    );
    await expect(
      assertSafeUrl(new URL('http://169.254.169.254/latest/meta-data'), resolvePublic),
    ).rejects.toThrow(BlockedTargetError);
    await expect(assertSafeUrl(new URL('http://8.8.8.8/'), resolvePublic)).resolves.toBeUndefined();
  });
  it('rejects hosts that resolve to any private address', async () => {
    await expect(assertSafeUrl(new URL('http://evil.example/'), resolvePrivate)).rejects.toThrow(
      /non-public/,
    );
    await expect(assertSafeUrl(new URL('http://localhost/'), resolvePublic)).rejects.toThrow(
      BlockedTargetError,
    );
  });
});

describe('safeFetch', () => {
  const resolve = async (h: string) =>
    h === 'internal.example' ? ['10.0.0.1'] : ['93.184.216.34'];
  const mk = (routes: Record<string, () => Response | Promise<Response>>): typeof fetch =>
    (async (url: string) => {
      const r = routes[url];
      if (!r) throw new TypeError('connect ECONNREFUSED');
      return r();
    }) as unknown as typeof fetch;

  it('blocks a redirect into a private network and reports the hops so far', async () => {
    const f = mk({
      'http://a.example/': () =>
        new Response(null, { status: 302, headers: { location: 'http://internal.example/admin' } }),
    });
    const r = await safeFetch('http://a.example/', { fetch: f, resolve });
    expect(r.error?.kind).toBe('blocked');
    expect(r.hops).toHaveLength(1);
    expect(r.final).toBeUndefined();
  });

  it('blocks redirect to metadata IP literal', async () => {
    const f = mk({
      'http://a.example/': () =>
        new Response(null, { status: 301, headers: { location: 'http://169.254.169.254/' } }),
    });
    const r = await safeFetch('http://a.example/', { fetch: f, resolve });
    expect(r.error?.kind).toBe('blocked');
  });

  it('follows normal redirects and returns the final body', async () => {
    const f = mk({
      'http://a.example/': () =>
        new Response(null, { status: 301, headers: { location: 'https://a.example/' } }),
      'https://a.example/': () => new Response('hello', { status: 200 }),
    });
    const r = await safeFetch('http://a.example/', { fetch: f, resolve });
    expect(r.error).toBeUndefined();
    expect(r.final?.body).toBe('hello');
    expect(r.hops.map((h) => h.status)).toEqual([301, 200]);
  });

  it('detects redirect loops and enforces the hop limit', async () => {
    const loop = mk({
      'http://a.example/': () =>
        new Response(null, { status: 301, headers: { location: 'http://a.example/b' } }),
      'http://a.example/b': () =>
        new Response(null, { status: 301, headers: { location: 'http://a.example/' } }),
    });
    expect((await safeFetch('http://a.example/', { fetch: loop, resolve })).error?.kind).toBe(
      'redirect_loop',
    );

    let n = 0;
    const endless = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: `http://a.example/${++n}` },
      })) as unknown as typeof fetch;
    const r = await safeFetch('http://a.example/', {
      fetch: endless,
      resolve,
      limits: { maxRedirects: 3 },
    });
    expect(r.error?.kind).toBe('too_many_redirects');
  });

  it('caps the response size', async () => {
    const big = 'x'.repeat(100_000);
    const f = mk({ 'http://a.example/': () => new Response(big) });
    const r = await safeFetch('http://a.example/', {
      fetch: f,
      resolve,
      limits: { maxBytes: 1000 },
    });
    expect(r.final?.body.length).toBe(1000);
  });

  it('times out slow servers', async () => {
    const slow = ((_: string, init: RequestInit) =>
      new Promise((_res, rej) => {
        init.signal!.addEventListener('abort', () =>
          rej(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      })) as unknown as typeof fetch;
    const r = await safeFetch('http://a.example/', {
      fetch: slow,
      resolve,
      limits: { timeoutMs: 30 },
    });
    expect(r.error?.kind).toBe('timeout');
  });

  it('classifies TLS and connection failures', async () => {
    const tls = (async () => {
      throw new TypeError('SSL handshake failed: certificate has expired');
    }) as unknown as typeof fetch;
    expect((await safeFetch('https://a.example/', { fetch: tls, resolve })).error?.kind).toBe(
      'tls',
    );
    expect((await safeFetch('https://a.example/', { fetch: mk({}), resolve })).error?.kind).toBe(
      'connect',
    );
  });

  it('reports dns failure when the host does not resolve', async () => {
    const r = await safeFetch('http://nx.example/', { fetch: mk({}), resolve: async () => [] });
    expect(r.error?.kind).toBe('dns');
  });

  it('never calls fetch for a blocked first URL', async () => {
    let called = false;
    const f = (async () => ((called = true), new Response('x'))) as unknown as typeof fetch;
    const r = await safeFetch('http://internal.example/', { fetch: f, resolve });
    expect(r.error?.kind).toBe('blocked');
    expect(called).toBe(false);
  });
});
