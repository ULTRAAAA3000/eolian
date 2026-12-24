import { describe, expect, it } from 'vitest';
import { diagnose } from '../src';
import type { Report } from '../src';
import { dnsKey, healthyWorld, makeFetch, NOW, rdapOk, type World } from './mock';

const D = 'example.com';
const W = `www.${D}`;

async function run(world: World, extra: Parameters<typeof diagnose>[1] = {}): Promise<Report> {
  return diagnose(D, { fetch: makeFetch(world), now: () => NOW, ...extra });
}
const status = (r: Report, id: string) => r.findings.find((f) => f.ruleId === id)!;

describe('healthy site', () => {
  it('scores 100 with no failures', async () => {
    const r = await run(healthyWorld());
    expect(r.findings.map((f) => `${f.ruleId}:${f.status}`)).toEqual([
      'D-001:passed',
      'D-002:passed',
      'D-003:passed',
      'D-004:passed',
      'D-005:passed',
      'D-006:passed',
      'D-007:passed',
      'D-008:passed',
      'D-009:passed',
      'D-010:skipped',
      'D-011:passed',
      'D-012:passed',
      'D-013:passed',
      'D-014:passed',
      'D-015:passed',
      'D-016:passed',
    ]);
    expect(r.score).toBe(100);
    expect(r.grade).toBe('healthy');
    expect(r.schemaVersion).toBe(1);
  });

  it('never keeps registrant personal data from RDAP', async () => {
    const r = await run(healthyWorld());
    const json = JSON.stringify(r);
    expect(json).not.toContain('Jane Secret');
    expect(json).not.toContain('jane.secret');
    expect(json).not.toContain('Private St');
    expect(r.observation.rdap.registrar).toBe('Example Registrar Ltd');
  });

  it('only talks to DoH, RDAP and the target hosts (no unexpected hosts)', async () => {
    const w = healthyWorld();
    await run(w);
    const hosts = new Set(w.calls.map((c) => new URL(c).hostname));
    expect([...hosts].sort()).toEqual([
      'cloudflare-dns.com',
      'data.iana.org',
      'example.com',
      'rdap.example-registry.test',
      'www.example.com',
    ]);
  });
});

describe('D-001 domain status', () => {
  it('fails on clientHold and caps the score', async () => {
    const w = healthyWorld();
    w.rdap[D] = rdapOk({ status: ['client hold', 'client transfer prohibited'] });
    const r = await run(w);
    expect(status(r, 'D-001').status).toBe('failed');
    expect(status(r, 'D-001').message).toMatch(/clientHold/);
    expect(r.score).toBeLessThanOrEqual(40);
    expect(status(r, 'D-001').fix?.agentPrompt).toContain(D);
  });
  it('fails for unregistered domains', async () => {
    const w = healthyWorld();
    delete w.rdap[D];
    expect(status(await run(w), 'D-001').status).toBe('failed');
  });
  it('fails when expired, warns when expiring soon', async () => {
    const w = healthyWorld();
    w.rdap[D] = rdapOk({
      events: [{ eventAction: 'expiration', eventDate: '2026-12-01T00:00:00Z' }],
    });
    expect(status(await run(w), 'D-001').status).toBe('failed');
    w.rdap[D] = rdapOk({
      events: [{ eventAction: 'expiration', eventDate: '2027-01-05T00:00:00Z' }],
    });
    const f = status(await run(w), 'D-001');
    expect(f.status).toBe('warning');
    expect(f.message).toMatch(/16 day/);
  });
  it('skips (does not fail) when RDAP is down', async () => {
    const w = healthyWorld();
    w.rdapDown = true;
    const r = await run(w);
    expect(status(r, 'D-001').status).toBe('skipped');
    expect(r.score).toBe(100);
  });
});

describe('D-002 nameservers', () => {
  it('detects the emailverification.info suspension marker', async () => {
    const w = healthyWorld();
    w.rdap[D] = rdapOk({
      nameservers: [
        { ldhName: 'ns1.emailverification.info' },
        { ldhName: 'ns2.emailverification.info' },
      ],
    });
    const f = status(await run(w), 'D-002');
    expect(f.status).toBe('failed');
    expect(f.message).toMatch(/emailverification\.info/);
    expect(f.fix?.steps.join(' ')).toMatch(/verification email/i);
  });
  it('detects the marker from live DNS too', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'NS')] = ['ns1.emailverification.info.'];
    expect(status(await run(w), 'D-002').status).toBe('failed');
  });
  it('warns on parking, mismatch and single nameserver', async () => {
    let w = healthyWorld();
    w.rdap[D] = rdapOk({
      nameservers: [{ ldhName: 'ns1.sedoparking.com' }, { ldhName: 'ns2.sedoparking.com' }],
    });
    w.dns[dnsKey(D, 'NS')] = ['ns1.sedoparking.com.', 'ns2.sedoparking.com.'];
    expect(status(await run(w), 'D-002').status).toBe('warning');

    w = healthyWorld();
    w.dns[dnsKey(D, 'NS')] = ['ns9.other.test.', 'ns8.other.test.'];
    expect(status(await run(w), 'D-002').message).toMatch(/differ/);

    w = healthyWorld();
    w.rdap[D] = rdapOk({ nameservers: [{ ldhName: 'ns1.dns.test' }] });
    w.dns[dnsKey(D, 'NS')] = ['ns1.dns.test.'];
    expect(status(await run(w), 'D-002').message).toMatch(/Only one/);
  });
});

