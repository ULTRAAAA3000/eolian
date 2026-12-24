import { resetRdapCache } from '../src/observe/rdap';
import type { RecordType } from '../src/types';

const TYPE_CODES: Record<RecordType, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  CAA: 257,
};

export interface MockSite {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  /** Throw this error instead of responding. */
  error?: Error;
}

export interface World {
  /** "name|TYPE" -> raw DoH answer data (as a resolver would return it). */
  dns: Record<string, string[]>;
  /** domain -> RDAP JSON (or 404 if absent). */
  rdap: Record<string, unknown>;
  rdapDown?: boolean;
  /** exact URL -> response. Missing URL => connection error. */
  sites: Record<string, MockSite>;
  calls: string[];
  /** Answer "Accept: text/markdown" with Markdown. */
  markdown?: boolean;
}

export function dnsKey(name: string, type: RecordType) {
  return `${name}|${type}`;
}

export function makeFetch(world: World): typeof fetch {
  resetRdapCache();
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    world.calls.push(url);
    const u = new URL(url);

    if (u.hostname === 'cloudflare-dns.com' || u.hostname === 'dns.google') {
      const name = u.searchParams.get('name')!.toLowerCase();
      const type = u.searchParams.get('type') as RecordType;
      const data = world.dns[dnsKey(name, type)] ?? [];
      const body = {
        Status: 0,
        Answer: data.map((d) => ({ name, type: TYPE_CODES[type], data: d })),
      };
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/dns-json' },
      });
    }
    if (u.hostname === 'data.iana.org') {
      return new Response(
        JSON.stringify({ services: [[['com', 'net'], ['https://rdap.example-registry.test/']]] }),
      );
    }
    if (u.hostname === 'rdap.example-registry.test' || u.hostname === 'rdap.org') {
      if (world.rdapDown) return new Response('boom', { status: 503 });
      const d = decodeURIComponent(u.pathname.split('/').pop()!);
      const json = world.rdap[d];
      return json ? new Response(JSON.stringify(json)) : new Response('{}', { status: 404 });
    }
    const accept = new Headers(init?.headers).get('accept') ?? '';
    const site = world.sites[url];
    if (!site) throw new TypeError('connect ECONNREFUSED');
    if (site.error) throw site.error;
    if (accept.startsWith('text/markdown') && world.markdown) {
      return new Response('# Example', { headers: { 'content-type': 'text/markdown' } });
    }
    return new Response(site.body ?? '<html><head><title>ok</title></head><body>hi</body></html>', {
      status: site.status ?? 200,
      headers: {
        'content-type': 'text/html',
        'strict-transport-security': 'max-age=31536000',
        ...site.headers,
      },
    });
  }) as typeof fetch;
}

const GOOD_IP = '93.184.216.34';

export const rdapOk = (over: Record<string, unknown> = {}) => ({
  status: ['client transfer prohibited'],
  events: [
    { eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' },
    { eventAction: 'expiration', eventDate: '2030-01-01T00:00:00Z' },
  ],
  nameservers: [{ ldhName: 'NS1.DNS.TEST' }, { ldhName: 'ns2.dns.test' }],
  entities: [
    {
      roles: ['registrar'],
      vcardArray: ['vcard', [['fn', {}, 'text', 'Example Registrar Ltd']]],
    },
    {
      roles: ['registrant'],
      vcardArray: [
        'vcard',
        [
          ['fn', {}, 'text', 'Jane Secret'],
          ['email', {}, 'text', 'jane.secret@private.test'],
          ['adr', {}, 'text', ['', '', '1 Private St']],
        ],
      ],
    },
  ],
  ...over,
});

/** A fully healthy site on example.com. Override pieces per test. */
export function healthyWorld(domain = 'example.com'): World {
  const w = `www.${domain}`;
  return {
    calls: [],
    markdown: true,
    dns: {
      [dnsKey('data.iana.org', 'A')]: [GOOD_IP],
      [dnsKey('rdap.example-registry.test', 'A')]: [GOOD_IP],
      [dnsKey('rdap.org', 'A')]: [GOOD_IP],
      [dnsKey(domain, 'A')]: [GOOD_IP],
      [dnsKey(domain, 'NS')]: ['ns1.dns.test.', 'ns2.dns.test.'],
      [dnsKey(domain, 'MX')]: ['10 mail.example.net.'],
      [dnsKey(domain, 'TXT')]: ['"v=spf1 include:_spf.example.net ~all"'],
      [dnsKey(`_dmarc.${domain}`, 'TXT')]: ['"v=DMARC1; p=none"'],
      [dnsKey(`google._domainkey.${domain}`, 'TXT')]: ['"v=DKIM1; k=rsa; p=ABC"'],
      [dnsKey(w, 'CNAME')]: [`${domain}.`],
      [dnsKey(w, 'A')]: [GOOD_IP],
    },
    rdap: { [domain]: rdapOk() },
    sites: {
      [`http://${domain}/`]: { status: 301, headers: { location: `https://${domain}/` } },
      [`https://${domain}/`]: {
        body: '<html><head><title>Example</title><meta name="description" content="An example."><script type="application/ld+json">{"@type":"Organization"}</script></head><body>hi</body></html>',
      },
      [`https://${domain}/robots.txt`]: {
        headers: { 'content-type': 'text/plain' },
        body: 'User-agent: *\nAllow: /\n',
      },
      [`https://${domain}/llms.txt`]: {
        headers: { 'content-type': 'text/plain' },
        body: '# Example\n',
      },
      [`http://${w}/`]: { status: 301, headers: { location: `https://${w}/` } },
      [`https://${w}/`]: { status: 301, headers: { location: `https://${domain}/` } },
    },
  };
}

export const NOW = new Date('2026-12-19T12:00:00Z');