describe('D-003 / D-004 address records', () => {
  it('fails when the apex has no address', async () => {
    const w = healthyWorld();
    delete w.dns[dnsKey(D, 'A')];
    const r = await run(w);
    expect(status(r, 'D-003').status).toBe('failed');
  });
  it('fails on private addresses in DNS', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'A')] = ['192.168.1.10'];
    const f = status(await run(w), 'D-003');
    expect(f.status).toBe('failed');
    expect(f.message).toMatch(/192\.168\.1\.10/);
  });
  it('warns when www has no record and when AAAA has no A', async () => {
    let w = healthyWorld();
    delete w.dns[dnsKey(W, 'CNAME')];
    delete w.dns[dnsKey(W, 'A')];
    expect(status(await run(w), 'D-003').status).toBe('warning');

    w = healthyWorld();
    delete w.dns[dnsKey(D, 'A')];
    w.dns[dnsKey(D, 'AAAA')] = ['2606:4700:4700::1111'];
    expect(status(await run(w), 'D-003').message).toMatch(/AAAA/);
  });
  it('fails on a dangling CNAME', async () => {
    const w = healthyWorld();
    delete w.dns[dnsKey(W, 'A')];
    w.dns[dnsKey(W, 'CNAME')] = ['gone.example.net.'];
    expect(status(await run(w), 'D-003').message).toMatch(/does not resolve/);
  });
  it('D-004 fails on apex CNAME and mentions coexisting records', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'CNAME')] = ['cname.vercel-dns.com.'];
    const f = status(await run(w), 'D-004');
    expect(f.status).toBe('failed');
    expect(f.message).toMatch(/MX\/TXT\/NS/);
  });
});

describe('D-005 CAA', () => {
  it('fails when CAA forbids all issuance', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'CAA')] = ['0 issue ";"'];
    expect(status(await run(w), 'D-005').status).toBe('failed');
  });
  it('decodes Cloudflare RFC3597 hex CAA and flags provider-incompatible CAs', async () => {
    const w = healthyWorld();
    // 00 05 "issue" "digicert.com"
    const hex = [0, 5, ...new TextEncoder().encode('issuedigicert.com')]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ');
    w.dns[dnsKey(D, 'CAA')] = [`\\# 19 ${hex}`];
    w.dns[dnsKey(D, 'A')] = ['76.76.21.21'];
    const r = await run(w);
    expect(r.observation.dns.apex.CAA.answers[0]).toBe('0 issue "digicert.com"');
    expect(status(r, 'D-005').status).toBe('failed');
    expect(status(r, 'D-005').message).toMatch(/Vercel/);
  });
  it('passes when the right CA is allowed', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'A')] = ['76.76.21.21'];
    w.dns[dnsKey(D, 'CAA')] = ['0 issue "letsencrypt.org"'];
    expect(status(await run(w), 'D-005').status).toBe('passed');
  });
});

describe('D-006 www/apex redirects', () => {
  it('warns when both hosts serve content with no redirect', async () => {
    const w = healthyWorld();
    w.sites[`https://${W}/`] = {};
    expect(status(await run(w), 'D-006').status).toBe('warning');
  });
  it('fails on a redirect loop', async () => {
    const w = healthyWorld();
    w.sites[`https://${D}/`] = { status: 301, headers: { location: `https://${W}/` } };
    const f = status(await run(w), 'D-006');
    expect(f.status).toBe('failed');
  });
  it('warns when www is dead but the apex works', async () => {
    const w = healthyWorld();
    delete w.sites[`https://${W}/`];
    expect(status(await run(w), 'D-006').status).toBe('warning');
  });
  it('warns on temporary host redirects', async () => {
    const w = healthyWorld();
    w.sites[`https://${W}/`] = { status: 302, headers: { location: `https://${D}/` } };
    expect(status(await run(w), 'D-006').message).toMatch(/temporary/);
  });
});

describe('D-007 SSL', () => {
  it('fails on certificate errors', async () => {
    const w = healthyWorld();
    w.sites[`https://${D}/`] = {
      error: new TypeError('SSL handshake failed: certificate has expired'),
    };
    const f = status(await run(w), 'D-007');
    expect(f.status).toBe('failed');
  });
  it('fails when HTTP works but HTTPS does not', async () => {
    const w = healthyWorld();
    delete w.sites[`https://${D}/`];
    delete w.sites[`https://${W}/`];
    w.sites[`http://${D}/`] = {};
    expect(status(await run(w), 'D-007').message).toMatch(/HTTP but not on HTTPS/);
  });
  it('fails on Cloudflare 526', async () => {
    const w = healthyWorld();
    w.sites[`https://${D}/`] = { status: 526 };
    expect(status(await run(w), 'D-007').message).toMatch(/Cloudflare/);
  });
  it('warns when HTTP does not redirect to HTTPS', async () => {
    const w = healthyWorld();
    w.sites[`http://${D}/`] = {};
    expect(status(await run(w), 'D-007').message).toMatch(/plain HTTP/);
  });
  it('uses injected certificate data for expiry', async () => {
    const w = healthyWorld();
    const exp = await run(w, { certProvider: async () => ({ notAfter: '2026-12-01T00:00:00Z' }) });
    expect(status(exp, 'D-007').status).toBe('failed');
    const soon = await run(healthyWorld(), {
      certProvider: async () => ({ notAfter: '2026-12-25T00:00:00Z' }),
    });
    expect(status(soon, 'D-007').status).toBe('warning');
  });
});

describe('D-008 email', () => {
  it('warns on missing SPF/DMARC/DKIM when MX exists', async () => {
    const w = healthyWorld();
    delete w.dns[dnsKey(D, 'TXT')];
    delete w.dns[dnsKey(`_dmarc.${D}`, 'TXT')];
    delete w.dns[dnsKey(`google._domainkey.${D}`, 'TXT')];
    const f = status(await run(w), 'D-008');
    expect(f.status).toBe('warning');
    expect(f.message).toMatch(/SPF.*DMARC.*DKIM/);
  });
  it('fails on duplicate SPF', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'TXT')] = ['"v=spf1 -all"', '"v=spf1 include:x.test ~all"'];
    expect(status(await run(w), 'D-008').status).toBe('failed');
  });
  it('passes with no MX and no SPF, treats null MX as no mail', async () => {
    const w = healthyWorld();
    delete w.dns[dnsKey(D, 'MX')];
    delete w.dns[dnsKey(D, 'TXT')];
    expect(status(await run(w), 'D-008').status).toBe('passed');
    w.dns[dnsKey(D, 'MX')] = ['0 .'];
    expect(status(await run(w), 'D-008').status).toBe('passed');
  });
  it('flags SPF with more than 10 lookups', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'TXT')] = [
      `"v=spf1 ${Array.from({ length: 11 }, (_, i) => `include:s${i}.test`).join(' ')} ~all"`,
    ];
    expect(status(await run(w), 'D-008').message).toMatch(/11 DNS lookups/);
  });
});

describe('D-009 noindex', () => {
  it.each([
    [
      'meta',
      { body: '<html><head><META name="robots" content="NoIndex, nofollow"></head></html>' },
    ],
    ['meta (content first)', { body: `<meta content='noindex' name='robots'>` }],
    ['googlebot meta', { body: '<meta name="googlebot" content="none">' }],
    ['header', { headers: { 'x-robots-tag': 'noindex' } }],
  ])('fails on %s noindex', async (_n, site) => {
    const w = healthyWorld();
    w.sites[`https://${D}/`] = site;
    expect(status(await run(w), 'D-009').status).toBe('failed');
  });
  it('does not flag index,follow or "noindexed" text in the page', async () => {
    const w = healthyWorld();
    w.sites[`https://${D}/`] = {
      body: '<meta name="robots" content="index, follow"><p>noindex</p>',
    };
    expect(status(await run(w), 'D-009').status).toBe('passed');
  });
});

describe('D-010 provider specifics', () => {
  it('flags Vercel DEPLOYMENT_NOT_FOUND', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'A')] = ['76.76.21.21'];
    w.sites[`https://${D}/`] = {
      status: 404,
      headers: { server: 'Vercel', 'x-vercel-error': 'DEPLOYMENT_NOT_FOUND' },
    };
    const f = status(await run(w), 'D-010');
    expect(f.status).toBe('failed');
    expect(f.message).toMatch(/DEPLOYMENT_NOT_FOUND/);
  });
  it('flags Netlify site not found', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'A')] = ['75.2.60.5'];
    w.sites[`https://${D}/`] = {
      status: 404,
      headers: { server: 'Netlify' },
      body: 'Not Found - Request ID: 01H',
    };
    expect(status(await run(w), 'D-010').status).toBe('failed');
  });
  it('warns when only the apex is on the provider, and on stale AAAA', async () => {
    let w = healthyWorld();
    w.dns[dnsKey(D, 'A')] = ['76.76.21.21'];
    const r = await run(w);
    expect(status(r, 'D-010').status).toBe('warning');
    expect(status(r, 'D-010').fix?.steps.join(' ')).toContain('cname.vercel-dns.com');

    w = healthyWorld();
    w.dns[dnsKey(D, 'A')] = ['76.76.21.21'];
    w.dns[dnsKey(W, 'CNAME')] = ['cname.vercel-dns.com.'];
    w.dns[dnsKey(D, 'AAAA')] = ['2606:4700:4700::1111'];
    expect(status(await run(w), 'D-010').message).toMatch(/AAAA/);
  });
  it('passes a correct Vercel setup', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'A')] = ['76.76.21.21'];
    w.dns[dnsKey(W, 'CNAME')] = ['cname.vercel-dns.com.'];
    expect(status(await run(w), 'D-010').status).toBe('passed');
  });
});

describe('robustness and SSRF through the full pipeline', () => {
  it('never fetches a target that resolves to a private address', async () => {
    const w = healthyWorld();
    w.dns[dnsKey(D, 'A')] = ['169.254.169.254'];
    await run(w);
    expect(w.calls.some((c) => c.includes('://example.com/'))).toBe(false);
  });
  it('does not follow a redirect to an internal host', async () => {
    const w = healthyWorld();
    w.sites[`https://${D}/`] = {
      status: 302,
      headers: { location: 'http://localhost:8080/admin' },
    };
    const r = await run(w);
    expect(r.observation.http.apexHttps.error?.kind).toBe('blocked');
    expect(w.calls.some((c) => c.includes('localhost'))).toBe(false);
  });
  it('rejects invalid input before any network call', async () => {
    const w = healthyWorld();
    await expect(
      run({ ...w }, {}).then(() => diagnose('127.0.0.1', { fetch: makeFetch(w) })),
    ).rejects.toThrow(/IP/);
  });
  it('survives total network failure without throwing', async () => {
    const failing = (async () => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
    const r = await diagnose(D, { fetch: failing, now: () => NOW });
    expect(r.findings).toHaveLength(16);
    expect(r.findings.every((f) => f.status !== 'failed' || f.ruleId === 'D-003')).toBe(true);
  });
  it('a throwing rule is isolated as skipped', async () => {
    const { runRules } = await import('../src');
    const obs = (await run(healthyWorld())).observation;
    const out = runRules(obs, [
      {
        id: 'X-1',
        title: 'boom',
        weight: 1,
        evaluate: () => {
          throw new Error('bug');
        },
      },
    ]);
    expect(out[0]!.status).toBe('skipped');
  });
});

describe('D-016 security headers', () => {
  const page = (headers: Record<string, string>) => {
    const w = healthyWorld();
    w.sites[`https://${D}/`] = { headers };
    return run(w);
  };

  it('warns only when both headers are missing', async () => {
    const r = await page({ 'strict-transport-security': '' });
    expect(status(r, 'D-016').status).toBe('warning');
    expect(status(r, 'D-016').fix?.steps.length).toBe(2);
  });

  it('passes with one of them and names the other', async () => {
    const r = await page({ 'strict-transport-security': '', 'x-content-type-options': 'nosniff' });
    expect(status(r, 'D-016').status).toBe('passed');
    expect(status(r, 'D-016').message).toContain('Strict-Transport-Security');
  });
});

describe('report shape', () => {
  it('every warning/failed finding carries steps and an agent prompt', async () => {
    const w = healthyWorld();
    w.rdap[D] = rdapOk({ status: ['client hold'] });
    w.dns[dnsKey(D, 'CNAME')] = ['x.example.net.'];
    w.sites[`https://${D}/`] = { headers: { 'x-robots-tag': 'noindex' } };
    const r = await run(w);
    const bad = r.findings.filter((f) => f.status === 'warning' || f.status === 'failed');
    expect(bad.length).toBeGreaterThan(2);
    for (const f of bad) {
      expect(f.fix?.steps.length).toBeGreaterThan(0);
      expect(f.fix?.agentPrompt).toContain(D);
    }
    expect(r.grade).toBe('broken');
    expect(JSON.parse(JSON.stringify(r)).schemaVersion).toBe(1);
  });
});
